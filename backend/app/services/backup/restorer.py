"""Validate, preview and apply a backup."""

import asyncio
import io
import json
import os
import re
import shutil
import tempfile
import zipfile
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path, PurePosixPath
from typing import Any

from loguru import logger

from app.models.db_models import ConfigDB, KioskDB, PluginDB, PluginTypeDB
from app.plugins.instance_store import save_columns, saving, switch_row_off
from app.plugins.manager import plugin_manager
from app.services.config_service import config_service, is_plugin_type_config_key
from app.services.legacy_mode_themes import RETIRED_THEME_IDS, migrate_legacy_mode_themes
from app.utils.db_retry import retry_on_db_locked
from app.utils.errors import raise_site

from .exporter import (
    DOCUMENT_NAME,
    LOCAL_CONFIG_PREFIX,
    PLUGIN_PACKAGES,
    SIGNING_KEY_NAME,
    THEME_PACKAGES,
    UPDATE_KEY_NAME,
    UPDATE_KEY_PREVIOUS_NAME,
    signing_key_files,
)
from .format import BackupDocument, BackupError, PluginInstanceRow, load_document
from .secrets import fill_secrets

MODES = ("replace", "merge")
MAX_UNCOMPRESSED_BYTES = 512 * 1024 * 1024

# One restore at a time; the scheduled backup job takes it too.
restore_lock = asyncio.Lock()


class BackupBusyError(RuntimeError):
    """Another restore (or backup job) is running."""


@dataclass
class LoadedBackup:
    """A validated backup, with its package files extracted to a temp dir."""

    document: BackupDocument
    workdir: Path | None = None
    signing_key: str | None = None
    # Backup entry name -> hex key, for the Ed25519 update key (and a previous one).
    update_keys: dict[str, str] = field(default_factory=dict)

    @property
    def has_signing_keys(self) -> bool:
        return self.signing_key is not None or bool(self.update_keys)

    def plugin_package(self, package_id: str) -> Path | None:
        path = self.workdir / PLUGIN_PACKAGES / package_id if self.workdir else None
        return path if path and (path / "plugin.json").is_file() else None

    def theme_package(self, theme_id: str) -> Path | None:
        path = self.workdir / THEME_PACKAGES / theme_id if self.workdir else None
        return path if path and (path / "theme.json").is_file() else None

    def cleanup(self) -> None:
        if self.workdir:
            shutil.rmtree(self.workdir, ignore_errors=True)
            self.workdir = None

    def __enter__(self) -> "LoadedBackup":
        return self

    def __exit__(self, *exc: object) -> None:
        self.cleanup()


def _safe_member(name: str) -> bool:
    path = PurePosixPath(name)
    return not path.is_absolute() and ".." not in path.parts and "\\" not in name


def read_backup(data: bytes) -> LoadedBackup:
    """Parse a backup zip or a bare backup.json. Raises BackupError."""
    buffer = io.BytesIO(data)
    if not zipfile.is_zipfile(buffer):
        try:
            raw = json.loads(data.decode("utf-8"))
        except (UnicodeDecodeError, ValueError) as exc:
            raise BackupError("Not a Calvin backup: expected a .zip or .json backup file.") from exc
        return LoadedBackup(document=load_document(raw))

    try:
        with zipfile.ZipFile(buffer) as zf:
            members = zf.infolist()
            if any(not _safe_member(m.filename) for m in members):
                raise BackupError("Backup file is unsafe: it contains paths outside the backup.")
            if sum(m.file_size for m in members) > MAX_UNCOMPRESSED_BYTES:
                raise BackupError("Backup file is too large to restore.")
            names = {m.filename for m in members}
            if DOCUMENT_NAME not in names:
                raise BackupError("Not a Calvin backup: backup.json is missing from the zip.")
            try:
                raw = json.loads(zf.read(DOCUMENT_NAME))
            except ValueError as exc:
                raise BackupError("Backup file is damaged: backup.json is not valid JSON.") from exc
            loaded = LoadedBackup(document=load_document(raw))
            for entry in (SIGNING_KEY_NAME, UPDATE_KEY_NAME, UPDATE_KEY_PREVIOUS_NAME):
                if entry not in names:
                    continue
                try:
                    key = zf.read(entry).decode().strip()
                    if len(bytes.fromhex(key)) != 32:
                        raise ValueError
                except ValueError as exc:  # includes UnicodeDecodeError
                    raise BackupError("Backup file is damaged: invalid kiosk signing key.") from exc
                if entry == SIGNING_KEY_NAME:
                    loaded.signing_key = key
                else:
                    loaded.update_keys[entry] = key
            packages = [m for m in members if m.filename.startswith("packages/")]
            if packages:
                loaded.workdir = Path(tempfile.mkdtemp(prefix="calvin-restore-"))
                try:
                    for member in packages:
                        zf.extract(member, loaded.workdir)
                except (zipfile.BadZipFile, OSError) as exc:
                    loaded.cleanup()
                    raise BackupError(
                        f"Backup file is damaged: {member.filename} cannot be extracted."
                    ) from exc
    except zipfile.BadZipFile as exc:
        raise BackupError("Backup file is damaged: not a readable zip.") from exc

    for ref in loaded.document.packages.plugins:
        if not loaded.plugin_package(ref.id):
            loaded.cleanup()
            raise BackupError(f"Backup file is damaged: plugin package {ref.id} is incomplete.")
    return loaded


