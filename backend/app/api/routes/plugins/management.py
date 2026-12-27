"""Plugin management endpoints - CRUD operations, installation, and actions."""

import asyncio
import json
import shutil
import sys
import tempfile
from datetime import UTC, datetime
from pathlib import Path
from typing import Annotated, Any, Literal

import httpx
from fastapi import APIRouter, Body, File, HTTPException, Query, UploadFile
from loguru import logger
from pydantic import BaseModel, ConfigDict, Field, TypeAdapter, ValidationError, WithJsonSchema

from app.models.db_models import PluginDB, PluginTypeDB
from app.plugins.actions import describe_unknown
from app.plugins.base import PluginType
from app.plugins.compat import (
    PluginNeedsNewerCalvinError,
    check_requirement,
    needs_newer_calvin_detail,
    requirement_of,
)
from app.plugins.instance_store import (
    Save,
    saving,
    settings_for,
    stored_type_settings,
    type_settings_slot,
)
from app.plugins.isolated_check import run_isolated_plugin_check
from app.plugins.loader import plugin_loader
from app.plugins.manager import failure_reason, plugin_manager
from app.plugins.registry.enable_policy import SEALED_REASON
from app.plugins.registry.loader import load_plugin_types_for_single
from app.plugins.reinstall import one_plugin_change_at_a_time
from app.plugins.utils.instance_manager import (
    SavedUpdate,
    SettingsIncompleteError,
    find_stored_instance,
    finish_update,
    save_update,
)
from app.plugins.utils.secrets import (
    SecretEndpointChangedError,
    carried_settings,
    changed_addresses,
    declared_keys_for_type,
    drop_unchanged_secrets,
    endpoint_keys_for_type,
    keep_stored_secrets,
    kept_secrets,
    merge_settings,
    require_same_address,
    secret_keys_for_type,
)
from app.services import plugin_catalog
from app.services.config_service import config_service
from app.services.csp import get_sealed_mode
from app.services.event_system import event_system
from app.services.legacy_mode_themes import clear_theme_choices
from app.services.plugin_installer import (
    REPLACED_DIR,
    plugin_installer,
    read_origin,
    run_installer_op,
)
from app.services.theme_installer import theme_installer
from app.services.validation import validate_plugin_id
from app.utils.errors import internal_error, raise_site

from .config import mask_sensitive_config, normalize_plugin_config
from .themes import BUILTIN_THEMES, _unregister_theme_from_db


def _require_valid_id(plugin_id: str) -> None:
    """Reject an unsafe plugin/theme id with 400 before it reaches the filesystem."""
    try:
        validate_plugin_id(plugin_id)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e


router = APIRouter()

# Cross-cutting type-level keys that all plugins support, regardless of
# whether they declare them in their own common_config_schema.
UNIVERSAL_TYPE_CONFIG_KEYS = frozenset({"display_order"})


async def _rollback_install(plugin_id: str) -> None:
    """Undo a failed install: a reinstall gets its old copy back."""
    await run_installer_op(plugin_installer.rollback_install, plugin_id)
    restored = plugin_installer.get_plugin_manifest(plugin_id)
    if restored and not plugin_loader.installed_plugin_type_ids(plugin_id):
        # The old copy was not running (broken, or off); record why again.
        plugin_loader.unload_installed_plugin(plugin_id)
        plugin_loader.load_installed_plugins()


async def _finish_install(plugin_id: str) -> None:
    """The install passed its checks: drop the replaced copy, which makes it final.

    Raises only while the old copy is still there to go back to.
    """
    try:
        await run_installer_op(plugin_installer.finish_install, plugin_id)
    except Exception:
        if (plugin_installer.plugins_dir / REPLACED_DIR / plugin_id).exists():
            raise
        logger.exception("Plugin {} is installed, but tidying up after it failed", plugin_id)


async def _check_plugin_in_child(plugin_id: str) -> None:
    """Import a freshly installed plugin in a child process before the server does.

    A rejected upload is never imported into the server: the child reports import,
    ``sys.exit()`` and metadata errors, and on any error the plugin is rolled back
    (directory removed, pip packages undone) and the caller gets a 400.
    """
    errors = await run_installer_op(run_isolated_plugin_check, plugin_id)
    if not errors:
        return
    try:
        await _rollback_install(plugin_id)
    except Exception as cleanup_exc:  # noqa: BLE001
        logger.warning(
            "Failed to roll back plugin {} after the isolated check failed: {}",
            plugin_id,
            cleanup_exc,
        )
    detail = f"Plugin {plugin_id} failed validation:\n  - " + "\n  - ".join(errors)
    raise HTTPException(status_code=400, detail=detail)


def _validate_just_installed_plugin(plugin_id: str) -> list[str]:
    """Check that a freshly installed plugin actually registered a plugin class.

    Returns a list of human-readable error strings (empty if the plugin loaded
    cleanly). Since PluginMetadata is validated at class-definition time, a
    display_schema.kind typo or malformed metadata raises during import — the
    loader records that error and we surface it here at install time, instead
    of letting the plugin install "successfully" but never appear in the UI.
    """
    load_error = plugin_loader.get_load_error(plugin_id)
    if load_error:
        return [load_error]
    module_name = f"installed_plugin_{plugin_id}"
    if sys.modules.get(module_name) is None:
        return [
            f"Plugin module {module_name!r} did not load. "
            "Check the backend log for an import or syntax error in plugin.py."
        ]
    if not plugin_loader.installed_plugin_type_ids(plugin_id):
        return [
            "plugin.py does not declare a plugin class "
            "(a BasePlugin subclass with a `metadata = PluginMetadata(...)` attribute)."
        ]
    return []


class PluginManifestEnvelope(BaseModel):
    manifest: dict[str, Any]


class PluginInstallResponse(BaseModel):
    success: bool
    message: str
    manifest: dict[str, Any]
    requires_restart: bool


class PluginDeleteResponse(BaseModel):
    success: bool
    message: str


class PluginListResponse(BaseModel):
    plugins: list[dict[str, Any]]
    total: int


class NeedsCalvin(BaseModel):
    requires: Any
    update_helps: bool


class InstalledFrom(BaseModel):
    kind: Literal["catalog", "github", "local", "zip"]
    repo: str | None
    ref: str | None


class InstalledPluginEntry(BaseModel):
    """A manifest, plus what the host says about it (themes carry none of these)."""

    model_config = ConfigDict(extra="allow")

    needs_calvin: NeedsCalvin | None = None
    load_error: str | None = None
    error_message: str | None = None
    installed_from: InstalledFrom | None = None


class PluginUpdatesResponse(BaseModel):
    checked_at: str | None
    check_error: str | None


class InstalledPluginListResponse(BaseModel):
    plugins: list[InstalledPluginEntry]
    total: int


class PluginTypeConfigUpdateRequest(BaseModel):
    enabled: bool | None = None
    config: dict[str, Any] = {}


class PluginTypeConfigUpdateResponse(BaseModel):
    success: bool
    message: str
    plugin_id: str


