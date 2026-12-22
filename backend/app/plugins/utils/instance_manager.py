"""Generic plugin instance management.

`apply_plugin_config_update` is the host-side entry point for plugin-type
config updates: it derives everything it needs from the registered plugin
class (`metadata` + optional class hooks) and routes through the generic
handler. Plugins implement no config-update hooks of their own.
"""

import hashlib
import inspect
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime
from typing import Any

from loguru import logger

from app.models.db_models import PluginDB, PluginTypeDB
from app.plugins.base import BasePlugin
from app.plugins.instance_store import save_columns, saving
from app.plugins.manager import (
    PluginCallError,
    PluginCallTimeoutError,
    call_plugin,
    failure_reason,
    plugin_manager,
)
from app.plugins.registry import plugin_registry
from app.plugins.utils.secrets import merge_settings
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


async def _is_valid(manager_config: InstanceManagerConfig, config: dict[str, Any]) -> bool:
    """Run the plugin's validate_config, sync or async, if it has one."""
    if not manager_config.validate_config:
        return True
    valid = manager_config.validate_config(config)
    if inspect.isawaitable(valid):
        # Limited in time: the caller holds the saves of this plugin.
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


async def apply_stored_config(instance_id: str) -> None:
    """Configure the live instance with what is stored by the time its turn comes.

    One that does not answer in time keeps the edit: by then it usually holds the
    new config in memory.
    """

    async def read_config() -> dict[str, Any] | None:
        row = await PluginDB.objects.get_or_none(id=instance_id)
        return None if row is None else dict(row.config or {})

    try:
        await plugin_manager.apply_config(instance_id, read_config)
    except PluginCallTimeoutError as e:
        logger.warning("Error updating plugin {} config: {}", instance_id, e)


async def _discard(plugin: BasePlugin) -> None:
    """Close what an object that is not put to use may have opened."""
    try:
        await call_plugin(plugin.cleanup(), stopping=True)
    except Exception as e:
        logger.error("Error cleaning up plugin {}: {}", plugin.plugin_id, failure_reason(e))


async def _register_from_row(type_id: str, instance_id: str) -> bool:
    """Make and register the object of a stored instance that has none.

    The plugin takes its time to configure, so the row is read again before the
    object is registered.

    Returns:
        False if there is nothing to start: it was switched off or deleted meanwhile.
    """
    from app.plugins.loader import plugin_loader

    plugin: BasePlugin | None = None
    config: dict[str, Any] = {}
    while True:
        async with saving(type_id):
            row = await PluginDB.objects.get_or_none(id=instance_id)
            wanted = row is not None and bool(row.enabled)
            registered = plugin_manager.get_plugin(instance_id) is not None
            if row is not None and wanted and not registered:
                if plugin is not None and (row.config or {}) == config:
                    plugin.name = row.name
                    plugin.enable()
                    plugin.enabled = True
                    plugin.stopped_by_request = False
                    await plugin_manager.register(plugin)
                    return True
                config = dict(row.config or {})
        if row is None or not wanted or registered:
            if plugin is not None:
                await _discard(plugin)
            return wanted
        if plugin is None:
            plugin = plugin_loader.create_plugin_instance(
                plugin_id=instance_id,
                type_id=type_id,
                name=row.name,
                config={**config, "enabled": True},
            )
            if plugin is None:
                raise PluginCallError("the plugin type is not available")
        await call_plugin(plugin.configure(config))


async def _load_instance(type_id: str, instance_id: str) -> dict[str, Any]:
    """Register and start the instance of a row that has no live object.

    Returns:
        Result dict; with an ``error`` the instance does not run, but its row is kept.
    """
    logger.info(f"[{type_id}] Instance {instance_id} exists in DB but not in manager")
    result: dict[str, Any] = {"instance_id": instance_id}
    try:
        if not await _register_from_row(type_id, instance_id):
            return {**result, "instance_updated": True}
        if not await plugin_manager.settle(instance_id):
            raise PluginCallError("the instance did not start")
    except Exception as e:
        reason = failure_reason(e)
        logger.error(
            "[{}] Failed to load instance {}: {} at {}", type_id, instance_id, reason, raise_site(e)
        )
        return {**result, "instance_updated": True, "error": reason}
    # Counts as created since it was not in the manager
    return {**result, "instance_created": True}


