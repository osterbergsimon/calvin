"""Generic plugin instance management.

`apply_plugin_config_update` is the host-side entry point for plugin-type
config updates: it derives everything it needs from the registered plugin
class (`metadata` + optional class hooks) and routes through the generic
handler. Plugins implement no config-update hooks of their own.
"""

import hashlib
import inspect
from collections.abc import Callable
from typing import Any

from loguru import logger

from app.models.db_models import PluginDB, utcnow
from app.plugins.manager import PluginCallTimeoutError, call_plugin, plugin_manager
from app.plugins.registry import plugin_registry
from app.plugins.utils.secrets import (
    check_secret_endpoint,
    endpoint_keys_for_type,
    keep_stored_secrets,
    secret_keys_for_type,
)


async def _apply_config(instance_id: str, config: dict[str, Any]) -> None:
    """Configure the live instance. One that does not answer in time keeps the edit.

    By then it usually holds the new config in memory, so the row must be saved too.
    """
    try:
        await plugin_manager.apply_config(instance_id, config)
    except PluginCallTimeoutError:
        logger.opt(exception=True).warning("Error updating plugin {} config", instance_id)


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
        valid = await valid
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
    known = {**stored, **settings}
    secrets = secret_keys_for_type(type_id, known)
    check_secret_endpoint(settings, stored, secrets, endpoint_keys_for_type(type_id, known))
    merged = {**stored, **keep_stored_secrets(settings, stored, secrets)}
    if manager_config.normalize_config:
        normalized = manager_config.normalize_config(merged)
        return {**stored, **{k: v for k, v in normalized.items() if k in settings}}
    return merged


async def apply_plugin_config_update(
    type_id: str,
    config: dict[str, Any],
    enabled: bool | None,
    db_type: Any,
    *,
    replace_config: bool = False,
) -> dict[str, Any] | None:
    """Apply a plugin-type config update for a registered plugin class.

    An existing instance changes only in what `config` carries: settings, name
    and state it leaves out stay as stored, and a blank secret keeps the stored
    one. `replace_config` (restore) takes `config` as the whole config instead;
    the caller then has filled in the secrets to keep.

    Returns:
        Result dict from the generic handler, or None if the type is unknown.

    Raises:
        SecretEndpointChangedError: The update changes the address a kept secret is for.
    """
    manager_config = _manager_config_for(type_id)
    if manager_config is None:
        return None
    return await handle_plugin_config_update_generic(
        type_id, config, enabled, db_type, manager_config, replace_config=replace_config
    )


async def _load_instance(row: PluginDB, config: dict[str, Any]) -> dict[str, Any]:
    """Register and start the instance of a row that has no live object.

    Returns:
        Result dict; with an ``error`` the instance does not run, but its row is kept.
    """
    from app.plugins.loader import plugin_loader

    logger.info(f"[{row.type_id}] Instance {row.id} exists in DB but not in manager")
    result: dict[str, Any] = {"instance_id": row.id}
    try:
        plugin = plugin_loader.create_plugin_instance(
            plugin_id=row.id,
            type_id=row.type_id,
            name=row.name,
            config={**config, "enabled": True},
        )
        if plugin is None:
            raise RuntimeError("the plugin type is not available")
        await call_plugin(plugin.configure(config))
        plugin.enable()
        await plugin_manager.register(plugin)
        if not await plugin_manager.start_plugin(row.id):
            raise RuntimeError("the instance did not start")
    except Exception as e:
        logger.exception("[{}] Failed to load instance {}", row.type_id, row.id)
        return {**result, "instance_updated": True, "error": str(e)}
    # Counts as created since it was not in the manager
    return {**result, "instance_created": True}