@router.get("/plugins", response_model=PluginListResponse)
async def get_plugins(
    plugin_type: str | None = Query(None, description="Optional plugin type filter"),
):
    """
    Get all plugin types, optionally filtered by type.

    Args:
        plugin_type: Optional plugin type filter
            ('calendar', 'image', 'service', 'theme', 'backend')

    Returns:
        List of plugin types with their common configuration
    """
    # Normalize plugin_type: treat empty string as None
    if plugin_type == "":
        plugin_type = None

    # Parse plugin type if provided
    pt = None
    include_themes = False
    only_themes = False
    if plugin_type:
        plugin_type_lower = plugin_type.lower()
        try:
            pt = PluginType(plugin_type_lower)
            if pt == PluginType.THEME:
                only_themes = True
                include_themes = True
        except ValueError:
            valid_types = "calendar, image, service, theme, backend"
            raise HTTPException(
                status_code=400,
                detail=f"Invalid plugin type: {plugin_type}. Valid types: {valid_types}",
            )

    plugin_types = plugin_loader.get_plugin_types()

    # Filter out test plugins
    plugin_types = [t for t in plugin_types if not t.type_id.startswith("test_")]

    # Filter by plugin type if specified
    if pt:
        plugin_types = [t for t in plugin_types if t.plugin_type == pt]

    # Load enabled status and error messages from database
    try:
        db_types_list = await PluginTypeDB.objects.all()
        db_types = {db_type.type_id: db_type for db_type in db_types_list}
    except Exception:
        logger.exception(
            "[get_plugins] Failed to load plugin types from database. "
            "This may indicate missing tables. Check database initialization."
        )
        # Continue with empty dict - app won't crash but plugins won't load
        db_types = {}

    # Convert to response format
    result = []
    # Only add regular plugins if not filtering for themes only
    if not only_themes:
        for type_info in plugin_types:
            type_id = type_info.type_id
            plugin_type_enum = type_info.plugin_type

            # Get plugin type info from database (including error messages)
            db_type = db_types.get(type_id)
            enabled = db_type.enabled if db_type else True  # Default to enabled
            error_message = db_type.error_message if db_type else None

            # Keep field schema separate from saved values. Older versions stored
            # common config values in common_config_schema, but the frontend needs
            # schema entries here; values are loaded from /plugins/{id}/config.
            metadata_schema = type_info.common_config_schema or {}
            db_schema = (
                db_type.common_config_schema if db_type and db_type.common_config_schema else {}
            )
            merged_schema = {**metadata_schema}
            for key in UNIVERSAL_TYPE_CONFIG_KEYS:
                if key in db_schema:
                    merged_schema[key] = db_schema[key]

            plugin_info: dict[str, Any] = {
                "id": type_id,
                "name": type_info.name,
                "type": plugin_type_enum.value
                if hasattr(plugin_type_enum, "value")
                else str(plugin_type_enum),
                "description": type_info.description or "",
                "icon": type_info.icon,
                "config_schema": merged_schema,  # Legacy name
                "common_config_schema": merged_schema,  # Also send as common_config_schema for frontend
                "instance_config_schema": type_info.instance_config_schema,
                "enabled": enabled,
                "ui_actions": type_info.ui_actions,  # Plugin-specific actions (buttons)
                # Plugin-specific sections (upload, manage, etc.)
                "ui_sections": type_info.ui_sections,
                # Whether plugin supports multiple instances
                "supports_multiple_instances": type_info.supports_multiple_instances,
                # Human-readable label for a single instance (e.g. "Location", "Device")
                "instance_label": type_info.instance_label,
                # Display metadata, so the settings UI can tell a web page from a
                # card/clock-bar plugin without a request per plugin. A plugin
                # with display variants reports its default one here; each
                # instance's own is on GET /plugins/{id}/instances.
                "display_schema": type_info.default_display_schema(),
                "statusbar_schema": type_info.statusbar_schema,
            }

            # Include error message if plugin is broken
            if error_message:
                plugin_info["error_message"] = error_message

            result.append(plugin_info)

    # Add themes from filesystem (no longer stored in database)
    # Include themes when:
    # 1. Explicitly requested (plugin_type == "theme")
    # 2. No filter specified (plugin_type is None) - show all types including themes
    if include_themes or plugin_type is None:
        try:
            # Get built-in themes from BUILTIN_THEMES
            for theme_id, theme_manifest in BUILTIN_THEMES.items():
                theme_entry = {
                    "id": theme_id,
                    "name": theme_manifest.get("name", theme_id),
                    "type": PluginType.THEME.value,
                    "description": theme_manifest.get("description", ""),
                    "config_schema": {},
                    "instance_config_schema": {},
                    "enabled": True,  # Built-in themes are always enabled
                    "ui_actions": [],
                    "ui_sections": [],
                    "supports_multiple_instances": False,
                    "is_builtin": True,
                    "version": theme_manifest.get("version", "1.0.0"),
                    "theme_api": theme_manifest.get("theme_api", 2),
                    "made_here": False,
                    "selectable": theme_manifest.get("selectable", True),
                    "validation_errors": theme_manifest.get("validation_errors", []),
                    "validation_warnings": theme_manifest.get("validation_warnings", []),
                }
                result.append(theme_entry)

            # Get installed themes from filesystem
            installed_themes = theme_installer.get_installed_themes()
            for theme_manifest in installed_themes:
                theme_id = theme_manifest.get("id")
                if not theme_id:
                    continue

                # Skip if already added as built-in
                if theme_id in BUILTIN_THEMES:
                    continue

                theme_entry = {
                    "id": theme_id,
                    "name": theme_manifest.get("name", theme_id),
                    "type": PluginType.THEME.value,
                    "description": theme_manifest.get("description", ""),
                    "config_schema": {},
                    "instance_config_schema": {},
                    "enabled": True,  # Installed themes are enabled by default
                    "ui_actions": [],
                    "ui_sections": [],
                    "supports_multiple_instances": False,
                    "is_builtin": False,
                    "version": theme_manifest.get("version", "1.0.0"),
                    "theme_api": theme_manifest.get("theme_api", 2),
                    # Made in Calvin: can be changed here (calvin-dugi.1).
                    "made_here": isinstance(theme_manifest.get("made_here"), dict),
                    "selectable": theme_manifest.get("selectable", True),
                    "validation_errors": theme_manifest.get("validation_errors", []),
                    "validation_warnings": theme_manifest.get("validation_warnings", []),
                }
                result.append(theme_entry)
        except Exception:
            logger.exception("[get_plugins] Error including themes")

    return {"plugins": result, "total": len(result)}


# Specific routes must come before parameterized routes to avoid path conflicts
@router.get(
    "/plugins/installed",
    response_model=InstalledPluginListResponse,
    response_model_exclude_unset=True,
)
async def get_installed_plugins():
    """
    Get list of installed plugins and themes.

    Returns:
        List of installed plugin and theme manifests
    """
    try:
        plugins = plugin_installer.get_installed_plugins()
        type_errors = {
            row.type_id: row.error_message
            for row in await PluginTypeDB.objects.all()
            if row.error_message
        }
        # Remove internal path from response
        for plugin in plugins:
            plugin.pop("_installed_path", None)
            compat = check_requirement(requirement_of(plugin))
            plugin["needs_calvin"] = (
                None
                if compat.met
                else {"requires": compat.requires, "update_helps": compat.update_helps}
            )
            plugin["load_error"] = plugin_loader.get_load_error(plugin.get("id"))
            # A package that did not load has no types; its row carries its own id.
            type_ids = plugin_loader.installed_plugin_type_ids(plugin.get("id")) or [
                plugin.get("id")
            ]
            plugin["error_message"] = plugin["load_error"] or next(
                (type_errors[t] for t in sorted(type_ids) if t in type_errors), None
            )
            plugin["installed_from"] = read_origin(plugin.pop("_installed_from", None))

        # Also include installed themes
        themes = theme_installer.get_installed_themes()
        # Remove internal path from response
        for theme in themes:
            theme.pop("_installed_path", None)
            # Add type field to distinguish from plugins
            theme["type"] = PluginType.THEME.value

        result = plugins + themes
        return {"plugins": result, "total": len(result)}
    except Exception as e:
        raise internal_error(
            "plugin_list_failed",
            "Could not list installed plugins. Check the server logs for details.",
            error=e,
        ) from e