async def bring_in_line(
    type_id: str,
    instance_id: str,
    *,
    enabled: bool,
    settings_changed: bool,
    state_changed: bool,
) -> dict[str, Any]:
    """Make the live instance follow the row a save has written. Not under ``saving``.

    ``enabled`` is the state that was saved. An instance someone stopped stays
    stopped unless the save carried a state.

    Raises:
        Exception: What the plugin's ``configure()`` raised.
    """
    if plugin_manager.get_plugin(instance_id) is None:
        if enabled:
            return await _load_instance(type_id, instance_id)
        # Switched off instances are not loaded, so only the row changes
        return {"instance_updated": True, "instance_id": instance_id}
    if settings_changed:
        await apply_stored_config(instance_id)
    plugin = plugin_manager.get_plugin(instance_id)
    if (
        plugin is not None
        and plugin.is_running() is not enabled
        and (state_changed or not plugin.stopped_by_request)
    ):
        await plugin_manager.settle(instance_id)
    return {"instance_updated": True, "instance_id": instance_id}


# --- an update of a plugin type's instance --------------------------------------


@dataclass
class SavedUpdate:
    """An update that is stored; ``finish_update`` brings the live instance in line."""

    type_id: str
    manager_config: InstanceManagerConfig
    # The answer when there is nothing more to do
    result: dict[str, Any] | None = None
    # A new instance: registered and stored, not started
    created: BasePlugin | None = None
    instance_id: str = ""
    enabled: bool = False
    settings_changed: bool = False
    state_changed: bool = False
    # For settings the plugin refuses: the row before and after
    before: dict[str, Any] | None = None
    config: dict[str, Any] | None = None
    saved_at: datetime | None = None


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
    async with saving(type_id):
        saved = await _save_update(config, enabled, db_type, manager_config)
    return await finish_update(saved)


async def save_update(
    type_id: str,
    config: dict[str, Any],
    enabled: bool | None,
    db_type: Any,
    *,
    replace_config: bool = False,
) -> SavedUpdate | None:
    """The first half of ``apply_plugin_config_update``, for callers that hold ``saving``.

    They call ``finish_update`` once they have let go of it. ``replace_config``
    (restore) takes ``config`` as the whole config; the caller then has filled in
    the secrets to keep.

    Returns:
        None if the type is unknown.
    """
    manager_config = _manager_config_for(type_id)
    if manager_config is None:
        return None
    return await _save_update(
        config, enabled, db_type, manager_config, replace_config=replace_config
    )


def _as_bool(value: Any) -> bool:
    if isinstance(value, str):
        return value.lower() in ("true", "1", "yes")
    return bool(value)


async def _save_update(
    config: dict[str, Any],
    enabled: bool | None,
    db_type: Any,
    manager_config: InstanceManagerConfig,
    *,
    replace_config: bool = False,
) -> SavedUpdate:
    """Store an update. The caller holds ``saving``."""
    type_id = manager_config.type_id
    saved = SavedUpdate(type_id, manager_config)

    if not config and not manager_config.single_instance:
        # Only the type itself is switched: its instances keep their own state.
        saved.result = {"instance_created": False, "instance_updated": False}
        return saved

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
    if (not keeps_config or (carried_state is not None and instance_enabled)) and not (
        await _is_valid(manager_config, new_config)
    ):
        logger.info(f"[{type_id}] Skipping instance update - config validation failed")
        saved.result = {"instance_created": False, "instance_updated": False}
        return saved

    instance_config = dict(new_config)
    if manager_config.prepare_instance_config and not keeps_config:
        context = {
            "instance_name": instance_name,
            "instance_enabled": instance_enabled_flag,
            "type_enabled": enabled,
        }
        instance_config = manager_config.prepare_instance_config(new_config, context)

    saved.enabled = instance_enabled
    if db_instance is None:
        instance_id = _target_instance_id(config, manager_config)
        await _create_instance(saved, instance_id, instance_name, instance_config)
        return saved

    logger.info(f"[{type_id}] Updating existing instance: {db_instance.id}")
    saved.instance_id = db_instance.id
    saved.settings_changed = not keeps_config
    saved.state_changed = carried_state is not None
    was_enabled = bool(db_instance.enabled)
    changes: dict[str, Any] = {}
    if given_name:
        changes["name"] = given_name
    if saved.state_changed:
        changes["enabled"] = instance_enabled
    if saved.settings_changed:
        changes["config"] = instance_config
    if changes:
        saved.before = {column: getattr(db_instance, column) for column in changes}
        await save_columns(db_instance, **changes)
        saved.config = instance_config
        saved.saved_at = db_instance.updated_at
    if saved.state_changed:
        await _save_type_state(db_type, was_enabled, instance_enabled)
        set_wanted_state(db_instance.id, instance_enabled)
    return saved


