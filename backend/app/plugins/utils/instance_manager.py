"""Generic plugin instance management.

`apply_plugin_config_update` is the host-side entry point for plugin-type
config updates: it derives everything it needs from the registered plugin
class (`metadata` + optional class hooks) and routes through the generic
handler. Plugins implement no config-update hooks of their own.
"""

import hashlib
import inspect
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from typing import Any

from loguru import logger

from app.models.db_models import PluginDB, PluginTypeDB
from app.plugins.base import BasePlugin
from app.plugins.instance_store import Save, instance_settings, saving
from app.plugins.manager import (
    PluginCallTimeoutError,
    PluginNotAvailableError,
    call_plugin,
    failure_reason,
    plugin_manager,
)
from app.plugins.registry import plugin_registry
from app.plugins.registry.manager import discard
from app.plugins.utils.secrets import carried_settings, merge_settings, same_settings
from app.utils.errors import raise_site


class InstanceManagerConfig:
    """Configuration for generic instance management."""

    def __init__(
        self,
        type_id: str,
        single_instance: bool = False,
        instance_id: str | None = None,
        validate_config: Callable[[dict[str, Any]], Any] | None = None,
        generate_instance_id: Callable[[dict[str, Any], str], str] | None = None,
        normalize_config: Callable[[dict[str, Any]], dict[str, Any]] | None = None,
        prepare_instance_config: Callable[[dict[str, Any], dict[str, Any]], dict[str, Any]]
        | None = None,
        on_instance_created: Callable[[Any, dict[str, Any]], None] | None = None,
        on_instance_updated: Callable[[Any, dict[str, Any]], None] | None = None,
        default_instance_name: str | None = None,
    ):
        """
        Initialize instance manager configuration.

        Args:
            type_id: Plugin type ID
            single_instance: If True, only one instance is allowed (uses fixed instance_id)
            instance_id: Fixed instance ID for single-instance plugins
            validate_config: Function to validate config before creating instance.
                           May be sync or async; returns truthy if config is valid.
            generate_instance_id: Function to generate instance ID from config.
                                Signature: (config: dict, type_id: str) -> str
            normalize_config: Function to normalize config values.
                            Signature: (config: dict) -> dict
            prepare_instance_config: Function to prepare final config for instance creation.
                                   Signature: (config: dict, context: dict) -> dict
                                   context contains: instance_name, instance_enabled, etc.
            on_instance_created: Callback after instance is created.
                               Signature: (plugin: BasePlugin, result: dict) -> None
            on_instance_updated: Callback after instance is updated.
                               Signature: (plugin: BasePlugin, result: dict) -> None
            default_instance_name: Default name for instances if not provided
        """
        self.type_id = type_id
        self.single_instance = single_instance
        self.instance_id = instance_id
        self.validate_config = validate_config
        self.generate_instance_id = generate_instance_id
        self.normalize_config = normalize_config
        self.prepare_instance_config = prepare_instance_config
        self.on_instance_created = on_instance_created
        self.on_instance_updated = on_instance_updated
        # Replace underscores with spaces before title casing for better readability
        # e.g., "test_plugin" -> "Test Plugin Instance"
        name_template = type_id.replace("_", " ").title()
        self.default_instance_name = default_instance_name or f"{name_template} Instance"


def _config_hash_instance_id(config: dict[str, Any], type_id: str) -> str:
    """Fallback instance id: type_id + short hash of the whole config."""
    config_str = str(sorted(config.items()))
    config_hash = hashlib.md5(config_str.encode(), usedforsecurity=False).hexdigest()[:8]
    return f"{type_id}-{config_hash}"


def _manager_config_for(type_id: str) -> InstanceManagerConfig | None:
    """The instance-manager configuration of a plugin class, None if the type is unknown.

    `metadata` supplies identity/naming/multiplicity, the class supplies
    `normalize_config` / `validate_config` / `instance_id_for` /
    `prepare_instance_config`.
    """
    from app.plugins.loader import plugin_loader

    cls = plugin_loader.get_plugin_class(type_id)
    if cls is None or cls.metadata is None:
        return None
    metadata = cls.metadata

    def generate_instance_id(c: dict[str, Any], t: str) -> str:
        return cls.instance_id_for(c) or _config_hash_instance_id(c, t)

    return InstanceManagerConfig(
        type_id=type_id,
        single_instance=not metadata.supports_multiple_instances,
        instance_id=metadata.fixed_instance_id,
        validate_config=cls.validate_config,
        generate_instance_id=generate_instance_id,
        normalize_config=cls.normalize_config,
        prepare_instance_config=cls.prepare_instance_config,
        default_instance_name=metadata.default_instance_name or metadata.name,
    )