@router.get("/plugins/updates", response_model=PluginUpdatesResponse)
async def get_plugin_updates():
    """When the plugin catalog was last read, and why the latest try failed."""
    return plugin_catalog.check_state()


@router.post("/plugins/updates/check", response_model=PluginUpdatesResponse)
async def check_plugin_updates():
    """Read the plugin catalog again, at most once a minute."""
    try:
        return await plugin_catalog.check_now()
    except plugin_catalog.CheckTooSoonError as e:
        raise HTTPException(
            status_code=429,
            detail={"code": "rate_limited", "message": str(e), "retry_after": e.retry_after},
            headers={"Retry-After": str(e.retry_after)},
        ) from e


@router.post("/plugins/inspect", response_model=PluginManifestEnvelope)
async def inspect_plugin(file: UploadFile = File(...)):
    """
    Read plugin.json from a zip without installing it.

    Returns the manifest so the caller can check dependencies.packages and
    show a security warning before committing to an install.
    """
    if not file.filename:
        raise HTTPException(status_code=400, detail="No file provided")

    temp_path = None
    try:
        with tempfile.NamedTemporaryFile(delete=False, suffix=".zip") as temp_file:
            shutil.copyfileobj(file.file, temp_file)
            temp_path = Path(temp_file.name)

        manifest = plugin_installer.validate_plugin_package(temp_path)
        return {"manifest": manifest}
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    finally:
        if temp_path and temp_path.exists():
            try:
                temp_path.unlink()
            except (PermissionError, OSError):
                pass


@router.post("/plugins/install", response_model=PluginInstallResponse)
@one_plugin_change_at_a_time
async def install_plugin(
    file: UploadFile = File(...),
    plugin_id: str | None = None,
):
    """
    Install a plugin from a zip file or directory.

    Args:
        file: Plugin package zip file
        plugin_id: Optional plugin ID override

    Returns:
        Plugin manifest
    """
    if not file.filename:
        raise HTTPException(status_code=400, detail="No file provided")
    if plugin_id is not None:
        _require_valid_id(plugin_id)

    # Save uploaded file to temporary location
    temp_path = None
    try:
        with tempfile.NamedTemporaryFile(delete=False, suffix=".zip") as temp_file:
            # Write uploaded file to temp file
            shutil.copyfileobj(file.file, temp_file)
            temp_path = Path(temp_file.name)

        # Install plugin
        try:
            manifest = await run_installer_op(
                plugin_installer.install_plugin,
                temp_path,
                plugin_id,
                installed_from={"kind": "zip"},
            )

            # Validate it in a child interpreter first: the server must never
            # import an upload that errors, exits or hangs at import time.
            installed_id = manifest["id"]
            await _check_plugin_in_child(installed_id)

            # Reload plugins to include the newly installed one
            plugin_loader.load_installed_plugins()

            # Surface metadata validation failures immediately. Without this,
            # a plugin with (e.g.) an invalid display_schema.kind would install
            # "successfully" but never appear in the UI because get_plugin_types
            # silently swallows the PluginDefinition.from_raw error.
            validation_errors = _validate_just_installed_plugin(installed_id)
            if validation_errors:
                # Roll back: remove the broken plugin so the user can fix and retry.
                try:
                    await _rollback_install(installed_id)
                except Exception as cleanup_exc:  # noqa: BLE001
                    logger.warning(
                        "Failed to roll back invalid plugin {} after validation errors: {}",
                        installed_id,
                        cleanup_exc,
                    )
                detail = f"Plugin {installed_id} failed validation:\n  - " + "\n  - ".join(
                    validation_errors
                )
                raise HTTPException(status_code=400, detail=detail)

            # Emit plugin_installed event
            try:
                await event_system.emit_event(
                    "plugin_installed",
                    {
                        "plugin_id": manifest["id"],
                        "plugin_type": manifest.get("type", "unknown"),
                        "version": manifest.get("version", "unknown"),
                        "installed_at": datetime.now(UTC).isoformat(),
                    },
                    wait_for_handlers=False,  # Fire-and-forget
                )
                logger.debug(f"Emitted plugin_installed event for plugin {manifest['id']}")
            except Exception as e:
                # Don't fail plugin installation if event emission fails
                logger.warning(
                    f"Failed to emit plugin_installed event for plugin {manifest['id']}: {e}"
                )

            # Register the plugin type now so it appears without a restart.
            await load_plugin_types_for_single(installed_id)
            await _finish_install(installed_id)
            return {
                "success": True,
                "message": f"Plugin {manifest['id']} installed successfully",
                "manifest": manifest,
                "requires_restart": manifest.get("requirements", {}).get("restart_required", False),
            }
        except HTTPException:
            raise
        except PluginNeedsNewerCalvinError as e:
            raise HTTPException(status_code=409, detail=needs_newer_calvin_detail(e)) from e
        except ValueError as e:
            raise HTTPException(status_code=400, detail=str(e))
        except Exception as e:
            raise internal_error(
                "plugin_install_failed",
                "Could not install the plugin. Check the server logs for details.",
                error=e,
            ) from e
    finally:
        # Clean up temp file
        if temp_path and temp_path.exists():
            try:
                temp_path.unlink()
            except (PermissionError, OSError):
                # File might be locked on Windows, ignore
                pass


@router.get("/plugins/installed/{plugin_id}")
async def get_installed_plugin(plugin_id: str):
    """
    Get manifest for an installed plugin.

    Args:
        plugin_id: Plugin identifier

    Returns:
        Plugin manifest
    """
    _require_valid_id(plugin_id)
    manifest = plugin_installer.get_plugin_manifest(plugin_id)
    if not manifest:
        raise HTTPException(status_code=404, detail=f"Plugin {plugin_id} not found")
    manifest["installed_from"] = read_origin(manifest.pop("_installed_from", None))
    return manifest


@router.delete("/plugins/installed/{plugin_id}", response_model=PluginDeleteResponse)
@one_plugin_change_at_a_time
async def uninstall_plugin(plugin_id: str):
    """
    Uninstall a plugin or theme.

    Args:
        plugin_id: Plugin/theme identifier

    Returns:
        Success message
    """
    _require_valid_id(plugin_id)
    try:
        # Check if it's a theme by checking database
        db_type = await PluginTypeDB.objects.get_or_none(type_id=plugin_id)

        plugin_type_str = None
        if db_type:
            plugin_type_str = db_type.plugin_type

        if db_type and db_type.plugin_type == PluginType.THEME.value:
            # Uninstall theme
            theme_installer.uninstall_theme(plugin_id)
            # Before the row goes: a "dark" left chosen without one would be taken
            # for the retired theme at the next start.
            await clear_theme_choices(plugin_id)
            # Remove theme from database
            await _unregister_theme_from_db(plugin_id)

            # Emit plugin_uninstalled event
            try:
                await event_system.emit_event(
                    "plugin_uninstalled",
                    {
                        "plugin_id": plugin_id,
                        "plugin_type": PluginType.THEME.value,
                        "uninstalled_at": datetime.now(UTC).isoformat(),
                    },
                    wait_for_handlers=False,  # Fire-and-forget
                )
                logger.debug(f"Emitted plugin_uninstalled event for theme {plugin_id}")
            except Exception as e:
                # Don't fail plugin uninstallation if event emission fails
                logger.warning(
                    f"Failed to emit plugin_uninstalled event for theme {plugin_id}: {e}"
                )

            return {
                "success": True,
                "message": f"Theme {plugin_id} uninstalled successfully",
            }
        else:
            # Uninstall regular plugin
            await run_installer_op(plugin_installer.uninstall_plugin, plugin_id)

            # Stop and delete all instances of this plugin type
            db_instances = await PluginDB.objects.filter(type_id=plugin_id).all()
            # Together: a plugin that hangs costs one timeout, not one per instance.
            await asyncio.gather(*(plugin_manager.remove_plugin(row.id) for row in db_instances))
            for db_instance in db_instances:
                await db_instance.delete()
                logger.info(f"Removed plugin instance {db_instance.id} from database")

            # Remove plugin from database (plugin_types table)
            # Only remove if it exists in the database
            # This ensures the plugin won't show up after uninstalling
            if db_type:
                await db_type.delete()
                logger.info(f"Removed plugin {plugin_id} from database")

            # Remove the plugin's classes and module so it no longer appears
            # in get_plugin_types()
            plugin_loader.unload_installed_plugin(plugin_id)

            # Emit plugin_uninstalled event
            try:
                await event_system.emit_event(
                    "plugin_uninstalled",
                    {
                        "plugin_id": plugin_id,
                        "plugin_type": plugin_type_str or "unknown",
                        "uninstalled_at": datetime.now(UTC).isoformat(),
                    },
                    wait_for_handlers=False,  # Fire-and-forget
                )
                logger.debug(f"Emitted plugin_uninstalled event for plugin {plugin_id}")
            except Exception as e:
                # Don't fail plugin uninstallation if event emission fails
                logger.warning(
                    f"Failed to emit plugin_uninstalled event for plugin {plugin_id}: {e}"
                )

            return {
                "success": True,
                "message": f"Plugin {plugin_id} uninstalled successfully",
            }
    except ValueError as e:
        raise internal_error(
            "plugin_not_uninstallable",
            "Could not uninstall this plugin: it is not installed by Calvin or cannot be "
            "removed automatically.",
            status_code=404,
            error=e,
        ) from e
    except Exception as e:
        raise internal_error(
            "plugin_uninstall_failed",
            "Could not uninstall the plugin. Check the server logs for details.",
            error=e,
        ) from e