async def _save_type_state(db_type: Any, was_enabled: bool, enabled: bool) -> None:
    """Let the type follow a state its instance was given."""
    if not isinstance(db_type, PluginTypeDB):
        return
    if not enabled:
        await save_columns(db_type, enabled=False)
    elif not was_enabled:
        # Only a real off -> on transition of the instance turns the type on, under
        # the same sealed-mode rule as every other enable path; an edit of an
        # enabled instance leaves a deliberate type off alone.
        from app.plugins.registry.enable_policy import turn_type_on

        await turn_type_on(db_type.type_id)


async def _create_instance(
    saved: SavedUpdate, instance_id: str, name: str, config: dict[str, Any]
) -> None:
    """Register and store a new instance; ``finish_update`` starts it."""
    type_id = saved.type_id
    if await PluginDB.objects.get_or_none(id=instance_id):
        # The base id collides — append a suffix and re-check until it's
        # actually free. Without the re-check, a suffixed id that also exists
        # would be handed to register_plugin, raise "already registered", and
        # silently re-enable the wrong instance instead of creating a new one
        # (the timestamp wraps every 100s). See calvin-eaf.
        import time

        base_id = instance_id
        suffix = int(time.time() * 1000) % 100000
        instance_id = f"{base_id}-{suffix}"
        while await PluginDB.objects.get_or_none(id=instance_id):
            suffix += 1
            instance_id = f"{base_id}-{suffix}"

    logger.info(f"[{type_id}] Creating new instance: {instance_id} with name: {name}")
    saved.instance_id = instance_id
    try:
        saved.created = await plugin_registry.register_plugin(
            plugin_id=instance_id,
            type_id=type_id,
            name=name,
            config=config,
            enabled=saved.enabled,
            start=False,
        )
    except Exception as e:
        if not isinstance(e, ValueError):
            saved.result = _creation_failed(type_id, e)
            return
        if "already registered" not in str(e):
            raise
        logger.info(f"[{type_id}] Plugin {instance_id} already registered, ensuring it's enabled")
        existing_plugin = plugin_manager.get_plugin(instance_id)
        if existing_plugin:
            if saved.enabled and not existing_plugin.enabled:
                existing_plugin.enable()
            elif not saved.enabled and existing_plugin.enabled:
                existing_plugin.disable()
        saved.result = {
            "instance_created": False,
            "instance_id": instance_id,
            "already_exists": True,
        }


def _creation_failed(type_id: str, error: Exception) -> dict[str, Any]:
    reason = failure_reason(error)
    logger.error("[{}] Failed to create instance: {} at {}", type_id, reason, raise_site(error))
    return {"instance_created": False, "error": reason}


async def finish_update(saved: SavedUpdate, *, undo_refused: bool = True) -> dict[str, Any]:
    """Bring the live instance in line with a stored update. Not under ``saving``.

    Settings the plugin's ``configure()`` refuses are taken back out of the row,
    unless ``undo_refused`` is False.

    Raises:
        Exception: What the plugin's ``configure()`` raised.
    """
    if saved.result is not None:
        return saved.result
    manager_config = saved.manager_config

    if saved.created is not None:
        try:
            await plugin_registry.start_new_plugin(saved.created)
        except ValueError:
            raise
        except Exception as e:
            return _creation_failed(saved.type_id, e)
        result: dict[str, Any] = {"instance_created": True, "instance_id": saved.instance_id}
        if manager_config.on_instance_created:
            manager_config.on_instance_created(saved.created, result)
        return result

    try:
        result = await bring_in_line(
            saved.type_id,
            saved.instance_id,
            enabled=saved.enabled,
            settings_changed=saved.settings_changed,
            state_changed=saved.state_changed,
        )
    except Exception:
        if undo_refused:
            await _undo_refused(saved)
        raise
    plugin = plugin_manager.get_plugin(saved.instance_id)
    callback = (
        manager_config.on_instance_created
        if result.get("instance_created")
        else manager_config.on_instance_updated
    )
    if plugin and callback:
        callback(plugin, result)
    return result


async def _undo_refused(saved: SavedUpdate) -> None:
    """Put back the row of an update the plugin refused, except what was saved since."""
    before = dict(saved.before or {})
    async with saving(saved.type_id):
        row = await PluginDB.objects.get_or_none(id=saved.instance_id)
        if row is None:
            return
        if row.config != saved.config:
            before.pop("config", None)
        if row.updated_at != saved.saved_at:
            before.pop("name", None)
            before.pop("enabled", None)
        if before:
            await save_columns(row, **before)
        if "enabled" in before:
            set_wanted_state(saved.instance_id, bool(before["enabled"]))