def _settings_of(config: dict[str, Any]) -> dict[str, Any]:
    """The settings in an update, without the `_instance_*` metadata fields."""
    return {k: v for k, v in config.items() if not k.startswith("_instance_")}


async def _is_valid(manager_config: InstanceManagerConfig | None, config: dict[str, Any]) -> bool:
    """Run the plugin's validate_config, sync or async, if it has one."""
    if manager_config is None or not manager_config.validate_config:
        return True
    valid = manager_config.validate_config(config)
    if inspect.isawaitable(valid):
        # Limited in time: the caller holds the instance's lifecycle lock.
        valid = await call_plugin(valid)
    return bool(valid)


def _target_instance_id(config: dict[str, Any], manager_config: InstanceManagerConfig) -> str:
    """The id of the instance an update is for, whether it exists or not."""
    type_id = manager_config.type_id
    if manager_config.single_instance:
        return manager_config.instance_id or f"{type_id}-instance"
    if config.get("_instance_id"):
        return str(config["_instance_id"])
    settings = _settings_of(config)
    if manager_config.normalize_config:
        settings = manager_config.normalize_config(settings)
    generate = manager_config.generate_instance_id or _config_hash_instance_id
    return generate(settings, type_id)


async def _stored_instance(
    config: dict[str, Any], manager_config: InstanceManagerConfig
) -> PluginDB | None:
    """The stored instance an update is for, if there is one."""
    type_id = manager_config.type_id
    if not config and not manager_config.single_instance:
        return None  # names no instance
    row = await PluginDB.objects.get_or_none(
        id=_target_instance_id(config, manager_config), type_id=type_id
    )
    if row is None and manager_config.single_instance:
        # Kept under another id, e.g. from before the plugin fixed one.
        rows = await PluginDB.objects.filter(type_id=type_id).order_by("id").limit(1).all()
        row = rows[0] if rows else None
    return row


async def find_stored_instance(type_id: str, config: dict[str, Any]) -> PluginDB | None:
    """The stored instance `apply_plugin_config_update` would update with this config."""
    manager_config = _manager_config_for(type_id)
    return await _stored_instance(config, manager_config) if manager_config else None


def _updated_config(
    type_id: str,
    stored: dict[str, Any],
    settings: dict[str, Any],
    manager_config: InstanceManagerConfig,
) -> dict[str, Any]:
    """The stored config with the settings an update carries put in.

    Settings it leaves out stay exactly as stored, and a blank secret keeps the
    stored one.

    Raises:
        SecretEndpointChangedError: The update changes the address a kept secret is for.
    """
    merged = merge_settings(type_id, stored, settings)
    if manager_config.normalize_config:
        normalized = manager_config.normalize_config(merged)
        return {**stored, **{k: v for k, v in normalized.items() if k in settings}}
    return merged


# --- the running instance -----------------------------------------------------


def set_wanted_state(instance_id: str, enabled: bool) -> None:
    """Tell the live instance, if any, whether it is on. The caller holds ``saving``.

    Done together with the row, before anything waits for the plugin, so a start
    still in flight sees a later switch and gives up (``PluginManager.bring_up``).
    """
    plugin = plugin_manager.get_plugin(instance_id)
    if plugin is None:
        return
    if enabled:
        plugin.enable()
        plugin.stopped_by_request = False
    else:
        plugin.disable()


async def _follow_state(instance_id: str, enabled: bool, state_changed: bool) -> bool:
    """Start or shut down the live instance if a save asks for it. Not under ``saving``.

    One that someone stopped stays stopped unless the save carried a state.
    """
    plugin = plugin_manager.get_plugin(instance_id)
    if (
        plugin is not None
        and plugin.is_running() is not enabled
        and (state_changed or not plugin.stopped_by_request)
    ):
        return await plugin_manager.settle(instance_id)
    return True


# --- an update of a plugin type's instance --------------------------------------


class SettingsIncompleteError(ValueError):
    """The settings do not pass the plugin's ``validate_config``."""

    def __init__(self) -> None:
        super().__init__(
            "These settings are not complete or not valid, so nothing was saved. "
            "Check the required settings."
        )


class InstanceGoneError(LookupError):
    """The instance was deleted, or refused by its plugin, while a save waited for its turn."""