@router.get("/plugins/{plugin_id}")
async def get_plugin(plugin_id: str):
    """Get a specific plugin type or theme by ID."""
    # Validate plugin_id - reject invalid values that indicate frontend bugs
    if (
        not plugin_id
        or plugin_id.strip() == ""
        or plugin_id.lower() in ("none", "null", "undefined")
    ):
        logger.warning(f"Invalid plugin_id received: {plugin_id} | Path: /api/plugins/{plugin_id}")
        raise HTTPException(status_code=400, detail=f"Invalid plugin ID: {plugin_id}")

    # Check if it's a theme first (check built-in, then database, then installed)
    theme_manifest = None

    # Check built-in themes first
    if plugin_id in BUILTIN_THEMES:
        theme_manifest = BUILTIN_THEMES.get(plugin_id)
    else:
        # Check database
        db_type = await PluginTypeDB.objects.get_or_none(type_id=plugin_id)

        if db_type and db_type.plugin_type == PluginType.THEME.value:
            # It's a theme in database - try to get manifest
            try:
                theme_manifest = theme_installer.get_theme_manifest(plugin_id)
            except Exception:
                pass

    # If still not found, try installed themes (might not be in DB yet)
    if not theme_manifest:
        try:
            theme_manifest = theme_installer.get_theme_manifest(plugin_id)
        except Exception:
            pass

    if theme_manifest:
        # Remove internal path if present
        theme_manifest.pop("_installed_path", None)
        return theme_manifest

    # Not a theme - look up the registered plugin type
    plugin_types = plugin_loader.get_plugin_types()
    type_info = next((t for t in plugin_types if t.type_id == plugin_id), None)

    if not type_info:
        raise HTTPException(status_code=404, detail="Plugin type not found")

    # Get enabled status and error message from database
    db_type = await PluginTypeDB.objects.get_or_none(type_id=plugin_id)

    enabled = db_type.enabled if db_type else True
    error_message = db_type.error_message if db_type else None

    # Keep field schema separate from saved values. Values are served by
    # /plugins/{id}/config, while this endpoint provides plugin metadata.
    metadata_schema = type_info.common_config_schema or {}
    db_schema = db_type.common_config_schema if db_type and db_type.common_config_schema else {}
    merged_schema = {**metadata_schema}
    for key in UNIVERSAL_TYPE_CONFIG_KEYS:
        if key in db_schema:
            merged_schema[key] = db_schema[key]

    plugin_info: dict[str, Any] = {
        "id": type_info.type_id,
        "name": type_info.name,
        "type": type_info.plugin_type.value
        if hasattr(type_info.plugin_type, "value")
        else str(type_info.plugin_type),
        "description": type_info.description or "",
        "config_schema": merged_schema,
        "display_schema": type_info.default_display_schema(),
        "statusbar_schema": type_info.statusbar_schema,
        "enabled": enabled,
    }

    # Include error message if plugin is broken
    if error_message:
        plugin_info["error_message"] = error_message

    return plugin_info


def _lend_type_secrets(
    plugin_id: str, config: dict[str, Any], own: dict[str, Any], type_config: dict[str, Any]
) -> dict[str, Any]:
    """Fill the secrets an update leaves blank, and its instance has none for, from the type's.

    Only for an instance with the same address as the type's saved settings.
    ``own`` is the instance's stored config, empty for a new instance.
    """
    keys = secret_keys_for_type(plugin_id, {**type_config, **own, **config})
    blank = {key for key in kept_secrets(config, type_config, keys) if key in config}
    blank -= {key for key in keys if own.get(key)}
    settings = {k: v for k, v in config.items() if not k.startswith("_instance_")}
    result = {**own, **drop_unchanged_secrets(settings, keys)}
    if not blank or changed_addresses(plugin_id, type_config, result):
        return config
    return keep_stored_secrets(config, type_config, blank)


async def _keep_stored_type_secrets(
    plugin_id: str,
    config: dict[str, Any],
    instance_id: str | None = None,
    *,
    require_endpoint: bool = False,
) -> dict[str, Any]:
    """
    Fill secrets a settings form sent back blank or masked, for one call to the plugin.

    Secrets are never sent to the frontend, so a blank one means "unchanged"
    (audit S4). Stored values come from the instance being edited, if any, and
    from the type config when it has the same address. A stored secret is only
    used for the address it was stored for; for another one the answer is a 400
    asking the caller to re-enter it. With ``require_endpoint`` (the scan
    route) a stored secret is also never reused when the type names no
    endpoint field at all (no url-like name, ``url`` type or ``ui.endpoint``):
    the host cannot tell whether the address changed, so it fails closed. That
    decision is made from the type's schema only (for legacy rows, a stored key
    also counts only when the current schema declares it); keys the request
    invents never count.
    """
    stored = await stored_type_settings(plugin_id)
    instance_id = instance_id or config.get("_instance_id")
    if instance_id:
        db_instance = await PluginDB.objects.get_or_none(id=instance_id, type_id=plugin_id)
        if db_instance:
            own = dict(db_instance.config or {})
            if changed_addresses(plugin_id, stored, own):
                stored = {
                    k: v
                    for k, v in stored.items()
                    if k not in secret_keys_for_type(plugin_id, stored)
                }
            stored.update(own)
    keys = secret_keys_for_type(plugin_id, {**stored, **config})
    if not keys:
        return config
    kept = kept_secrets(config, stored, keys)
    # What the host can tell the address from: the type's schema first, then
    # stored keys the current schema also declares (rows written before the
    # schema said so). A stored key the schema does not declare never counts:
    # it could otherwise hide an address the type declares but does not mark.
    # The request never counts here — an invented key would satisfy the gate.
    known_endpoints = endpoint_keys_for_type(plugin_id)
    if not known_endpoints:
        declared = declared_keys_for_type(plugin_id)
        known_endpoints = endpoint_keys_for_type(plugin_id, stored) & declared
    if require_endpoint and not known_endpoints and kept:
        raise HTTPException(
            status_code=400,
            detail=(
                f"Re-enter {', '.join(kept)}: the stored value is not reused "
                "for this plugin's settings"
            ),
        )
    filled = keep_stored_secrets(config, stored, keys)
    # The plugin gets the form as it is, so with a filled secret in it a missing
    # address is the plugin's default one, not the stored one.
    after = filled if any(key in config for key in kept) else {**stored, **filled}
    try:
        require_same_address(plugin_id, stored, after, kept)
    except SecretEndpointChangedError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    return filled