async def handle_plugin_config_update_generic(
    type_id: str,
    config: dict[str, Any],
    enabled: bool | None,
    db_type: Any,
    manager_config: InstanceManagerConfig,
    *,
    replace_config: bool = False,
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
        enabled: Whether plugin type is enabled
        db_type: PluginTypeDB instance
        manager_config: InstanceManagerConfig with plugin-specific callbacks
        replace_config: Take ``config`` as an instance's whole config, not as changes to it

    Returns:
        Dictionary with instance_created/instance_updated status and instance_id
    """
    if type_id != manager_config.type_id:
        return None

    if not config and not manager_config.single_instance:
        # Only the type itself is switched: its instances keep their own state.
        return {"instance_created": False, "instance_updated": False}

    db_instance = await _stored_instance(config, manager_config)
    plugin_instance_id = _target_instance_id(config, manager_config)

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

    # Determine enabled status
    instance_enabled = (
        instance_enabled_flag
        if instance_enabled_flag is not None
        else (enabled if enabled is not None else (db_type.enabled if db_type else False))
    )
    # Convert string values to boolean
    if isinstance(instance_enabled, str):
        instance_enabled = instance_enabled.lower() in ("true", "1", "yes")
    instance_enabled = bool(instance_enabled)

    # Settings already stored are checked only before they are put to use
    if (instance_enabled or not keeps_config) and not await _is_valid(manager_config, new_config):
        logger.info(f"[{type_id}] Skipping instance update - config validation failed")
        return {"instance_created": False, "instance_updated": False}

    instance_config = dict(new_config)
    if manager_config.prepare_instance_config and not keeps_config:
        context = {
            "instance_name": instance_name,
            "instance_enabled": instance_enabled_flag,
            "type_enabled": enabled,
        }
        instance_config = manager_config.prepare_instance_config(new_config, context)

    if not db_instance:
        # Create new instance
        # Ensure uniqueness
        existing = await PluginDB.objects.get_or_none(id=plugin_instance_id)

        if existing:
            # The base id collides — append a suffix and re-check until it's
            # actually free. Without the re-check, a suffixed id that also exists
            # would be handed to register_plugin, raise "already registered", and
            # silently re-enable the wrong instance instead of creating a new one
            # (the timestamp wraps every 100s). See calvin-eaf.
            import time

            base_id = plugin_instance_id
            suffix = int(time.time() * 1000) % 100000
            plugin_instance_id = f"{base_id}-{suffix}"
            while await PluginDB.objects.get_or_none(id=plugin_instance_id):
                suffix += 1
                plugin_instance_id = f"{base_id}-{suffix}"

        logger.info(
            f"[{type_id}] Creating new instance: {plugin_instance_id} with name: {instance_name}"
        )

        try:
            plugin = await plugin_registry.register_plugin(
                plugin_id=plugin_instance_id,
                type_id=type_id,
                name=instance_name,
                config=instance_config,
                enabled=instance_enabled,
            )

            result = {
                "instance_created": True,
                "instance_id": plugin_instance_id,
            }

            if manager_config.on_instance_created:
                manager_config.on_instance_created(plugin, result)

            return result
        except ValueError as e:
            # Plugin already registered
            if "already registered" in str(e):
                logger.info(
                    f"[{type_id}] Plugin {plugin_instance_id} already registered, "
                    "ensuring it's enabled"
                )
                existing_plugin = plugin_manager.get_plugin(plugin_instance_id)
                if existing_plugin:
                    if instance_enabled and not existing_plugin.enabled:
                        existing_plugin.enable()
                    elif not instance_enabled and existing_plugin.enabled:
                        existing_plugin.disable()
                return {
                    "instance_created": False,
                    "instance_id": plugin_instance_id,
                    "already_exists": True,
                }
            raise
        except Exception as e:
            logger.exception("[{}] Failed to create instance", type_id)
            return {"instance_created": False, "error": str(e)}
    else:
        # Update existing instance
        logger.info(f"[{type_id}] Updating existing instance: {db_instance.id}")

        # Update instance name if provided
        if given_name:
            db_instance.name = given_name

        # Update enabled status
        final_enabled = (
            instance_enabled_flag
            if instance_enabled_flag is not None
            else (
                enabled
                if enabled is not None
                else (db_type.enabled if db_type else db_instance.enabled)
            )
        )
        if isinstance(final_enabled, str):
            final_enabled = final_enabled.lower() in ("true", "1", "yes")
        final_enabled = bool(final_enabled)

        # Update plugin in memory
        plugin = plugin_manager.get_plugin(db_instance.id)
        if plugin:
            if not keeps_config:
                await _apply_config(db_instance.id, instance_config)
            # A reinstall may have put a new object in its place meanwhile.
            plugin = plugin_manager.get_plugin(db_instance.id) or plugin

            if final_enabled:
                plugin.enable()
                if not plugin.is_running():
                    await plugin_manager.start_plugin(db_instance.id)
            else:
                plugin.disable()
                if plugin.is_running():
                    await plugin_manager.settle(db_instance.id)

            result = {
                "instance_updated": True,
                "instance_id": db_instance.id,
            }

            if manager_config.on_instance_updated:
                manager_config.on_instance_updated(plugin, result)

        elif final_enabled:
            # Not loaded, e.g. switched off when Calvin started: load it from its row
            result = await _load_instance(db_instance, instance_config)
            plugin = plugin_manager.get_plugin(db_instance.id)
            if plugin and manager_config.on_instance_created:
                manager_config.on_instance_created(plugin, result)
        else:
            # Switched off instances are not loaded, so only the row changes
            result = {"instance_updated": True, "instance_id": db_instance.id}

        # Update in database. This is the write that runs while other plugin
        # operations hold the SQLite write lock, so it retries (audit R11).
        if not keeps_config:
            db_instance.config = instance_config
        was_enabled = bool(db_instance.enabled)
        db_instance.enabled = final_enabled

        from app.utils.db_retry import retry_on_db_locked

        @retry_on_db_locked(max_retries=5, initial_delay=0.1, max_delay=1.0)
        async def _persist_update() -> None:
            if keeps_config:
                # Not the whole row: the settings may have been edited meanwhile.
                db_instance.updated_at = utcnow()
                await db_instance.update(_columns=["name", "enabled", "updated_at"])
            else:
                await db_instance.save_with_timestamp()
            if db_type and hasattr(db_type, "save_with_timestamp"):
                # Only update if it's a real Ormar model (not a mock in tests)
                try:
                    if final_enabled:
                        # Only a real off -> on transition of the instance turns the
                        # type on, under the same sealed-mode rule as every other
                        # enable path; an edit of an enabled instance leaves a
                        # deliberate type off alone.
                        if not was_enabled and not db_type.enabled:
                            from app.plugins.registry.enable_policy import turn_type_on

                            await turn_type_on(db_type.type_id)
                    else:
                        db_type.enabled = final_enabled
                        await db_type.save_with_timestamp()
                except (AttributeError, TypeError):
                    # Fallback for mocks or if save_with_timestamp doesn't exist
                    if hasattr(db_type, "update"):
                        db_type.enabled = final_enabled
                        await db_type.update()

        await _persist_update()

        current = plugin_manager.get_plugin(db_instance.id)
        if plugin and current and current is not plugin and not keeps_config:
            # Replaced by a reinstall before the row above was saved.
            await _apply_config(db_instance.id, instance_config)

        return result