def _installed_versions() -> tuple[dict[str, str | None], dict[str, str | None]]:
    from app.services.plugin_installer import plugin_installer
    from app.services.theme_installer import theme_installer

    plugins = {m["id"]: m.get("version") for m in plugin_installer.get_installed_plugins()}
    themes = {m["id"]: m.get("version") for m in theme_installer.get_installed_themes()}
    return plugins, themes


async def plan_restore(loaded: LoadedBackup, mode: str = "replace") -> dict[str, Any]:
    """Describe what a restore would do. Writes nothing."""
    from app.plugins.loader import plugin_loader

    if mode not in MODES:
        raise BackupError(f"Unknown restore mode {mode!r}; use replace or merge.")
    doc = loaded.document
    data = doc.data
    warnings: list[str] = []

    installed_plugins, installed_themes = _installed_versions()
    install, version_mismatch = [], []
    for ref in doc.packages.plugins:
        if ref.id not in installed_plugins:
            install.append(ref.id)
        elif installed_plugins[ref.id] != ref.version:
            version_mismatch.append(
                {"id": ref.id, "backup": ref.version, "installed": installed_plugins[ref.id]}
            )
    themes_install = [t.id for t in doc.packages.themes if t.id not in installed_themes]
    for item in version_mismatch:
        warnings.append(
            f"Plugin {item['id']} is installed at version {item['installed']}; the backup has "
            f"{item['backup']}. The installed version is kept."
        )

    existing = {row.id: row for row in await PluginDB.objects.all()}
    backup_ids = {i.id for i in data.plugin_instances}
    create, update, skip = [], [], []
    for inst in data.plugin_instances:
        loadable = (
            plugin_loader.get_plugin_class(inst.type_id) is not None or inst.type_id in install
        )
        if not loadable:
            skip.append(
                {
                    "id": inst.id,
                    "type_id": inst.type_id,
                    "reason": f"plugin {inst.type_id} is not installed and not in the backup",
                }
            )
        elif inst.id in existing:
            update.append(inst.id)
        else:
            create.append(inst.id)
    for skipped in skip:
        warnings.append(f"Instance {skipped['id']} will be kept switched off: {skipped['reason']}.")
    remove = sorted(set(existing) - backup_ids) if mode == "replace" else []

    current_config = {
        row.key: row.value
        for row in await ConfigDB.objects.all()
        if not row.key.startswith(LOCAL_CONFIG_PREFIX)
    }
    backup_config = {c.key: c.value for c in data.config}
    config_summary = {
        "added": sum(1 for k in backup_config if k not in current_config),
        "changed": sum(
            1 for k, v in backup_config.items() if k in current_config and current_config[k] != v
        ),
        "removed": (
            sum(1 for k in current_config if k not in backup_config) if mode == "replace" else 0
        ),
    }

    if doc.stripped_secrets:
        warnings.append(
            "This backup was made without passwords and API keys; instances that need them "
            "are restored disabled until you fill them in."
        )

    return {
        "mode": mode,
        "format_version": doc.format_version,
        "created_at": doc.created_at,
        "calvin_version": doc.calvin_version,
        "schema_revision": doc.schema_revision,
        "source": doc.source,
        "counts": {
            "config": len(data.config),
            "keyboard_mappings": len(data.keyboard_mappings),
            "plugin_types": len(data.plugin_types),
            "plugin_instances": len(data.plugin_instances),
            "kiosks": len(data.kiosks),
        },
        "packages": {
            "install": install,
            "themes_install": themes_install,
            "version_mismatch": version_mismatch,
        },
        "instances": {"create": create, "update": update, "remove": remove, "skip": skip},
        "config": config_summary,
        "kiosks": [k.id for k in data.kiosks],
        "stripped_secrets": [s.model_dump() for s in doc.stripped_secrets],
        "signing_key": loaded.has_signing_keys,
        "warnings": warnings,
    }