@dataclass
class SavedUpdate:
    """An update that is stored; ``finish_update`` has the plugin take it in."""

    type_id: str
    save: Save = field(default_factory=Save)
    # What the same request stored for the plugin type, taken back with the rest
    type_save: Save | None = None
    # None: saved without the plugin's validate_config and callbacks
    manager_config: InstanceManagerConfig | None = None
    # The answer when there is nothing more to do
    result: dict[str, Any] | None = None
    instance_id: str = ""
    created: bool = False
    # Whether the request carries settings, and whether the plugin has to take any in
    settings_sent: bool = False
    settings_changed: bool = False
    # Whether the request carries a state, and whether that turns the instance on
    state_changed: bool = False
    turned_on: bool = False
    # What has to pass before the plugin gets the settings. Changed ones are always
    # validated, those already stored only if ``validate`` says so.
    validate: bool = False
    check: Callable[[], Awaitable[None]] | None = None

    def accept(self) -> None:
        self.save.accept()
        if self.type_save is not None:
            self.type_save.accept()


async def apply_plugin_config_update(
    type_id: str,
    config: dict[str, Any],
    enabled: bool | None,
    db_type: Any,
) -> dict[str, Any] | None:
    """Apply a plugin-type config update for a registered plugin class.

    An existing instance changes only in what the update carries: settings, name
    and state it leaves out stay as stored, and a blank secret keeps the stored
    one. An update without a state is one with neither ``enabled`` nor
    ``_instance_enabled``.

    Returns:
        Result dict from the generic handler, or None if the type is unknown.

    Raises:
        SecretEndpointChangedError: The update changes the address a kept secret is for.
    """
    manager_config = _manager_config_for(type_id)
    if manager_config is None:
        return None
    return await handle_plugin_config_update_generic(
        type_id, config, enabled, db_type, manager_config
    )


async def handle_plugin_config_update_generic(
    type_id: str,
    config: dict[str, Any],
    enabled: bool | None,
    db_type: Any,
    manager_config: InstanceManagerConfig,
) -> dict[str, Any] | None:
    """
    Generic implementation of a plugin-type config update.

    This function handles the common patterns:
    - Config validation
    - Instance ID generation
    - Database queries (find/create/update)
    - Plugin registration
    - Lifecycle management (enable/disable/start/stop)
    - Error handling

    Args:
        type_id: Plugin type ID
        config: Configuration dictionary
        enabled: Whether plugin type is enabled, None if the update does not say
        db_type: PluginTypeDB instance
        manager_config: InstanceManagerConfig with plugin-specific callbacks

    Returns:
        Dictionary with instance_created/instance_updated status and instance_id
    """
    if type_id != manager_config.type_id:
        return None
    saved = SavedUpdate(type_id, manager_config=manager_config)
    try:
        async with saving(type_id):
            await _save_update(saved, config, enabled, db_type)
    except BaseException:
        saved.accept()
        raise
    return await finish_update(saved)


async def save_update(
    type_id: str,
    config: dict[str, Any],
    enabled: bool | None,
    db_type: Any,
    *,
    type_save: Save | None = None,
    replace_config: bool = False,
) -> SavedUpdate | None:
    """The first half of ``apply_plugin_config_update``, for callers that hold ``saving``.

    They call ``finish_update`` once they have let go of it. ``type_save`` is what
    the same request stored for the plugin type; when this or ``finish_update``
    raises, the caller takes it back. ``replace_config`` (restore) takes
    ``config`` as the whole config; the caller then has filled in the secrets to keep.

    Returns:
        None if the type is unknown.
    """
    manager_config = _manager_config_for(type_id)
    if manager_config is None:
        return None
    saved = SavedUpdate(type_id, type_save=type_save, manager_config=manager_config)
    try:
        await _save_update(saved, config, enabled, db_type, replace_config=replace_config)
    except BaseException:
        saved.save.accept()
        raise
    return saved


def _as_bool(value: Any) -> bool:
    if isinstance(value, str):
        return value.lower() in ("true", "1", "yes")
    return bool(value)


