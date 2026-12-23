"""Move choices of the retired Light and Dark themes to Calvin (calvin-r1zq).

Light and dark are modes, not themes. A stored ``light`` becomes Calvin with
the mode unchanged; a stored ``dark`` becomes Calvin with the mode set to dark,
in the layer it stands in: the household's, or one screen's own. Pages used to
do this while loading, which wrote one screen's choice to the whole household.

An installed theme may carry one of these ids (a theme named "Dark" got the id
``dark`` before the ids were reserved); a choice of it is left alone.
"""

import json
from typing import Any

from loguru import logger

from app.models.db_models import ConfigDB, KioskDB
from app.services.theme_installer import theme_installer
from app.utils.db_retry import retry_on_db_locked

_RETIRED = ("light", "dark")
# In the order the household config is read: build_global_config takes the first.
_THEME_KEYS = ("selected_theme", "selectedTheme")
_MODE_KEYS = ("themeMode", "theme_mode")


def _retired_ids() -> set[str]:
    """The ids that still mean a retired theme: no installed theme has them."""
    return {
        theme_id
        for theme_id in _RETIRED
        if not (theme_installer.get_theme_path(theme_id) / "theme.json").is_file()
    }


@retry_on_db_locked(max_retries=5)
async def _migrate_household(retired: set[str]) -> bool:
    # Raw reads: config_service.get_value answers None for a locked database,
    # which would read as "nothing to do".
    database = ConfigDB.ormar_config.database
    rows = await database.fetch_all(
        "SELECT key, value FROM config WHERE key IN ('selected_theme', 'selectedTheme')"
    )
    stored = {row[0]: row[1] for row in rows}
    old = {key: value for key, value in stored.items() if value in retired}
    if not old:
        return False
    shown = next(stored[key] for key in _THEME_KEYS if key in stored)
    if shown == "dark" and shown in retired:
        # Before the theme: if this stops halfway, the next run still sees dark.
        await database.execute(
            "INSERT INTO config (key, value, value_type) VALUES ('theme_mode', 'dark', 'string') "
            "ON CONFLICT(key) DO UPDATE SET value = 'dark', value_type = 'string'"
        )
    for key, value in old.items():
        # Emptied, not deleted: a leftover other spelling must not take over.
        await database.execute(
            "UPDATE config SET value = NULL WHERE key = :key AND value = :old",
            {"key": key, "old": value},
        )
    return True


def _migrated_layer(layer: Any, retired: set[str]) -> dict[str, Any] | None:
    """The layer without its retired choices, or None when it has none."""
    if not isinstance(layer, dict):
        return None
    # merge_overrides lets the last spelling win; a value that is not a theme
    # id at all is dropped before that (sanitize_overrides).
    choices = [
        (key, value)
        for key, value in layer.items()
        if key in _THEME_KEYS and (value is None or isinstance(value, str))
    ]
    if not any(value in retired for _, value in choices):
        return None
    # An explicit null is Calvin; without the key the household's theme shows.
    migrated = {**layer, **{key: None for key, value in choices if value in retired}}
    shown = choices[-1][1]
    if shown == "dark" and shown in retired:
        for key in [key for key in _MODE_KEYS if key in layer] or ["themeMode"]:
            migrated[key] = "dark"
    return migrated


@retry_on_db_locked(max_retries=5)
async def _stored_layers() -> list[tuple[str, str]]:
    # As text, so one damaged layer does not make every screen unreadable.
    rows = await KioskDB.ormar_config.database.fetch_all(
        "SELECT id, overrides FROM kiosks WHERE overrides IS NOT NULL"
    )
    return [(row[0], row[1]) for row in rows]


@retry_on_db_locked(max_retries=5)
async def _replace_layer(kiosk_id: str, old: str, new: dict[str, Any]) -> None:
    # Only this column, and only while it is what was read: a heartbeat or a
    # newer save is never overwritten.
    await KioskDB.ormar_config.database.execute(
        "UPDATE kiosks SET overrides = :new WHERE id = :id AND overrides = :old",
        {"new": json.dumps(new), "id": kiosk_id, "old": old},
    )


async def _migrate_screens(retired: set[str]) -> int:
    changed = 0
    for kiosk_id, stored in await _stored_layers():
        try:
            layer = json.loads(stored)
        except (TypeError, ValueError):
            continue
        migrated = _migrated_layer(layer, retired)
        if migrated is None:
            continue
        await _replace_layer(kiosk_id, stored, migrated)
        changed += 1
    return changed


async def migrate_legacy_mode_themes() -> list[str]:
    """Move every stored Light and Dark choice, and return what to tell the owner.

    Runs at every startup and after a restore. Running it again changes nothing.
    Never raises: a failure is logged, returned as a warning and retried at the
    next start.
    """
    try:
        retired = _retired_ids()
        household = await _migrate_household(retired)
        screens = await _migrate_screens(retired)
    except Exception as exc:  # noqa: BLE001 - never stops startup or a restore
        logger.warning(f"Could not move the retired Light and Dark themes to Calvin: {exc}")
        return [
            "The retired Light and Dark themes could not be replaced everywhere; "
            "it will be retried at the next restart."
        ]
    if household or screens:
        logger.info(
            f"Moved the retired Light and Dark themes to Calvin (household: {household}, "
            f"screens: {screens})"
        )
    return []