# --------------------------------------------------------------------------
# Apply
# --------------------------------------------------------------------------


@dataclass
class _Outcome:
    installed: list[str] = field(default_factory=list)
    created: list[str] = field(default_factory=list)
    updated: list[str] = field(default_factory=list)
    removed: list[str] = field(default_factory=list)
    skipped: list[str] = field(default_factory=list)
    needs_credentials: list[str] = field(default_factory=list)
    paired_screens: list[str] = field(default_factory=list)
    removed_screens: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
    errors: list[str] = field(default_factory=list)


async def _recorded_origin(package: Path) -> dict[str, Any] | None:
    """Where the backup says a plugin came from, with ``kind`` worked out again.

    Runs before the backup's config is restored, so "the catalog" is the one this
    server already uses, never one the backup names (calvin-c25j.1).
    """
    from app.services.plugin_catalog import github_origin
    from app.services.plugin_installer import read_origin

    manifest = json.loads((package / "plugin.json").read_text(encoding="utf-8"))
    origin = read_origin(manifest.get("_installed_from"))
    if origin is None or origin["repo"] is None:
        return origin
    owner, repo = origin["repo"].split("/")[-2:]
    return await github_origin(owner, repo, origin["ref"] or "")


async def _install_packages(loaded: LoadedBackup, plan: dict[str, Any], out: _Outcome) -> None:
    from app.api.routes.plugins.themes import _register_theme_in_db
    from app.plugins.loader import plugin_loader
    from app.plugins.registry.loader import load_plugin_types_for_single
    from app.services.plugin_installer import plugin_installer
    from app.services.theme_installer import theme_installer

    for package_id in plan["packages"]["install"]:
        source = loaded.plugin_package(package_id)
        if source is None:
            out.errors.append(f"Plugin {package_id} is listed but its files are missing.")
            continue
        try:
            origin = await _recorded_origin(source)
            # Sync and may run pip: keep it off the event loop.
            await asyncio.to_thread(
                plugin_installer.install_plugin, source, package_id, installed_from=origin
            )
            # A restored plugin is kept even if it does not load (reported below).
            await asyncio.to_thread(plugin_installer.finish_install, package_id)
        except Exception as exc:
            out.errors.append(f"Plugin {package_id} could not be installed: {exc}")
            continue
        plugin_loader.load_installed_plugins()
        load_error = plugin_loader.get_load_error(package_id)
        if load_error:
            out.errors.append(f"Plugin {package_id} installed but failed to load: {load_error}")
            continue
        for type_id in plugin_loader.installed_plugin_type_ids(package_id) or {package_id}:
            await load_plugin_types_for_single(type_id)
        out.installed.append(package_id)

    for theme_id in plan["packages"]["themes_install"]:
        source = loaded.theme_package(theme_id)
        if source is None:
            out.warnings.append(f"Theme {theme_id} is listed but its files are missing.")
            continue
        try:
            manifest = await asyncio.to_thread(theme_installer.install_theme, source, theme_id)
            await _register_theme_in_db(manifest)
            out.installed.append(theme_id)
        except Exception as exc:
            out.errors.append(f"Theme {theme_id} could not be installed: {exc}")