async def _save_update(
    saved: SavedUpdate,
    config: dict[str, Any],
    enabled: bool | None,
    db_type: Any,
    *,
    replace_config: bool = False,
) -> None:
    """Store an update. The caller holds ``saving``."""
    type_id = saved.type_id
    manager_config = saved.manager_config
    assert manager_config is not None

    if not config and not manager_config.single_instance:
        # Only the type itself is switched: its instances keep their own state.
        saved.result = {"instance_created": False, "instance_updated": False}
        return

    db_instance = await _stored_instance(config, manager_config)

    # Metadata fields are not settings
    given_name = config.get("_instance_name")
    instance_name = given_name or manager_config.default_instance_name
    instance_enabled_flag = config.get("_instance_enabled")
    settings = _settings_of(config)

    # An existing instance keeps every setting the update does not carry
    keeps_config = db_instance is not None and not settings and not replace_config
    if db_instance is not None and not replace_config:
        stored = dict(db_instance.config or {})
        new_config = (
            _updated_config(type_id, stored, settings, manager_config) if settings else stored
        )
    elif manager_config.normalize_config:
        new_config = manager_config.normalize_config(settings)
    else:
        new_config = settings

    # The state the update carries: the instance's own, or else the type's
    carried_state = instance_enabled_flag if instance_enabled_flag is not None else enabled
    if carried_state is not None:
        instance_enabled = _as_bool(carried_state)
    elif db_instance is not None:
        instance_enabled = bool(db_instance.enabled)
    else:
        instance_enabled = _as_bool(db_type.enabled) if db_type else False

    # Settings already stored are checked only before they are put to use
    saved.validate = carried_state is not None and instance_enabled

    instance_config = dict(new_config)
    if manager_config.prepare_instance_config and not keeps_config:
        context = {
            "instance_name": instance_name,
            "instance_enabled": instance_enabled_flag,
            "type_enabled": enabled,
        }
        instance_config = manager_config.prepare_instance_config(new_config, context)

    if db_instance is None:
        instance_id = await _free_instance_id(_target_instance_id(config, manager_config))
        logger.info(f"[{type_id}] Creating new instance: {instance_id} with name: {instance_name}")
        await _store_new_instance(
            saved, instance_id, instance_name, instance_config, instance_enabled
        )
        return

    logger.info(f"[{type_id}] Updating existing instance: {db_instance.id}")
    changes: dict[str, Any] = {}
    if given_name:
        changes["name"] = given_name
    if carried_state is not None:
        changes["enabled"] = instance_enabled
    if not keeps_config:
        changes["config"] = instance_config
    was_enabled = bool(db_instance.enabled)
    await store_changes(saved, db_instance, changes, sent=config if replace_config else settings)
    if replace_config:
        saved.settings_changed = True  # a restore has the plugin take in the whole config
    if carried_state is not None and isinstance(db_type, PluginTypeDB):
        # Let the type follow. Only a real off -> on transition of the instance
        # turns it on; an edit of an enabled one leaves a deliberate type off alone.
        if not instance_enabled:
            await saved.save.write(db_type, enabled=False)
        elif not was_enabled:
            await turn_type_on_with(saved)


async def store_changes(
    saved: SavedUpdate, row: PluginDB, changes: dict[str, Any], *, sent: dict[str, Any]
) -> None:
    """Store changes of an existing instance. The caller holds ``saving``.

    ``changes`` has the new columns, ``sent`` the settings as the request has them.
    Settings count as changed when they differ from the accepted ones as the plugin
    reads them, or replace a value it has yet to answer for.
    """
    saved.instance_id = row.id
    saved.settings_sent = "config" in changes
    saved.state_changed = "enabled" in changes
    saved.turned_on = bool(changes.get("enabled")) and not row.enabled
    carried: set[str] = set()
    accepted: dict[str, Any] = {}
    if saved.settings_sent:
        accepted = instance_settings(None, row)
        carried = carried_settings(saved.type_id, sent, accepted, changes["config"])
    if changes:
        await saved.save.write(row, carried, **changes)
    if saved.settings_sent:
        saved.settings_changed = (
            saved.check is not None
            or saved.save.replaces_unanswered()
            or not same_settings(saved.type_id, accepted, instance_settings(saved.save, row))
        )
    if saved.state_changed:
        set_wanted_state(row.id, bool(row.enabled))


async def turn_type_on_with(saved: SavedUpdate) -> None:
    """Turn the type of an instance on, under the sealed-mode rule of every enable path."""
    from app.plugins.registry.enable_policy import turn_type_on

    db_type = await PluginTypeDB.objects.get_or_none(type_id=saved.type_id)
    if db_type is not None:
        enabled = await turn_type_on(saved.type_id)
        slot = (PluginTypeDB.__name__, saved.type_id, "enabled", None)
        saved.save.note(slot, bool(db_type.enabled), enabled)