async def _update_plugin_type(
    plugin_id: str,
    config: dict[str, Any],
    enabled: bool | None = None,
) -> dict[str, Any]:
    """
    Update plugin type common configuration and enabled status.

    This endpoint ONLY handles plugin types, not instances.
    For instance updates, use PUT /plugins/instances/{instance_id}

    Args:
        plugin_id: Plugin type ID (e.g., 'google', 'ical', 'local', 'light', 'midnight')
        config: Configuration dictionary with common settings and/or enabled status
    """
    logger.debug(f"Updating plugin type {plugin_id} with config keys: {list(config.keys())}")

    # Clean config values - ensure all values are strings, not objects
    config = normalize_plugin_config(config)
    # Until the instance's plugin accepts the update, this can be taken back with it.
    type_save = Save()
    try:
        async with saving(plugin_id):
            type_info, previous_enabled, saved = await _save_plugin_type(
                plugin_id, config, enabled, type_save
            )
        if saved is not None:
            await finish_update(saved)
    except HTTPException:
        raise
    except (SecretEndpointChangedError, SettingsIncompleteError) as e:
        # Raised before anything is written, or with everything taken back.
        raise HTTPException(status_code=400, detail=str(e)) from e
    except Exception as e:
        async with saving(plugin_id):
            await type_save.take_back()
        # Not error=e: a plugin's own error text can carry config.
        logger.error(
            "Updating plugin type {} failed: {} at {}", plugin_id, failure_reason(e), raise_site(e)
        )
        raise internal_error(
            "plugin_config_apply_failed",
            "Could not apply the plugin configuration. Check the server logs for details.",
        ) from None
    finally:
        type_save.accept()

    # Emit plugin_enabled or plugin_disabled events if enabled status changed
    if enabled is not None and previous_enabled is not None and previous_enabled != enabled:
        # Get plugin type as string
        plugin_type_enum = type_info.plugin_type
        plugin_type_str = (
            plugin_type_enum.value if hasattr(plugin_type_enum, "value") else str(plugin_type_enum)
        )

        event_type = "plugin_enabled" if enabled else "plugin_disabled"
        try:
            await event_system.emit_event(
                event_type,
                {
                    "plugin_id": plugin_id,
                    "plugin_type": plugin_type_str,
                    f"{'enabled' if enabled else 'disabled'}_at": datetime.now(UTC).isoformat(),
                },
                wait_for_handlers=False,  # Fire-and-forget
            )
            logger.debug(f"Emitted {event_type} event for plugin {plugin_id}")
        except Exception as e:
            # Don't fail plugin update if event emission fails
            logger.warning(f"Failed to emit {event_type} event for plugin {plugin_id}: {e}")

    return {
        "success": True,
        "message": "Plugin type configuration updated",
        "plugin_id": plugin_id,
    }


async def _save_plugin_type(
    plugin_id: str, config: dict[str, Any], enabled: bool | None, type_save: Save
) -> tuple[Any, bool | None, SavedUpdate | None]:
    """Store what an update of a plugin type carries. The caller holds ``saving``.

    Returns:
        The type's metadata, the state it had, and the update of its instance to
        finish, None if the update is not for an instance.
    """
    stored_type_config = await stored_type_settings(plugin_id)
    sent = {k: v for k, v in config.items() if not k.startswith("_instance_")}
    # The place is the type's own; an instance has one in its row.
    instance_update = {k: v for k, v in config.items() if k not in UNIVERSAL_TYPE_CONFIG_KEYS}
    # Both are checked before anything is written. A blank secret means
    # "unchanged": for the saved type settings the one they have, for the
    # instance the one it has, or else the type's.
    type_config = merge_settings(plugin_id, stored_type_config, sent) if sent else {}
    instance = await find_stored_instance(plugin_id, instance_update)
    own = dict(instance.config or {}) if instance else {}
    instance_update = _lend_type_secrets(plugin_id, instance_update, own, stored_type_config)
    if instance:
        merge_settings(
            plugin_id,
            own,
            {k: v for k, v in instance_update.items() if not k.startswith("_instance_")},
        )

    # Look up the registered plugin type first
    plugin_types = plugin_loader.get_plugin_types()
    type_info = next((t for t in plugin_types if t.type_id == plugin_id), None)

    if not type_info:
        # Check if it might be an instance ID to provide helpful error
        db_plugin_instance = await PluginDB.objects.get_or_none(id=plugin_id)
        if db_plugin_instance:
            raise HTTPException(
                status_code=400,
                detail=(
                    f"'{plugin_id}' is a plugin instance ID, not a plugin type ID. "
                    f"Use PUT /plugins/instances/{plugin_id} to update instances."
                ),
            )
        raise HTTPException(
            status_code=404,
            detail=(
                f"Plugin type '{plugin_id}' not found. "
                f"If '{plugin_id}' is an instance ID, use PUT /plugins/instances/{plugin_id}"
            ),
        )

    # Check if it's a theme first (themes use type_id directly)
    db_type = await PluginTypeDB.objects.get_or_none(type_id=plugin_id)

    # Sealed-mode guard: refuse to ENABLE a plugin that declares browser_origins,
    # so the operator never ends up with a silently browser-blocked widget. Only
    # a False->True transition is blocked; already-enabled plugins are untouched.
    if enabled is True and getattr(type_info, "browser_origins", None):
        already_enabled = bool(db_type and db_type.enabled)
        if not already_enabled and await get_sealed_mode():
            raise HTTPException(
                status_code=403,
                detail=(
                    "Cannot enable a plugin that declares browser_origins while "
                    "sealed mode is on. Disable sealed mode first (Settings → Security)."
                ),
            )

    if db_type and db_type.plugin_type == PluginType.THEME.value:
        # Themes have a state only, no config and no instances
        previous_enabled = db_type.enabled
        if enabled is not None:
            await type_save.write(db_type, enabled=enabled)
        return type_info, previous_enabled, None

    # Store previous enabled state for event emission
    previous_enabled = None
    if db_type:
        previous_enabled = db_type.enabled

    # If not found as plugin type, create it
    if not db_type:
        # Create new plugin type in database
        plugin_type = type_info.plugin_type
        # Store schema in common_config_schema, not ordinary config values.
        # Ordinary values are stored in config_service below.
        metadata_schema = type_info.common_config_schema or {}
        filtered_config = (
            {k: v for k, v in config.items() if k in UNIVERSAL_TYPE_CONFIG_KEYS} if config else {}
        )
        initial_schema = {**metadata_schema, **filtered_config}
        logger.debug(
            f"Creating new plugin type {plugin_id} with schema: {initial_schema}, "
            f"config={mask_sensitive_config(config)}, metadata_schema={metadata_schema}"
        )
        from app.utils.db_retry import retry_on_db_locked

        @retry_on_db_locked(max_retries=5, initial_delay=0.1, max_delay=1.0)
        async def _create_plugin_type():
            return await PluginTypeDB.objects.create(
                type_id=plugin_id,
                plugin_type=plugin_type.value
                if hasattr(plugin_type, "value")
                else str(plugin_type),
                name=type_info.name,
                description=type_info.description or "",
                version=type_info.version,
                common_config_schema=initial_schema,
                enabled=enabled if enabled is not None else True,
            )

        db_type = await _create_plugin_type()
    else:
        # Update existing plugin type
        changes: dict[str, Any] = {}
        if enabled is not None:
            changes["enabled"] = enabled
            if enabled is True and db_type.error_message == SEALED_REASON:
                # Turned on after unsealing: the recorded reason is stale.
                changes["error_message"] = None
        # Only universal schema-backed values are stored here. Regular
        # plugin settings are persisted in config_service below.
        universal = {k: v for k, v in config.items() if k in UNIVERSAL_TYPE_CONFIG_KEYS}
        if universal:
            changes["common_config_schema"] = {
                **(db_type.common_config_schema or {}),
                **universal,
            }
        await type_save.write(db_type, universal, **changes)

    # Save common config to config service for backward compatibility
    if type_config:
        accepted = settings_for(None, type_settings_slot(plugin_id), stored_type_config)
        carried = carried_settings(plugin_id, sent, accepted, type_config)
        await type_save.write_type_settings(plugin_id, stored_type_config, type_config, carried)

    if not instance_update and enabled is None:
        return type_info, previous_enabled, None
    saved = await save_update(plugin_id, instance_update, enabled, db_type, type_save=type_save)
    return type_info, previous_enabled, saved