async def _restore_type_config(
    type_id: str, wanted: Any, stripped: set[str], out: _Outcome
) -> None:
    """Restore a plugin type's saved settings. The caller holds ``saving``.

    A secret left out of the backup keeps the one already here, for the same address.
    """
    existing = await ConfigDB.objects.get_or_none(key=wanted.key)
    if existing is None:
        await ConfigDB.objects.create(
            key=wanted.key, value=wanted.value, value_type=wanted.value_type
        )
        return
    value = wanted.value
    moved: set[str] = set()
    if value and existing.value:
        try:
            filled, _, moved = fill_secrets(
                type_id, json.loads(value), json.loads(existing.value), stripped
            )
            value = json.dumps(filled)
        except (TypeError, ValueError, AttributeError):
            pass
    existing.value = value
    existing.value_type = wanted.value_type
    await existing.update()
    if moved:
        db_type = await PluginTypeDB.objects.get_or_none(type_id=type_id)
        warning = (
            f"The settings of plugin {db_type.name if db_type else type_id} have another address "
            f"in the backup; enter again: {', '.join(sorted(moved))}."
        )
        if warning not in out.warnings:  # this may be a retry
            out.warnings.append(warning)


@retry_on_db_locked(max_retries=5)
async def _list_reserved_themes(doc: BackupDocument) -> None:
    """List the backup's own "light" and "dark" themes, also without their files.

    Otherwise a choice of one would be taken for the retired theme, now or at
    the next start (legacy_mode_themes).
    """
    from app.api.routes.plugins.themes import _register_theme_in_db

    themes = {t.id for t in doc.packages.themes}
    themes |= {t.type_id for t in doc.data.plugin_types if t.plugin_type == "theme"}
    for theme_id in sorted(themes & RETIRED_THEME_IDS):
        if await PluginTypeDB.objects.get_or_none(type_id=theme_id) is None:
            await _register_theme_in_db({"id": theme_id})


@retry_on_db_locked(max_retries=5)
async def _restore_config(doc: BackupDocument, mode: str, out: _Outcome) -> None:
    rows = {c.key: c for c in doc.data.config if not c.key.startswith(LOCAL_CONFIG_PREFIX)}
    stripped: dict[str, set[str]] = {}
    for secret in doc.stripped_secrets:
        if secret.scope == "type_config":
            stripped.setdefault(f"plugin_{secret.id}_config", set()).add(secret.field)
    for existing in await ConfigDB.objects.all():
        wanted = rows.pop(existing.key, None)
        if wanted is None:
            if mode == "replace" and not existing.key.startswith(LOCAL_CONFIG_PREFIX):
                await existing.delete()
            continue
        if is_plugin_type_config_key(existing.key):
            type_id = existing.key[len("plugin_") : -len("_config")]
            async with saving(type_id):
                await _restore_type_config(type_id, wanted, stripped.get(existing.key, set()), out)
            continue
        existing.value = wanted.value
        existing.value_type = wanted.value_type
        await existing.update()
    for row in rows.values():
        await ConfigDB.objects.create(key=row.key, value=row.value, value_type=row.value_type)


@retry_on_db_locked(max_retries=5)
async def _restore_keyboard(doc: BackupDocument, mode: str) -> None:
    from app.services.keyboard_mapping_service import keyboard_mapping_service

    mappings = {m.key_code: m.action for m in doc.data.keyboard_mappings}
    if mode == "replace":
        await keyboard_mapping_service.set_mappings(mappings)
    else:
        for key_code, action in mappings.items():
            await keyboard_mapping_service.set_mapping(key_code, action)


@retry_on_db_locked(max_retries=5)
async def _restore_plugin_types(doc: BackupDocument, out: _Outcome) -> None:
    from app.plugins.registry.enable_policy import turn_type_on
    from app.plugins.registry.loader import load_plugin_types_for_single

    for row in doc.data.plugin_types:
        if await PluginTypeDB.objects.get_or_none(type_id=row.type_id) is None:
            await load_plugin_types_for_single(row.type_id)
        async with saving(row.type_id):
            db_type = await PluginTypeDB.objects.get_or_none(type_id=row.type_id)
            if db_type is None:
                out.warnings.append(
                    f"Plugin type {row.type_id} is not available; its settings were skipped."
                )
                continue
            schema = {**(db_type.common_config_schema or {}), **(row.common_config_schema or {})}
            if not row.enabled:
                await save_columns(db_type, common_config_schema=schema, enabled=False)
                continue
            # Turning on follows the same sealed-mode rule as every other enable path.
            await save_columns(db_type, common_config_schema=schema)
            if not await turn_type_on(row.type_id):
                out.warnings.append(
                    f"Plugin {row.type_id} stays off: it needs sealed mode to be turned off first."
                )