async def _free_instance_id(base_id: str) -> str:
    """The id itself, or with a suffix when another instance has it (calvin-eaf)."""
    if await PluginDB.objects.get_or_none(id=base_id) is None:
        return base_id
    import time

    suffix = int(time.time() * 1000) % 100000
    while await PluginDB.objects.get_or_none(id=f"{base_id}-{suffix}"):
        suffix += 1
    return f"{base_id}-{suffix}"


async def _store_new_instance(
    saved: SavedUpdate, instance_id: str, name: str, config: dict[str, Any], enabled: bool
) -> None:
    """Store a new instance; ``finish_update`` makes and starts it."""
    db_type = await PluginTypeDB.objects.get_or_none(type_id=saved.type_id)
    saved.instance_id = instance_id
    saved.created = saved.settings_sent = saved.settings_changed = saved.state_changed = True
    await saved.save.create(
        {
            "id": instance_id,
            "type_id": saved.type_id,
            "plugin_type": db_type.plugin_type if db_type else "unknown",
            "name": name,
            "enabled": enabled,
            "config": config,
        }
    )
    if enabled:
        # The host loads no instances for a type that is off (calvin-zbcg).
        await turn_type_on_with(saved)


async def finish_update(saved: SavedUpdate, *, undo_refused: bool = True) -> dict[str, Any]:
    """Have the plugin take in a stored update. Not under ``saving``.

    What it refuses is taken back out of what is stored, unless ``undo_refused``
    is False. It refuses by raising in ``configure()``, or through
    ``validate_config``; one that does not answer ``configure()`` in time keeps
    the update, since by then it usually holds the new settings in memory.

    Raises:
        SettingsIncompleteError: ``validate_config`` does not pass settings sent for
            an existing instance (any, with ``undo_refused`` False).
        InstanceGoneError: There is no instance left to take in the settings.
        Exception: What the plugin's ``configure()`` or ``saved.check`` raised.
    """
    if saved.result is not None:
        saved.accept()
        return saved.result
    try:
        result = await _finish(saved, undo_refused)
    except BaseException:
        saved.save.accept()  # what the type stored is the caller's to take back
        raise
    saved.accept()
    return result


async def _finish(saved: SavedUpdate, undo_refused: bool) -> dict[str, Any]:
    instance_id = saved.instance_id
    new: BasePlugin | None = None
    result: dict[str, Any] = {"instance_updated": True, "instance_id": instance_id}

    row = await PluginDB.objects.get_or_none(id=instance_id)
    if (
        row is not None
        and not (saved.settings_changed or saved.validate)
        and not (row.enabled and plugin_manager.get_plugin(instance_id) is None)
    ):
        # A name or an "off": nothing to take in, so no wait for the plugin's turn.
        saved.accept()
        await _follow_state(instance_id, bool(row.enabled), saved.state_changed)
        return _call_back(saved, plugin_manager.get_plugin(instance_id), result)

    refused: Exception | None = None

    # One at a time per instance, so each save is tried on its own: with the
    # accepted settings and its own, not with what others have stored meanwhile.
    async with plugin_manager.get_lifecycle_lock(instance_id):
        async with saving(saved.type_id):
            row = await PluginDB.objects.get_or_none(id=instance_id)
            config = instance_settings(saved.save, row) if row else {}
            if row and undo_refused and not saved.created and saved.check is None:
                # A save that was in flight then may have been taken back since.
                saved.settings_changed = saved.settings_changed and not same_settings(
                    saved.type_id, instance_settings(None, row), config
                )
        if row is None:
            if saved.settings_sent:
                raise InstanceGoneError(f"Instance {instance_id} is not there any more")
            return result
        try:
            if saved.check is not None:
                await saved.check()
            if (saved.validate or saved.settings_changed) and not await _is_valid(
                saved.manager_config, config
            ):
                raise SettingsIncompleteError
            if plugin_manager.get_plugin(instance_id) is None:
                if saved.created or row.enabled:
                    new = await _make_live(saved, row, config)
            elif saved.settings_changed:
                await _configure(instance_id, config)
        except _NotLoadedError as e:
            return {**result, "error": str(e)}
        except Exception as e:
            refused = e
            if undo_refused:
                await _take_back(saved, e)

    if refused is not None:
        plugin = plugin_manager.get_plugin(instance_id)
        if undo_refused and plugin is not None:
            await _follow_state(instance_id, plugin.enabled, saved.state_changed)
        if (
            undo_refused
            and isinstance(refused, SettingsIncompleteError)
            and (saved.created or not saved.settings_changed)
        ):
            # Nothing to put the settings in yet, or only a switch: not an error.
            logger.info(f"[{saved.type_id}] The settings of {instance_id} are not complete")
            return {"instance_created": False, "instance_updated": False}
        raise refused

    saved.accept()  # before the start, which can take minutes
    if saved.created and new is not None:
        try:
            await plugin_registry.start_new_plugin(new)
        except Exception as e:
            reason = failure_reason(e)
            logger.error("[{}] {} did not start: {}", saved.type_id, instance_id, reason)
            return {"instance_created": False, "error": reason}
        result = {"instance_created": True, "instance_id": instance_id}
    elif new is not None:
        if not await plugin_manager.settle(instance_id):
            return {**result, "error": "the instance did not start"}
        # Counts as created since it was not in the manager
        result = {"instance_created": True, "instance_id": instance_id}
    else:
        await _follow_state(instance_id, bool(row.enabled), saved.state_changed)

    return _call_back(saved, new or plugin_manager.get_plugin(instance_id), result)