# Coerce a raw JSON `enabled` to `bool | None` with the same lax semantics as the
# typed PluginTypeConfigUpdateRequest.enabled, so both enable endpoints behave
# identically. This closes a guard bypass: an untyped {"enabled": "true"} must not
# skip the sealed-mode check by staying a truthy string.
_ENABLED_ADAPTER = TypeAdapter(bool | None)


@router.put("/plugins/{plugin_id}", response_model=PluginTypeConfigUpdateResponse)
async def update_plugin(plugin_id: str, config: dict[str, Any]):
    try:
        enabled = _ENABLED_ADAPTER.validate_python(config.get("enabled"))
    except ValidationError:
        raise HTTPException(status_code=422, detail="'enabled' must be a boolean")
    config_without_enabled = {k: v for k, v in config.items() if k != "enabled"}
    return await _update_plugin_type(plugin_id, config_without_enabled, enabled)


@router.put("/plugins/{plugin_id}/config", response_model=PluginTypeConfigUpdateResponse)
async def update_plugin_config(plugin_id: str, request: PluginTypeConfigUpdateRequest):
    return await _update_plugin_type(plugin_id, request.config, request.enabled)


@router.post("/plugins/{plugin_id}/fetch")
async def fetch_plugin(plugin_id: str):
    """
    Manually trigger a fetch/check operation on a plugin type's instances.

    Calls `fetch()` on each enabled instance of the type (e.g. an imap
    plugin's "check now" action).

    Args:
        plugin_id: Plugin type ID (e.g., 'imap')

    Returns:
        Fetch result with success status, message, and details
    """
    if plugin_loader.get_plugin_class(plugin_id) is None:
        raise HTTPException(status_code=404, detail="Plugin type not found")

    results: list[dict[str, Any]] = []
    db_instances = await PluginDB.objects.filter(type_id=plugin_id).all()
    for db_instance in db_instances:
        instance = plugin_manager.get_plugin(db_instance.id)
        if instance is None or not instance.enabled:
            continue
        try:
            result = await instance.fetch()
        except Exception as e:
            logger.opt(exception=e).error("Error fetching from instance {}", db_instance.id)
            results.append(
                {
                    "success": False,
                    "code": "plugin_fetch_failed",
                    "message": "Could not fetch from this plugin. Check the server logs.",
                }
            )
            continue
        if result is not None:
            results.append(result)

    if not results:
        return {
            "success": False,
            "message": "This plugin type does not support manual fetch",
        }
    if len(results) == 1:
        return results[0]
    return {"success": True, "results": results}


@router.get("/plugins/{plugin_id}/scan")
async def scan_plugin_options(
    plugin_id: str, field: str = Query(..., description="Config field key to scan options for")
):
    """
    Scan/discover available options for a plugin config field.

    Args:
        plugin_id: Plugin type ID (e.g., 'chromecast')
        field: Config field key to scan (e.g., 'device_name')

    Returns:
        Dict with 'options' list of {value, label} dicts
    """
    plugin_class = plugin_loader.get_plugin_class(plugin_id)
    if plugin_class is None:
        raise HTTPException(status_code=404, detail="Plugin type not found")

    try:
        class_result = await plugin_class.scan_options(field)
        if class_result is not None:
            return class_result
    except Exception as e:
        logger.debug(f"scan_options failed for {plugin_id}: {e}")

    return {"options": [], "error": "Plugin does not support option scanning for this field"}


# Scan with form config (homey switch tiles Task 2.5): answers are bounded so a
# plugin cannot push large or odd payloads to the settings page.
MAX_SCAN_OPTIONS = 1000
MAX_SCAN_TEXT = 200


class ScanWithConfigRequest(BaseModel):
    """Body of ``POST /api/plugins/{plugin_id}/scan``: the field and the form's config.

    Every field is checked in the route, not by the model: FastAPI's default
    422 echoes the input, and this body can hold a key. The route's errors name
    keys only, never values.
    """

    field: Annotated[Any, WithJsonSchema({"type": "string", "maxLength": 64})] = Field(
        default=None, description="Config field key to scan options for"
    )
    config: Annotated[Any, WithJsonSchema({"type": "object", "additionalProperties": True})] = (
        Field(default=None, description="The settings form's config")
    )
    instance_id: Annotated[Any, WithJsonSchema({"type": "string", "maxLength": 128})] = Field(
        default=None, description="Instance being edited, if any"
    )

    model_config = ConfigDict(extra="allow")


def _invalid_scan_body(message: str) -> HTTPException:
    return HTTPException(status_code=422, detail={"code": "invalid_scan_body", "message": message})


def _checked_scan_body(request: ScanWithConfigRequest) -> tuple[str, dict[str, Any], str | None]:
    unknown = describe_unknown("body key", request.model_extra or {})
    if unknown:
        raise _invalid_scan_body(f"The request body has {unknown}.")
    field = request.field
    if not isinstance(field, str) or not 1 <= len(field) <= 64:
        raise _invalid_scan_body("field must be a setting name.")
    config = {} if request.config is None else request.config
    if not isinstance(config, dict):
        raise _invalid_scan_body("config must be an object.")
    instance_id = request.instance_id
    if instance_id is not None and (not isinstance(instance_id, str) or len(instance_id) > 128):
        raise _invalid_scan_body("instance_id must be an instance id.")
    return field, config, instance_id or None


def _scan_text(value: Any, *, cut: bool = True) -> str | None:
    if value is None or isinstance(value, dict | list | tuple | set):
        return None
    text = str(value)
    if not cut:
        return text or None
    return text[:MAX_SCAN_TEXT] if text else None


def _scan_response(result: dict[str, Any]) -> dict[str, Any]:
    """Keep only ``{options: [{value, label}], error?}``, all strings."""
    options: list[dict[str, str]] = []
    raw = result.get("options")
    for entry in raw if isinstance(raw, list) else []:
        if len(options) >= MAX_SCAN_OPTIONS:
            break
        if not isinstance(entry, dict):
            continue
        value = _scan_text(entry.get("value"), cut=False)
        # An id is stored comma-joined: cutting or splitting it would save a
        # different id, so such an option is dropped, not changed.
        if value is None or len(value) > MAX_SCAN_TEXT or "," in value:
            continue
        options.append({"value": value, "label": _scan_text(entry.get("label")) or value})
    response: dict[str, Any] = {"options": options}
    error = result.get("error")
    if isinstance(error, str) and error:
        response["error"] = error[:MAX_SCAN_TEXT]
    return response