@retry_on_db_locked(max_retries=5)
async def _restore_kiosks(doc: BackupDocument, removed: frozenset[str], out: _Outcome) -> None:
    """Restore the kiosk rows, keeping each existing row's current pairing.

    A row the server does not have takes the backup's pairing, unless its id is
    in ``removed``: a removed or stolen screen then comes back unpaired, so its
    old secret is dead (owner decision 3). An existing row keeps its current
    pairing, paired or not, so a restore never re-pairs a screen the owner
    unpaired after the backup, nor breaks one paired since.
    """
    for row in doc.data.kiosks:
        existing = await KioskDB.objects.get_or_none(id=row.id)
        if existing is not None:
            existing.hostname = row.hostname or existing.hostname
            existing.overrides = row.overrides
            # Column-scoped: a whole-row update could race a pairing made during
            # the restore and put back a stale credential_hash.
            await existing.update(_columns=["hostname", "overrides"])
            continue

        values: dict[str, Any] = {
            "id": row.id,
            "hostname": row.hostname,
            "overrides": row.overrides,
            "last_seen": None,
            # Says only that it was paired once; the hash below is what pairs it.
            "paired_at": _paired_at((row.pairing or {}).get("pairedAt")),
        }
        if row.id in removed:
            out.removed_screens.append(row.id)
        else:
            pairing = row.pairing or {}
            credential_hash = pairing.get("credentialHash")
            if credential_hash is not None:
                if _valid_credential_hash(credential_hash):
                    values["credential_hash"] = credential_hash
                    out.paired_screens.append(row.id)
                else:
                    logger.warning(
                        "Ignoring a malformed pairing hash for restored screen {!r}", row.id
                    )
        await KioskDB.objects.create(**values)


def _valid_credential_hash(value: object) -> bool:
    """A SHA-256 hex, and nothing else, is ever written from a backup."""
    return isinstance(value, str) and re.fullmatch(r"[0-9a-f]{64}", value) is not None


def _paired_at(value: object) -> datetime | None:
    if not isinstance(value, str):
        return None
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None


async def _migrate_room_name(out: _Outcome) -> None:
    """Move a restored global room name onto the screens (calvin-al91).

    A backup taken before CLV-111 still carries the global ``displayName``;
    without this it would sit there until the next restart or new screen.
    Runs after config and kiosks are restored. Best effort: the restore has
    already been applied, so a failure is a warning, and startup retries it.
    """
    from app.services.kiosk_registry import migrate_global_room_name

    try:
        await migrate_global_room_name()
    except Exception as exc:  # noqa: BLE001 - the restore itself succeeded
        logger.warning(f"Could not move the restored room name onto the screens: {exc}")
        out.warnings.append(
            "The backup's room name could not be copied to the screens; "
            "it will be retried at the next restart."
        )


async def _migrate_screen_controls(out: _Outcome) -> None:
    """Copy a restored global show-UI setting onto the screens (calvin-hi6w).

    A backup taken before the controls became per-screen only carries the
    household-wide keys. A screen with an own value keeps it; the others adopt
    the restored global one now instead of waiting for a restart or a new
    registration. Runs after config and kiosks are restored. Best effort: the
    restore has already been applied, so a failure is a warning and startup
    retries it.
    """
    from app.services.kiosk_registry import migrate_global_screen_controls

    try:
        await migrate_global_screen_controls()
    except Exception as exc:  # noqa: BLE001 - the restore itself succeeded
        logger.warning(f"Could not copy the restored screen controls onto the screens: {exc}")
        out.warnings.append(
            "The backup's screen controls could not be copied to the screens; "
            "it will be retried at the next restart."
        )