def _call_back(
    saved: SavedUpdate, plugin: BasePlugin | None, result: dict[str, Any]
) -> dict[str, Any]:
    if saved.manager_config is not None and plugin is not None:
        callback = (
            saved.manager_config.on_instance_created
            if result.get("instance_created")
            else saved.manager_config.on_instance_updated
        )
        if callback:
            callback(plugin, result)
    return result


class _NotLoadedError(RuntimeError):
    """A stored instance could not be loaded, for no fault of what was saved."""


async def _configure(instance_id: str, config: dict[str, Any]) -> None:
    """Configure the live instance. The caller holds its lifecycle lock."""
    plugin = plugin_manager.get_plugin(instance_id)
    if plugin is None:
        return
    try:
        await call_plugin(plugin.configure(config))
    except PluginCallTimeoutError as e:
        logger.warning("Error updating plugin {} config: {}", instance_id, e)


async def _make_live(
    saved: SavedUpdate, row: PluginDB, config: dict[str, Any]
) -> BasePlugin | None:
    """Make, configure and register the object of a stored instance that has none.

    The caller holds its lifecycle lock.

    Returns:
        None if there is nothing to start: it was switched off or deleted meanwhile.

    Raises:
        _NotLoadedError: It is not there, for no fault of what was saved.
        Exception: What the plugin's ``configure()`` raised.
    """
    try:
        plugin: BasePlugin = await plugin_registry.register_plugin(
            plugin_id=row.id,
            type_id=saved.type_id,
            name=row.name,
            config=config,
            enabled=bool(row.enabled),
            start=False,
            store=False,
        )
    except Exception as e:
        if plugin_manager.get_plugin(row.id) is not None:
            return None  # a reinstall was first, from the same row
        reason = failure_reason(e)
        logger.error(
            "[{}] Failed to load instance {}: {} at {}",
            saved.type_id,
            row.id,
            reason,
            raise_site(e),
        )
        if not saved.created and (
            isinstance(e, PluginNotAvailableError | PluginCallTimeoutError)
            or not (saved.settings_changed or saved.validate or saved.turned_on)
        ):
            raise _NotLoadedError(reason) from e
        raise
    async with saving(saved.type_id):
        now = await PluginDB.objects.get_or_none(id=row.id)
        if now is not None and (now.enabled or saved.created):
            plugin.name = now.name
            if now.enabled != row.enabled:
                set_wanted_state(row.id, bool(now.enabled))
            plugin.enabled = bool(now.enabled)
            plugin.stopped_by_request = False
            return plugin
    await plugin_manager.unregister(row.id)
    await discard(plugin)
    return None


async def _take_back(saved: SavedUpdate, refused: Exception) -> None:
    """Undo a refused update. The caller holds the instance's lifecycle lock."""
    async with saving(saved.type_id):
        await saved.save.take_back()
        # Settings of the type that are not enough for an instance are still the type's.
        if saved.type_save is not None and not (
            isinstance(refused, SettingsIncompleteError)
            and (saved.created or not saved.settings_changed)
        ):
            await saved.type_save.take_back()
        row = await PluginDB.objects.get_or_none(id=saved.instance_id)
        if row is None:
            return
        if saved.state_changed:
            set_wanted_state(row.id, bool(row.enabled))
        config = instance_settings(None, row)
    if saved.settings_changed:
        try:
            await _configure(row.id, config)
        except Exception as e:
            logger.error(
                "Putting back the settings of {} failed: {} at {}",
                row.id,
                failure_reason(e),
                raise_site(e),
            )