@router.post("/plugins/{plugin_id}/scan")
async def scan_plugin_options_with_config(
    plugin_id: str, request: ScanWithConfigRequest
) -> dict[str, Any]:
    """List options for a config field using the settings form's config.

    Admin-only (an unsafe method outside ``PUBLIC_WRITES``). The config may
    hold a key: it is used for this one call and never stored, logged or
    echoed. Secrets left blank are filled from the stored instance of this
    type (``instance_id``) or the type config, and never reused when the
    address changed (400). The answer carries only option strings.
    """
    plugin_class = plugin_loader.get_plugin_class(plugin_id)
    if plugin_class is None:
        raise HTTPException(status_code=404, detail="Plugin type not found")

    field, form_config, instance_id = _checked_scan_body(request)
    try:
        config = await _keep_stored_type_secrets(
            plugin_id, normalize_plugin_config(form_config), instance_id, require_endpoint=True
        )
    except HTTPException:
        raise
    except Exception as e:
        # Never let this reach the global handler: its traceback prints local
        # values, and the form config is one of them.
        logger.error("Scan with config for {} failed: {}", plugin_id, type(e).__name__)
        raise HTTPException(
            status_code=500,
            detail={"code": "scan_failed", "message": "Couldn't list the options."},
        ) from None
    config.pop("_instance_id", None)

    try:
        result = await plugin_class.scan_options_with_config(field, config)
    except Exception as e:
        # Type name only: exception text and tracebacks can carry the config.
        logger.warning("Scan with config for {} failed: {}", plugin_id, type(e).__name__)
        return {
            "options": [],
            "error": "Couldn't list the options. Check the settings and try again.",
        }

    try:
        if not isinstance(result, dict):
            return {"options": [], "error": "This plugin can't list options for this setting."}
        response = _scan_response(result)
    except Exception as e:
        # Plugin output can fail to render; the global handler's traceback would
        # print this frame's locals, which hold the filled secret.
        logger.warning("Scan with config for {} failed: {}", plugin_id, type(e).__name__)
        return {
            "options": [],
            "error": "Couldn't list the options. Check the settings and try again.",
        }
    logger.debug("Scan with config for {} field {}", plugin_id, field)
    return response


@router.get("/plugins/{plugin_id}/data")
async def get_plugin_data(
    plugin_id: str,
    start_date: str | None = Query(None, description="Start date (YYYY-MM-DD)"),
    end_date: str | None = Query(None, description="End date (YYYY-MM-DD)"),
):
    """
    Get data from a service plugin instance.

    This is a generic endpoint that works for all service plugins that implement
    the fetch() method (e.g., weather plugins).

    Args:
        plugin_id: Plugin instance ID
        start_date: Optional start date (plugin-specific)
        end_date: Optional end date (plugin-specific)

    Returns:
        Plugin data (format depends on plugin type)
    """
    from app.models.db_models import PluginDB
    from app.plugins.protocols import ServicePlugin

    # Get the plugin instance
    db_plugin = await PluginDB.objects.get_or_none(id=plugin_id)

    if not db_plugin:
        raise HTTPException(status_code=404, detail="Plugin instance not found")

    # Get plugin instance from manager
    plugin_instance = plugin_manager.get_plugin(plugin_id)
    if not plugin_instance or not isinstance(plugin_instance, ServicePlugin):
        raise HTTPException(
            status_code=404, detail="Service plugin instance not found or not a service plugin"
        )

    # A disabled or deliberately stopped instance stays that way: a dashboard
    # poll must not undo a manual stop by restarting it.
    if not db_plugin.enabled or not plugin_instance.enabled:
        raise HTTPException(status_code=409, detail="Plugin instance is disabled")
    if not plugin_instance.is_running():
        if plugin_instance.stopped_by_request:
            raise HTTPException(status_code=409, detail="Plugin instance is stopped")
        # Enabled but never came up (e.g. initialize() failed at boot because
        # the network wasn't up yet): retry, so it recovers on its own. Serialize
        # the retry per instance — concurrent dashboard polls must not run
        # initialize() in parallel — and re-check inside the lock because the
        # poll we waited behind may already have brought the instance up.
        started = True
        async with plugin_manager.get_lifecycle_lock(plugin_id):
            if (
                plugin_manager.get_plugin(plugin_id) is plugin_instance
                and not plugin_instance.is_running()
            ):
                if plugin_instance.stopped_by_request:
                    raise HTTPException(status_code=409, detail="Plugin instance is stopped")
                try:
                    started = await plugin_manager.bring_up(plugin_instance)
                except Exception as e:
                    raise internal_error(
                        "plugin_start_failed",
                        "The plugin instance could not start. Check the server logs for details.",
                        status_code=503,
                        error=e,
                    ) from e
        if plugin_manager.get_plugin(plugin_id) is not plugin_instance:
            # A reinstall replaced the instance while this request waited.
            return await get_plugin_data(plugin_id, start_date, end_date)
        if not started:
            raise HTTPException(status_code=409, detail="Plugin instance is stopped")

    try:
        data = await plugin_instance.fetch(start_date=start_date, end_date=end_date)
        if data is not None:
            return data
    except Exception as e:
        if plugin_manager.get_plugin(plugin_id) is not plugin_instance:
            # A reinstall closed the old instance under this request: ask the new one.
            return await get_plugin_data(plugin_id, start_date, end_date)
        raise internal_error(
            "plugin_data_fetch_failed",
            "Could not fetch data from the plugin. Check the server logs for details.",
            error=e,
        ) from e

    # If plugin returned None, it doesn't support data fetching
    raise HTTPException(
        status_code=501,
        detail="This plugin does not support data fetching via this endpoint",
    )