async def _migrate_photo_frame(out: _Outcome, doc: BackupDocument) -> None:
    """Move a restored global photo frame onto the screens (calvin-3xz9).

    A backup taken before the photo frame became per screen still carries the
    global ``photo_frame_enabled``/``photo_frame_timeout`` and no done marker.
    Clear a marker left by the current install first, so a merge restore of
    that old backup really runs the one-time copy; a post-migration backup
    keeps its marker and is left alone. Runs after config and kiosks are
    restored. Best effort: the restore has already been applied, so a failure
    is a warning, and startup retries it.
    """
    from app.services.config_service import config_service
    from app.services.kiosk_registry import (
        PHOTO_FRAME_MIGRATED_KEY,
        migrate_global_photo_frame,
    )

    try:
        if not any(row.key == PHOTO_FRAME_MIGRATED_KEY for row in doc.data.config):
            await config_service.delete_value(PHOTO_FRAME_MIGRATED_KEY)
        await migrate_global_photo_frame()
    except Exception as exc:  # noqa: BLE001 - the restore itself succeeded
        logger.warning(f"Could not move the restored photo frame onto the screens: {exc}")
        out.warnings.append(
            "The backup's photo frame settings could not be copied to the screens; "
            "it will be retried at the next restart."
        )


async def _migrate_screen_now(out: _Outcome) -> None:
    """Drop a restored layer's stored ``screenNow`` (calvin-25g9).

    Settings used to write a "Screen now" choice into the layer; the screen's
    command column replaced it, so a restored one would be projected and could
    switch a screen invisibly. The whole-database migration is idempotent and
    also runs at startup. Runs after the kiosks are restored. Best effort: the
    restore has already been applied, so a failure is a warning.
    """
    from app.services.kiosk_registry import migrate_strip_screen_now

    try:
        await migrate_strip_screen_now()
    except Exception as exc:  # noqa: BLE001 - the restore itself succeeded
        logger.warning(f"Could not drop a restored Screen now from the screens: {exc}")
        out.warnings.append(
            "The backup's Screen now choices could not be removed from the screens; "
            "it will be retried at the next restart."
        )


async def _migrate_screen_modes(out: _Outcome) -> None:
    """Drop an invalid restored mode and clear a command the mode no longer allows.

    A backup can carry a ``screen_power`` that is not one of the three modes:
    remove it (the mode derives from the schedule switch) and warn, rather than
    failing the restore. The command column is not in a backup, so a command
    that stood before the restore can belong to a mode the restored config no
    longer has; clear it so it cannot revive when the mode later returns
    (calvin-25g9 review). Best effort: the restore has already been applied.
    """
    from app.services.config_service import config_service
    from app.services.kiosk_registry import (
        clear_mode_mismatched_commands,
        migrate_drop_invalid_modes,
    )

    try:
        dropped = await migrate_drop_invalid_modes()
        if dropped:
            out.warnings.append(
                "A stored screen power value was not one of Schedule, Always on or "
                "External; it was ignored and the screen follows its schedule switch."
            )
        household = await config_service.get_config()
        await clear_mode_mismatched_commands(household)
    except Exception as exc:  # noqa: BLE001 - the restore itself succeeded
        logger.warning(f"Could not settle the restored screen power modes: {exc}")
        out.warnings.append(
            "The backup's screen power modes could not be checked; the next restart "
            "retries the cleanup."
        )


@retry_on_db_locked(max_retries=5)
async def _delete_instance_row(instance_id: str) -> None:
    row = await PluginDB.objects.get_or_none(id=instance_id)
    if row:
        await row.delete()


@retry_on_db_locked(max_retries=5)
async def _write_disabled_row(inst: PluginInstanceRow, config: dict[str, Any]) -> None:
    row = await PluginDB.objects.get_or_none(id=inst.id)
    if row is None:
        await PluginDB.objects.create(
            id=inst.id,
            type_id=inst.type_id,
            plugin_type=inst.plugin_type,
            name=inst.name,
            enabled=False,
            config=config,
            display_order=inst.display_order,
        )
        return
    await save_columns(
        row,
        type_id=inst.type_id,
        name=inst.name,
        enabled=False,
        config=config,
        display_order=inst.display_order,
    )


@retry_on_db_locked(max_retries=5)
async def _set_display_order(instance_id: str, display_order: int) -> None:
    row = await PluginDB.objects.get_or_none(id=instance_id)
    if row and row.display_order != display_order:
        await save_columns(row, display_order=display_order)


async def _restore_instances(
    doc: BackupDocument, plan: dict[str, Any], mode: str, out: _Outcome
) -> None:
    for instance_id in plan["instances"]["remove"]:
        await plugin_manager.remove_plugin(instance_id)
        await _delete_instance_row(instance_id)
        out.removed.append(instance_id)

    stripped: dict[str, set[str]] = {}
    for secret in doc.stripped_secrets:
        if secret.scope == "instance":
            stripped.setdefault(secret.id, set()).add(secret.field)

    for inst in doc.data.plugin_instances:
        await _restore_instance(inst, stripped.get(inst.id, set()), out)


