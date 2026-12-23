"""Move choices of the retired Light and Dark themes to Calvin (calvin-r1zq).

Light and dark are modes, not themes. A stored ``light`` becomes Calvin with
the mode unchanged; a stored ``dark`` becomes Calvin with the mode set to dark,
in the layer it stands in: the household's, or one screen's own. Pages used to
do this while loading, which wrote one screen's choice to the whole household.

The move never changes what a screen looks like, and in doubt it changes
nothing and says so. An installed theme may carry one of these ids (a theme
named "Dark" got the id ``dark`` before the ids were reserved); a choice of it
is left alone, also while its files are missing.
"""

import json
import os
from collections.abc import Callable
from typing import Any

from loguru import logger

from app.models.db_models import ConfigDB, KioskDB, PluginTypeDB
from app.services.theme_installer import theme_installer
from app.utils.db_retry import retry_on_db_locked

RETIRED_THEME_IDS = frozenset(("light", "dark"))
# In the order the household config is read: build_global_config takes the first.
_THEME_KEYS = ("selected_theme", "selectedTheme")
_MODE_KEYS = ("theme_mode", "themeMode")
_MODES = ("light", "dark", "auto", "time")


@retry_on_db_locked(max_retries=5)
async def _listed_themes() -> set[str]:
    """Themes the database lists: every install writes a row, an uninstall removes it."""
    rows = await PluginTypeDB.ormar_config.database.fetch_all(
        "SELECT type_id FROM plugin_types WHERE plugin_type = 'theme'"
    )
    return {row[0] for row in rows}


@retry_on_db_locked(max_retries=5)
async def _household() -> dict[str, Any]:
    # Raw reads: config_service.get_value answers None for a locked database,
    # which would read as "nothing to do".
    rows = await ConfigDB.ormar_config.database.fetch_all(
        "SELECT key, value FROM config "
        "WHERE key IN ('selected_theme', 'selectedTheme', 'theme_mode', 'themeMode')"
    )
    return {row[0]: row[1] for row in rows}


@retry_on_db_locked(max_retries=5)
async def _turn_household_dark() -> None:
    await ConfigDB.ormar_config.database.execute(
        "INSERT INTO config (key, value, value_type) VALUES ('theme_mode', 'dark', 'string') "
        "ON CONFLICT(key) DO UPDATE SET value = 'dark', value_type = 'string'"
    )


@retry_on_db_locked(max_retries=5)
async def _clear_household(theme_id: str) -> None:
    # Emptied, not deleted: a leftover other spelling must not take over.
    await ConfigDB.ormar_config.database.execute(
        "UPDATE config SET value = NULL "
        "WHERE key IN ('selected_theme', 'selectedTheme') AND value = :old",
        {"old": theme_id},
    )


def _own_themes(layer: dict[str, Any]) -> list[tuple[str, str | None]]:
    """The layer's own theme choices; the last one shows (merge_overrides).

    A value that is not a theme id at all never counted (sanitize_overrides).
    """
    return [
        (key, value)
        for key, value in layer.items()
        if key in _THEME_KEYS and (value is None or isinstance(value, str))
    ]


def _without(layer: dict[str, Any], theme_ids: frozenset[str]) -> dict[str, Any]:
    # An explicit null is Calvin; without the key the household's theme shows.
    return {**layer, **{key: None for key, value in _own_themes(layer) if value in theme_ids}}


def _moved(
    layer: dict[str, Any], retired: frozenset[str], mode_before: str | None
) -> dict[str, Any]:
    """The layer without its retired choices.

    ``mode_before`` is the household's mode when this run turns it dark: a layer
    with its own theme that follows that mode keeps it as its own.
    """
    own = _own_themes(layer)
    if not own:
        return layer
    moved = _without(layer, retired)
    has_mode = any(layer[key] is None or layer[key] in _MODES for key in _MODE_KEYS if key in layer)
    mode = None
    if own[-1][1] == "dark" and "dark" in retired:
        mode = "dark"
    elif not has_mode:
        mode = mode_before
    if mode:
        for key in [key for key in _MODE_KEYS if key in layer] or ["themeMode"]:
            moved[key] = mode
    return moved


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


async def _change_layers(change: Callable[[dict[str, Any]], dict[str, Any]]) -> int:
    changed = 0
    for kiosk_id, stored in await _stored_layers():
        try:
            layer = json.loads(stored)
        except (TypeError, ValueError):
            continue
        if not isinstance(layer, dict):
            continue
        new = change(layer)
        if new != layer:
            await _replace_layer(kiosk_id, stored, new)
            changed += 1
    return changed


async def clear_theme_choices(theme_id: str) -> None:
    """A deleted theme is no longer chosen anywhere; no mode changes."""
    await _clear_household(theme_id)
    await _change_layers(lambda layer: _without(layer, frozenset((theme_id,))))


async def migrate_legacy_mode_themes() -> list[str]:
    """Move every stored Light and Dark choice, and return what to tell the owner.

    Runs at every startup and after a restore. Running it again changes nothing.
    Never raises: a failure is logged, returned as a warning and retried at the
    next start.
    """
    try:
        listed = await _listed_themes()
        # Raises for a missing or unreadable folder: not knowing is no "no".
        on_disk = set(os.listdir(theme_installer.themes_dir))
        retired = RETIRED_THEME_IDS - listed - on_disk

        household = await _household()
        shown = next((household[key] for key in _THEME_KEYS if key in household), None)
        mode = next((household[key] for key in _MODE_KEYS if key in household), None)
        turns_dark = shown == "dark" and "dark" in retired
        mode_before = (mode if mode in _MODES else "auto") if turns_dark else None

        # The screens first, while the household's old mode is still known. Then
        # the mode before the theme: if this stops halfway, the next run still
        # sees dark.
        screens = await _change_layers(lambda layer: _moved(layer, retired, mode_before))
        if turns_dark:
            await _turn_household_dark()
        for theme_id in retired:
            await _clear_household(theme_id)
    except Exception as exc:  # noqa: BLE001 - never stops startup or a restore
        logger.warning(f"Could not move the retired Light and Dark themes to Calvin: {exc}")
        return [
            "The retired Light and Dark themes could not be replaced everywhere; "
            "it will be retried at the next restart."
        ]
    moved = any(household.get(key) in retired for key in _THEME_KEYS)
    if moved or screens:
        logger.info(
            f"Moved the retired Light and Dark themes to Calvin (household: {moved}, "
            f"screens: {screens})"
        )
    warnings = [
        f"The theme {theme_id!r} is installed but its files are missing. Any choice of it "
        "was kept; Calvin's own colours show until the files are back."
        for theme_id in sorted((RETIRED_THEME_IDS & listed) - on_disk)
    ]
    for warning in warnings:
        logger.warning(warning)
    return warnings