@router.post("/plugins/{plugin_id}/geocode")
async def geocode_location(plugin_id: str, request: dict[str, Any] = Body(...)):
    """
    Geocode a location name to coordinates using OpenStreetMap Nominatim API.

    This endpoint is used by plugins (e.g., Yr.no weather) to convert location
    names to latitude/longitude coordinates.

    Args:
        plugin_id: Plugin instance ID
        request: Request body with "location" field

    Returns:
        Dictionary with latitude, longitude, and display_name
    """
    location = request.get("location", "").strip()
    if not location:
        raise HTTPException(status_code=400, detail="Location is required")

    # Geocoding is available to any plugin whose metadata declares a `geocode`
    # ui_action — no plugin ids are special-cased. Unsaved instances may pass
    # a type_id directly (geocode-before-save).
    db_plugin = await PluginDB.objects.get_or_none(id=plugin_id)
    type_id = db_plugin.type_id if db_plugin else plugin_id
    plugin_class = plugin_loader.get_plugin_class(type_id)
    if plugin_class is not None and plugin_class.metadata is not None:
        declares_geocode = any(
            action.get("type") == "geocode" for action in plugin_class.metadata.ui_actions
        )
        if not declares_geocode:
            raise HTTPException(
                status_code=400,
                detail="This plugin does not support location lookup",
            )

    try:
        # Use OpenStreetMap Nominatim API (free, no API key required)
        # Per usage policy: https://operations.osmfoundation.org/policies/nominatim/
        # We must include a User-Agent header
        headers = {
            "User-Agent": "Calvin-Dashboard/1.0 (https://github.com/osterbergsimon/calvin)",
        }

        params = {
            "q": location,
            "format": "json",
            "limit": 5,  # Get more results to find the best match
            "addressdetails": 1,
        }

        async with httpx.AsyncClient(timeout=10.0) as client:
            response = await client.get(
                "https://nominatim.openstreetmap.org/search",
                params=params,
                headers=headers,
            )
            response.raise_for_status()
            results = response.json()

            if not results:
                return {
                    "success": False,
                    "message": (
                        f"Location '{location}' not found. Please try a more specific location."
                    ),
                }

            # Try to find the best match
            # Prefer results that match the input location name more closely
            best_result = None
            best_score = -1
            location_lower = location.lower()
            # Extract the main location name (before comma if present)
            main_location = location_lower.split(",")[0].strip()

            for result in results:
                display_name = result.get("display_name", "").lower()
                place_type = result.get("type", "")
                importance = result.get("importance", 0)
                score = 0

                # Score based on how well it matches
                # 1. If the main location name appears at the start of display_name, high score
                if display_name.startswith(main_location):
                    score += 100
                # 2. If main location name appears early in display_name
                elif main_location in display_name[: len(main_location) + 30]:
                    score += 50
                # 3. If main location name appears anywhere
                elif main_location in display_name:
                    score += 25

                # Prefer actual places over administrative boundaries
                if place_type in ("city", "town", "village", "municipality", "island"):
                    score += 30
                elif place_type in ("administrative", "boundary"):
                    score -= 20  # Penalize administrative boundaries

                # Boost by importance
                score += importance * 10

                # Prefer results where the input location name is the primary name
                # (check if it's in the name field, not just display_name)
                name = result.get("name", "").lower()
                if main_location in name:
                    score += 40

                if score > best_score:
                    best_score = score
                    best_result = result

            # Fallback to first result if no better match found
            if best_result is None:
                best_result = results[0]

            result = best_result
            lat = float(result["lat"])
            lon = float(result["lon"])

            # Round to 4 decimals as per Yr.no API requirements
            lat = round(lat, 4)
            lon = round(lon, 4)

            # Get display name
            display_name = result.get("display_name", location)

            return {
                "success": True,
                "latitude": lat,
                "longitude": lon,
                "display_name": display_name,
                "message": f"Found coordinates for '{display_name}'",
            }

    except httpx.HTTPStatusError as e:
        logger.warning("Geocoding service returned HTTP {}", e.response.status_code)
        return {
            "success": False,
            "code": "geocode_service_error",
            "message": (
                f"The geocoding service answered with HTTP {e.response.status_code}. "
                "Try again later."
            ),
        }
    except httpx.HTTPError as e:
        logger.opt(exception=e).warning("Geocoding request failed for {}", location)
        return {
            "success": False,
            "code": "geocode_network_error",
            "message": "Could not reach the geocoding service. Check the server logs.",
        }
    except Exception as e:
        logger.opt(exception=e).error("Geocoding failed for {}", location)
        return {
            "success": False,
            "code": "geocode_failed",
            "message": "Could not look up that location. Check the server logs.",
        }


@router.post("/plugins/{plugin_id}/test")
async def test_plugin(
    plugin_id: str,
    test_config: dict[str, Any] | None = Body(default=None),
    instance_id: str | None = None,
):
    """
    Test plugin connection/configuration.

    Dispatches to the plugin class's test_connection() classmethod.

    Args:
        plugin_id: Plugin type ID (e.g., 'imap', 'mealie')
        test_config: Optional config to use for testing (if not provided, uses saved config)
        instance_id: Optional instance being edited; secrets left blank in
            test_config are taken from its stored config

    Returns:
        Test result with success status and message
    """
    plugin_class = plugin_loader.get_plugin_class(plugin_id)
    if plugin_class is None:
        raise HTTPException(status_code=404, detail="Plugin type not found")

    # Use provided test_config if available, otherwise get saved config
    if test_config:
        config = await _keep_stored_type_secrets(
            plugin_id, normalize_plugin_config(test_config), instance_id
        )
    else:
        # Get plugin config
        config_key = f"plugin_{plugin_id}_config"
        config_json = await config_service.get_value(config_key)

        if config_json:
            try:
                config = json.loads(config_json)
            except json.JSONDecodeError:
                config = {}
        else:
            config = {}

    try:
        class_result = await plugin_class.test_connection(config)
        if class_result is not None:
            return class_result
    except Exception as e:
        logger.debug(f"test_connection failed for {plugin_id}: {e}")

    return {
        "success": False,
        "message": "This plugin type does not support connection testing",
    }


@router.post("/plugins/{plugin_id}/backend/run-task")
async def run_backend_plugin_task(plugin_id: str):
    """
    Manually trigger scheduled task for a backend plugin.

    Args:
        plugin_id: Plugin instance ID

    Returns:
        Task execution result with success status and message
    """
    from app.plugins.protocols import BackendPlugin

    plugin = plugin_manager.get_plugin(plugin_id)

    if not plugin:
        raise HTTPException(status_code=404, detail=f"Plugin instance '{plugin_id}' not found")

    if not isinstance(plugin, BackendPlugin):
        raise HTTPException(
            status_code=400,
            detail=f"Plugin '{plugin_id}' is not a backend plugin",
        )

    if not plugin.enabled:
        return {
            "success": False,
            "message": f"Plugin '{plugin_id}' is disabled. Enable it first to run tasks.",
        }

    try:
        # Check if plugin supports scheduled tasks
        schedule_config = await plugin.get_schedule_config()
        if not schedule_config:
            return {
                "success": False,
                "message": f"Plugin '{plugin_id}' does not support scheduled tasks",
            }

        # Run the task
        result = await plugin.run_scheduled_task()

        if not isinstance(result, dict):
            result = {"success": True, "message": "Task executed successfully", "data": result}

        return result
    except NotImplementedError:
        return {
            "success": False,
            "message": f"Plugin '{plugin_id}' does not support scheduled tasks",
        }
    except Exception as e:
        logger.opt(exception=e).error("Error running task for backend plugin {}", plugin_id)
        return {
            "success": False,
            "code": "plugin_task_failed",
            "message": "Could not run the plugin task. Check the server logs for details.",
        }


@router.get("/plugins/{plugin_id}/backend/status")
async def get_backend_plugin_status(plugin_id: str):
    """
    Get status information for a backend plugin.

    Args:
        plugin_id: Plugin instance ID

    Returns:
        Plugin status information
    """
    from app.plugins.protocols import BackendPlugin
    from app.services.backend_scheduler import backend_plugin_scheduler

    plugin = plugin_manager.get_plugin(plugin_id)

    if not plugin:
        raise HTTPException(status_code=404, detail=f"Plugin instance '{plugin_id}' not found")

    if not isinstance(plugin, BackendPlugin):
        raise HTTPException(
            status_code=400,
            detail=f"Plugin '{plugin_id}' is not a backend plugin",
        )

    plugin_status: dict[str, Any] = {
        "plugin_id": plugin_id,
        "name": plugin.name,
        "enabled": plugin.enabled,
        "running": plugin.is_running(),
    }

    # Get scheduled task information
    schedule_config = await plugin.get_schedule_config()
    if schedule_config:
        plugin_status["scheduled_task"] = {
            "enabled": schedule_config.get("enabled", False),
            "interval": schedule_config.get("interval"),
            "cron": schedule_config.get("cron"),
            "max_concurrent": schedule_config.get("max_concurrent", 1),
        }

        # Check if task is registered in scheduler
        registered_tasks = backend_plugin_scheduler.get_registered_tasks()
        if plugin_id in registered_tasks:
            plugin_status["scheduled_task"]["registered"] = True
            plugin_status["scheduled_task"]["job_id"] = registered_tasks[plugin_id]
        else:
            plugin_status["scheduled_task"]["registered"] = False
    else:
        plugin_status["scheduled_task"] = None

    # Get provided services
    try:
        provided_services = await plugin.get_provided_services()
        plugin_status["provided_services"] = provided_services
    except Exception:
        plugin_status["provided_services"] = []

    return plugin_status