async def _restore_instance(inst: PluginInstanceRow, stripped: set[str], out: _Outcome) -> None:
    from app.plugins.loader import plugin_loader
    from app.plugins.utils.instance_manager import (
        SavedUpdate,
        SettingsIncompleteError,
        find_stored_instance,
        finish_update,
        save_update,
    )

    saved: SavedUpdate | None = None
    result: dict[str, Any] = {}
    existing = await PluginDB.objects.get_or_none(id=inst.id)
    if existing and existing.type_id != inst.type_id:
        await _delete_instance_row(inst.id)
        await plugin_manager.remove_plugin(inst.id)
    async with saving(inst.type_id):
        existing = await PluginDB.objects.get_or_none(id=inst.id)

        # A secret the backup holds blank, or not at all, never blanks the one
        # already here (for the same address); one we cannot fill keeps the
        # instance off until it is entered.
        current = existing or await find_stored_instance(
            inst.type_id, {**inst.config, "_instance_id": inst.id}
        )
        config, missing, _ = fill_secrets(
            inst.type_id, inst.config, (current.config if current else None) or {}, stripped
        )
        if missing:
            out.needs_credentials.append(inst.id)

        if plugin_loader.get_plugin_class(inst.type_id) is None:
            # Keep it, off, so installing the plugin later brings it back.
            await _write_disabled_row(inst, config)
            out.skipped.append(inst.id)
            out.warnings.append(
                f"Instance {inst.id} was kept switched off: plugin {inst.type_id} is not available."
            )
            return

        db_type = await PluginTypeDB.objects.get_or_none(type_id=inst.type_id)
        try:
            saved = await save_update(
                inst.type_id,
                {
                    **config,
                    "_instance_id": inst.id,
                    "_instance_name": inst.name,
                    "_instance_enabled": inst.enabled and not missing,
                },
                None,
                db_type,
                replace_config=True,
            )
        except Exception as exc:
            result = _restore_failed(inst.id, exc)
        if saved is None:
            # Nothing could be stored: keep it, disabled, under the same id so the
            # layout still points at it.
            await _write_disabled_row(inst, config)
        else:
            await _set_display_order(saved.instance_id, inst.display_order)

    if saved is None:
        await plugin_manager.remove_plugin(inst.id)
    else:
        complete = True
        try:
            result = await finish_update(saved, undo_refused=False)
        except SettingsIncompleteError:
            complete = False
        except Exception as exc:
            result = _restore_failed(inst.id, exc)
        if result.get("error") or not complete:
            # It did not come up: keep it, disabled.
            await switch_row_off(saved.instance_id)
            await plugin_manager.remove_plugin(saved.instance_id)
            reason = result.get("error") or "its settings did not pass validation"
            result = {"error": reason}
        result = {**result, "instance_id": saved.instance_id}

    restored_id = result.get("instance_id") or inst.id
    (out.updated if existing else out.created).append(restored_id)
    if restored_id != inst.id:
        out.warnings.append(
            f"Instance {inst.id} was restored as {restored_id} (single-instance plugin); "
            "screens that referenced the old id need to be pointed at it."
        )
    if result.get("error") and not missing:
        out.warnings.append(f"Instance {inst.id} was restored disabled: {result['error']}.")


def _restore_failed(instance_id: str, exc: Exception) -> dict[str, Any]:
    from app.plugins.manager import failure_reason

    reason = failure_reason(exc)
    logger.error("Restoring instance {} failed: {} at {}", instance_id, reason, raise_site(exc))
    return {"error": reason}


def _write_key_file(path: Path, key: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".restore")
    fd = os.open(tmp, os.O_CREAT | os.O_TRUNC | os.O_WRONLY, 0o600)
    try:
        os.write(fd, key.encode())
    finally:
        os.close(fd)
    os.replace(tmp, path)


def _write_signing_keys(loaded: LoadedBackup) -> None:
    """Put back every kiosk signing key the backup holds.

    With an update key in the backup, a previous key that the backup does not
    hold is removed, so the restored server signs exactly as the backed-up one.
    """
    files = signing_key_files()
    if loaded.signing_key:
        _write_key_file(files[SIGNING_KEY_NAME], loaded.signing_key)
    if UPDATE_KEY_NAME in loaded.update_keys:
        _write_key_file(files[UPDATE_KEY_NAME], loaded.update_keys[UPDATE_KEY_NAME])
        previous = loaded.update_keys.get(UPDATE_KEY_PREVIOUS_NAME)
        if previous:
            _write_key_file(files[UPDATE_KEY_PREVIOUS_NAME], previous)
        else:
            files[UPDATE_KEY_PREVIOUS_NAME].unlink(missing_ok=True)


async def apply_restore(
    loaded: LoadedBackup,
    mode: str = "replace",
    restore_signing_key: bool = False,
    safety_backup: bool = True,
) -> dict[str, Any]:
    """Restore a validated backup. Raises BackupBusyError if one is already running."""
    if restore_lock.locked():
        raise BackupBusyError("A restore or backup is already running.")
    async with restore_lock:
        plan = await plan_restore(loaded, mode)
        doc = loaded.document
        out = _Outcome()

        # The removed list and the household mode are snapshot before the config
        # is restored, so a replace cannot lose a removal made after the backup,
        # and a backup without the mode never quietly loosens it (design §12/§14).
        from app.services.kiosk_registry import REMOVED_KIOSK_CAP, removed_kiosk_ids

        pre_removed = await removed_kiosk_ids()
        pre_pairing_mode = await config_service.get_value("kioskPairing")

        safety_name = None
        if safety_backup:
            from .store import write_backup_unlocked

            safety_name = (await write_backup_unlocked(kind="pre-restore")).name

        await _install_packages(loaded, plan, out)
        await _list_reserved_themes(doc)
        await _restore_config(doc, mode, out)
        # Straight after the config restore, before anything slow (an instance
        # start, the network): a later failure must not leave the household mode
        # loosened or the removed list lost (calvin-0xns, PR #385 review).
        if "kioskPairing" not in {row.key for row in doc.data.config} and (
            pre_pairing_mode is not None
        ):
            await config_service.set_value("kioskPairing", pre_pairing_mode)
        restored_removed = await removed_kiosk_ids()
        # The current list is authoritative: keep it last so the cap drops
        # backup-only ids first, never one this server still lists (design §12).
        backup_only = [k for k in restored_removed if k not in pre_removed]
        effective_removed = (backup_only + pre_removed)[-REMOVED_KIOSK_CAP:]
        if effective_removed != restored_removed:
            await config_service.set_value("kioskRemoved", effective_removed, value_type="json")

        await _restore_keyboard(doc, mode)
        await _restore_instances(doc, plan, mode, out)
        # After instances: updating a running instance through the instance
        # manager also writes its type's enabled flag.
        await _restore_plugin_types(doc, out)

        await _restore_kiosks(doc, frozenset(effective_removed), out)
        await _migrate_room_name(out)
        await _migrate_screen_controls(out)
        await _migrate_photo_frame(out, doc)
        await _migrate_screen_now(out)
        await _migrate_screen_modes(out)
        out.warnings.extend(await migrate_legacy_mode_themes())

        if loaded.has_signing_keys and restore_signing_key:
            _write_signing_keys(loaded)
        elif loaded.has_signing_keys:
            out.warnings.append("The backup has a kiosk signing key; it was not restored.")

        logger.info(
            f"Restore ({mode}) applied: {len(out.created)} created, {len(out.updated)} updated, "
            f"{len(out.removed)} removed, {len(out.skipped)} skipped, {len(out.errors)} errors"
        )
        return {
            "applied": True,
            "plan": plan,
            "safety_backup": safety_name,
            "installed": out.installed,
            "instances": {
                "created": out.created,
                "updated": out.updated,
                "removed": out.removed,
                "skipped": out.skipped,
            },
            "needs_credentials": out.needs_credentials,
            "counts": {
                "pairedScreens": len(out.paired_screens),
                "removedScreens": len(out.removed_screens),
            },
            "signing_key_restored": bool(loaded.has_signing_keys and restore_signing_key),
            "warnings": plan["warnings"] + out.warnings,
            "errors": out.errors,
        }
