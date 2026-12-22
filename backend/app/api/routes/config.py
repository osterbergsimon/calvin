"""Configuration endpoints."""

import asyncio
import re
import subprocess
from pathlib import Path

from fastapi import APIRouter, HTTPException, Request
from loguru import logger

from app.config import settings
from app.plugins.compat import get_channel
from app.schemas.config_update import (
    HOLIDAY_KEYS,
    PER_SCREEN_ONLY_KEYS,
    RETIRED_KEYS,
    ConfigUpdate,
)
from app.security.admin_auth import get_admin_store
from app.security.route_policy import CONFIG_DISPLAY_KEYS, admin_error, is_admin
from app.services import holidays_service, screen_power
from app.services.config_service import config_service, is_plugin_type_config_key
from app.services.dashboard_screens import (
    OutdatedChangeError,
    PageLimitError,
    StructureChangeError,
    save_dashboard_change,
    save_dashboard_screens,
    usable_dashboard_screens,
)
from app.services.display_orientation_service import display_orientation_service
from app.services.theme_installer import theme_installer
from app.utils.errors import internal_error
from app.utils.git_refs import validate_git_repo_url
from app.utils.host_control import host_control_enabled
from app.version import get_revision, get_version

router = APIRouter()

# Built frontend location. In a checkout this is <repo>/frontend/dist; in the
# runtime image the backend lives at /app and the dist at /frontend/dist, so
# both resolve to <root>/frontend/dist.
_PROJECT_ROOT = Path(__file__).parents[4]
_FRONTEND_DIST = _PROJECT_ROOT / "frontend" / "dist"


def get_frontend_version() -> str | None:
    """
    Get the frontend version from the built HTML file.

    Returns:
        Frontend version (git commit short hash) or None if not available
    """
    try:
        index_path = _FRONTEND_DIST / "index.html"

        if not index_path.exists():
            # Try alternative path (in case backend is in a different location)
            # This handles cases where the project structure might be different
            alt_path = _PROJECT_ROOT / "dist" / "index.html"
            if alt_path.exists():
                index_path = alt_path
            else:
                return None

        # Read the HTML file
        html_content = index_path.read_text(encoding="utf-8")

        # Extract frontend version from meta tag
        # Try multiple patterns to be more flexible
        patterns = [
            r'<meta\s+name=["\']frontend-version["\']\s+content=["\']([^"\']+)["\']',
            r'<meta\s+content=["\']([^"\']+)["\']\s+name=["\']frontend-version["\']',
        ]

        for pattern in patterns:
            match = re.search(pattern, html_content, re.IGNORECASE)
            if match:
                version = match.group(1).strip()
                if version:
                    return version

        return None
    except Exception as e:
        # File not found or error reading - log in debug mode
        logger.debug(f"Could not read frontend version: {e}")
        return None


# Sourced as shell by update-calvin.sh, so every value written here must be
# validated first (audit S7, calvin-ua2).
CALVIN_UPDATE_FILE = Path("/etc/default/calvin-update")


def _write_update_setting(key: str, value: str | None) -> None:
    """Set KEY=value in the update script's config file, if it exists."""
    if value is None or not CALVIN_UPDATE_FILE.exists():
        return
    try:
        lines = CALVIN_UPDATE_FILE.read_text().splitlines(keepends=True)
        new_line = f"{key}={value}\n"
        new_lines = [new_line if line.startswith(f"{key}=") else line for line in lines]
        if new_line not in new_lines:
            if new_lines and not new_lines[-1].endswith("\n"):
                new_lines[-1] += "\n"
            new_lines.append(new_line)
        CALVIN_UPDATE_FILE.write_text("".join(new_lines))
    except Exception as e:
        # Log error but don't fail the config update
        logger.warning(f"Failed to update {CALVIN_UPDATE_FILE}: {e}")


async def build_global_config() -> dict:
    """Build the fully-defaulted global configuration.

    Shared by GET /api/config and the per-kiosk effective-config endpoint so the
    ~370-line defaulting block is not duplicated.
    """
    # A plugin type's saved settings are not household config: they have their
    # own route, GET /api/plugins/{id}/config.
    config = {
        key: value
        for key, value in (await config_service.get_config()).items()
        if not is_plugin_type_config_key(key)
    }

    # Set defaults if not present
    if "orientation" not in config:
        config["orientation"] = "landscape"
    if "orientationFlipped" not in config and "orientation_flipped" not in config:
        config["orientationFlipped"] = False  # Default to not flipped
    elif "orientation_flipped" in config and "orientationFlipped" not in config:
        config["orientationFlipped"] = config["orientation_flipped"]
    if "applyDisplayRotation" not in config and "apply_display_rotation" not in config:
        config["applyDisplayRotation"] = True  # Apply physical rotation by default
    elif "apply_display_rotation" in config and "applyDisplayRotation" not in config:
        config["applyDisplayRotation"] = config["apply_display_rotation"]
    if "lastSideViewMode" not in config and "last_side_view_mode" not in config:
        config["lastSideViewMode"] = "photos"  # Default to photos
    elif "last_side_view_mode" in config and "lastSideViewMode" not in config:
        config["lastSideViewMode"] = config["last_side_view_mode"]
    if "calendarSplit" not in config and "calendar_split" not in config:
        config["calendarSplit"] = 70.0
    elif "calendar_split" in config and "calendarSplit" not in config:
        config["calendarSplit"] = config["calendar_split"]
    if "dashboardLayout" not in config and "dashboard_layout" not in config:
        calendar_split = config.get("calendarSplit", config.get("calendar_split", 70.0))
        last_side_view_mode = config.get(
            "lastSideViewMode", config.get("last_side_view_mode", "photos")
        )
        secondary_kind = "service" if last_side_view_mode == "web_services" else "photos"
        config["dashboardLayout"] = {
            "version": 1,
            "preset": "calendar_service" if secondary_kind == "service" else "calendar_photos",
            "regions": [
                {"id": "primary", "kind": "calendar", "size": calendar_split},
                {
                    "id": "secondary",
                    "kind": secondary_kind,
                    "serviceId": None,
                    "size": 100 - float(calendar_split),
                },
            ],
        }
    elif "dashboard_layout" in config and "dashboardLayout" not in config:
        config["dashboardLayout"] = config["dashboard_layout"]
    if "dashboardScreens" not in config:
        config["dashboardScreens"] = usable_dashboard_screens(config.get("dashboard_screens"))
    if "photoFrameEnabled" not in config and "photo_frame_enabled" not in config:
        config["photoFrameEnabled"] = False
    elif "photo_frame_enabled" in config and "photoFrameEnabled" not in config:
        config["photoFrameEnabled"] = config["photo_frame_enabled"]
    if "photoFrameTimeout" not in config and "photo_frame_timeout" not in config:
        config["photoFrameTimeout"] = 300
    elif "photo_frame_timeout" in config and "photoFrameTimeout" not in config:
        config["photoFrameTimeout"] = config["photo_frame_timeout"]
    if "showUI" not in config and "show_ui" not in config:
        config["showUI"] = True
    elif "show_ui" in config and "showUI" not in config:
        config["showUI"] = config["show_ui"]
    if "photoRotationInterval" not in config and "photo_rotation_interval" not in config:
        config["photoRotationInterval"] = 30  # 30 seconds default
    elif "photo_rotation_interval" in config and "photoRotationInterval" not in config:
        config["photoRotationInterval"] = config["photo_rotation_interval"]
    if "timeFormat" not in config and "time_format" not in config:
        config["timeFormat"] = "24h"  # '12h' or '24h' (default: '24h')
    elif "time_format" in config and "timeFormat" not in config:
        config["timeFormat"] = config["time_format"]
    if "modeIndicatorTimeout" not in config and "mode_indicator_timeout" not in config:
        config["modeIndicatorTimeout"] = 5  # 5 seconds default
    elif "mode_indicator_timeout" in config and "modeIndicatorTimeout" not in config:
        config["modeIndicatorTimeout"] = config["mode_indicator_timeout"]
    if "keyboardFeedbackEnabled" not in config and "keyboard_feedback_enabled" not in config:
        config["keyboardFeedbackEnabled"] = True  # Enabled by default
    elif "keyboard_feedback_enabled" in config and "keyboardFeedbackEnabled" not in config:
        config["keyboardFeedbackEnabled"] = config["keyboard_feedback_enabled"]
    if "keyboardFeedbackMode" not in config and "keyboard_feedback_mode" not in config:
        config["keyboardFeedbackMode"] = "normal"  # Normal mode by default
    elif "keyboard_feedback_mode" in config and "keyboardFeedbackMode" not in config:
        config["keyboardFeedbackMode"] = config["keyboard_feedback_mode"]
    if "weekStartDay" not in config and "week_start_day" not in config:
        config["weekStartDay"] = 1  # Monday default
    elif "week_start_day" in config and "weekStartDay" not in config:
        config["weekStartDay"] = config["week_start_day"]
    if "showWeekNumbers" not in config and "show_week_numbers" not in config:
        config["showWeekNumbers"] = False  # Hide week numbers by default
    elif "show_week_numbers" in config and "showWeekNumbers" not in config:
        config["showWeekNumbers"] = config["show_week_numbers"]
    if "weekendDays" not in config and "weekend_days" not in config:
        config["weekendDays"] = [0, 6]  # Sunday + Saturday by default
    elif "weekend_days" in config and "weekendDays" not in config:
        config["weekendDays"] = config["weekend_days"]
    for key in RETIRED_KEYS:
        config.pop(key, None)
    # Public holidays: absent means off (no country is ever chosen for them).
    config["holidaysCountry"] = config.get("holidays_country")
    config["holidaysRegion"] = config.get("holidays_region")
    if "maxVisibleEvents" not in config and "max_visible_events" not in config:
        config["maxVisibleEvents"] = 4  # Max 4 events per day cell by default
    elif "max_visible_events" in config and "maxVisibleEvents" not in config:
        config["maxVisibleEvents"] = config["max_visible_events"]
    # Handle themeMode - prioritize saved value from database
    if "theme_mode" in config:
        config["themeMode"] = config["theme_mode"]
    elif "themeMode" in config:
        # Already in camelCase, keep it
        pass
    else:
        config["themeMode"] = "auto"  # Auto theme by default
    # Handle selectedTheme - prioritize saved value from database
    if "selected_theme" in config:
        config["selectedTheme"] = config["selected_theme"]
    elif "selectedTheme" in config:
        # Already in camelCase, keep it
        pass
    else:
        config["selectedTheme"] = None  # No custom theme selected by default
    # Handle darkModeStart - prioritize saved value from database
    if "dark_mode_start" in config:
        config["darkModeStart"] = config["dark_mode_start"]
    elif "darkModeStart" in config:
        # Already in camelCase, keep it
        pass
    else:
        config["darkModeStart"] = 18  # 6 PM default
    # Handle darkModeEnd - prioritize saved value from database
    if "dark_mode_end" in config:
        config["darkModeEnd"] = config["dark_mode_end"]
    elif "darkModeEnd" in config:
        # Already in camelCase, keep it
        pass
    else:
        config["darkModeEnd"] = 6  # 6 AM default
    # Household font (H4). None, not a default id: the frontend must be able to
    # tell "no household choice" from "chose Instrument" to migrate once.
    if "type_theme" in config:
        config["typeTheme"] = config["type_theme"]
    elif "typeTheme" in config:
        # Already in camelCase, keep it
        pass
    else:
        config["typeTheme"] = None
    if "displayScheduleEnabled" not in config and "display_schedule_enabled" not in config:
        config["displayScheduleEnabled"] = False  # Disabled by default
    elif "display_schedule_enabled" in config and "displayScheduleEnabled" not in config:
        config["displayScheduleEnabled"] = config["display_schedule_enabled"]
    # Screen power (calvin-25g9): the mode is always answered, derived from the
    # schedule switch when it was never written, so an existing install reads as
    # before ("schedule off" is Always on) with no write.
    config["screenPower"] = screen_power.effective_mode(config)
    # Handle display schedule (per-day schedule)
    # Check if we have a valid schedule (not None, not empty string, not empty list)
    has_schedule = False
    schedule_value = None

    if "displaySchedule" in config:
        schedule_value = config["displaySchedule"]
        is_valid = (
            schedule_value is not None
            and schedule_value != ""
            and (not isinstance(schedule_value, list) or len(schedule_value) > 0)
        )
        if is_valid:
            has_schedule = True
    elif "display_schedule" in config:
        schedule_value = config["display_schedule"]
        if schedule_value is not None and schedule_value != "":
            # Parse JSON string if needed (if stored as string - old format)
            # If stored with value_type="json", it's already parsed by _parse_value()
            import json

            if isinstance(schedule_value, str):
                try:
                    # Old format: stored as string, need to parse
                    parsed = json.loads(schedule_value)
                    if parsed is not None and isinstance(parsed, list) and len(parsed) > 0:
                        config["displaySchedule"] = parsed
                        has_schedule = True
                        # Migrate old format to new format (update value_type to "json")
                        # This ensures future retrievals work correctly
                        try:
                            await config_service.set_value(
                                "display_schedule", parsed, value_type="json"
                            )
                        except Exception:
                            # Migration failed, but we can still use the parsed value
                            pass
                except (json.JSONDecodeError, TypeError):
                    # Invalid JSON, skip
                    pass
            elif isinstance(schedule_value, list):
                # Already parsed (stored with value_type="json" - new format)
                if len(schedule_value) > 0:
                    config["displaySchedule"] = schedule_value
                    has_schedule = True
            elif schedule_value is not None:
                # Fallback for other types
                config["displaySchedule"] = schedule_value
                has_schedule = True

    # If no valid schedule found, use default
    if not has_schedule:
        # Default: all days enabled, 06:00-22:00
        default_schedule = [
            {"day": i, "enabled": True, "onTime": "06:00", "offTime": "22:00"} for i in range(7)
        ]
        config["displaySchedule"] = default_schedule
    if "rebootComboKey1" not in config and "reboot_combo_key1" not in config:
        config["rebootComboKey1"] = "KEY_1"  # Default first key
    elif "reboot_combo_key1" in config and "rebootComboKey1" not in config:
        config["rebootComboKey1"] = config["reboot_combo_key1"]
    if "rebootComboKey2" not in config and "reboot_combo_key2" not in config:
        config["rebootComboKey2"] = "KEY_7"  # Default second key
    elif "reboot_combo_key2" in config and "rebootComboKey2" not in config:
        config["rebootComboKey2"] = config["reboot_combo_key2"]
    if "rebootComboDuration" not in config and "reboot_combo_duration" not in config:
        config["rebootComboDuration"] = 10000  # 10 seconds default
    elif "reboot_combo_duration" in config and "rebootComboDuration" not in config:
        config["rebootComboDuration"] = config["reboot_combo_duration"]
    if "displayTimeoutEnabled" not in config and "display_timeout_enabled" not in config:
        config["displayTimeoutEnabled"] = False  # Disabled by default - keep display on
    elif "display_timeout_enabled" in config and "displayTimeoutEnabled" not in config:
        config["displayTimeoutEnabled"] = config["display_timeout_enabled"]
    if "displayTimeout" not in config and "display_timeout" not in config:
        config["displayTimeout"] = 0  # 0 = never (disabled by default - keep display on)
    elif "display_timeout" in config and "displayTimeout" not in config:
        config["displayTimeout"] = config["display_timeout"]
    if "imageDisplayMode" not in config and "image_display_mode" not in config:
        config["imageDisplayMode"] = "smart"  # Smart mode by default
    elif "image_display_mode" in config and "imageDisplayMode" not in config:
        config["imageDisplayMode"] = config["image_display_mode"]
    if "randomizeImages" not in config and "randomize_images" not in config:
        config["randomizeImages"] = False  # Don't randomize by default
    elif "randomize_images" in config and "randomizeImages" not in config:
        randomize_value = config["randomize_images"]
        is_randomize = (
            randomize_value == "true" if isinstance(randomize_value, str) else bool(randomize_value)
        )
        config["randomizeImages"] = is_randomize
    if "timezone" not in config:
        config["timezone"] = None  # No timezone set by default (use system timezone)
    # Note: timezone is stored as-is (no camelCase conversion needed)
    # Handle clock settings
    if "clockShowDate" not in config and "clock_show_date" not in config:
        config["clockShowDate"] = False
    elif "clock_show_date" in config and "clockShowDate" not in config:
        config["clockShowDate"] = config["clock_show_date"]
    if "clockShowSeconds" not in config and "clock_show_seconds" not in config:
        config["clockShowSeconds"] = False
    elif "clock_show_seconds" in config and "clockShowSeconds" not in config:
        config["clockShowSeconds"] = config["clock_show_seconds"]
    if "clockBarMode" not in config and "clock_bar_mode" not in config:
        config["clockBarMode"] = "horizontal"
    elif "clock_bar_mode" in config and "clockBarMode" not in config:
        config["clockBarMode"] = config["clock_bar_mode"]
    if "clockBarShowInKiosk" not in config and "clock_bar_show_in_kiosk" not in config:
        config["clockBarShowInKiosk"] = False
    elif "clock_bar_show_in_kiosk" in config and "clockBarShowInKiosk" not in config:
        config["clockBarShowInKiosk"] = config["clock_bar_show_in_kiosk"]
    if "clockBarPosition" not in config and "clock_bar_position" not in config:
        config["clockBarPosition"] = "top"
    elif "clock_bar_position" in config and "clockBarPosition" not in config:
        config["clockBarPosition"] = config["clock_bar_position"]
    if "clockBarFontSize" not in config and "clock_bar_font_size" not in config:
        config["clockBarFontSize"] = 16
    elif "clock_bar_font_size" in config and "clockBarFontSize" not in config:
        config["clockBarFontSize"] = config["clock_bar_font_size"]
    if "clockBarDateFontSize" not in config and "clock_bar_date_font_size" not in config:
        config["clockBarDateFontSize"] = 14
    elif "clock_bar_date_font_size" in config and "clockBarDateFontSize" not in config:
        config["clockBarDateFontSize"] = config["clock_bar_date_font_size"]
    if "clockBarLayout" not in config and "clock_bar_layout" not in config:
        config["clockBarLayout"] = "single-line"
    elif "clock_bar_layout" in config and "clockBarLayout" not in config:
        config["clockBarLayout"] = config["clock_bar_layout"]
    if "clockBarVerticalLayout" not in config and "clock_bar_vertical_layout" not in config:
        config["clockBarVerticalLayout"] = "upright"
    elif "clock_bar_vertical_layout" in config and "clockBarVerticalLayout" not in config:
        config["clockBarVerticalLayout"] = config["clock_bar_vertical_layout"]
    if "clockBarVerticalFontSize" not in config and "clock_bar_vertical_font_size" not in config:
        config["clockBarVerticalFontSize"] = 18
    elif "clock_bar_vertical_font_size" in config and "clockBarVerticalFontSize" not in config:
        config["clockBarVerticalFontSize"] = config["clock_bar_vertical_font_size"]
    if (
        "clockBarVerticalDateFontSize" not in config
        and "clock_bar_vertical_date_font_size" not in config
    ):
        config["clockBarVerticalDateFontSize"] = 11
    elif (
        "clock_bar_vertical_date_font_size" in config
        and "clockBarVerticalDateFontSize" not in config
    ):
        config["clockBarVerticalDateFontSize"] = config["clock_bar_vertical_date_font_size"]
    if "clockBarVerticalPadding" not in config and "clock_bar_vertical_padding" not in config:
        config["clockBarVerticalPadding"] = 8
    elif "clock_bar_vertical_padding" in config and "clockBarVerticalPadding" not in config:
        config["clockBarVerticalPadding"] = config["clock_bar_vertical_padding"]
    if "clockBarPadding" not in config and "clock_bar_padding" not in config:
        config["clockBarPadding"] = 8
    elif "clock_bar_padding" in config and "clockBarPadding" not in config:
        config["clockBarPadding"] = config["clock_bar_padding"]
    if "clockBarPluginItemSize" not in config and "clock_bar_plugin_item_size" not in config:
        config["clockBarPluginItemSize"] = 16
    elif "clock_bar_plugin_item_size" in config and "clockBarPluginItemSize" not in config:
        config["clockBarPluginItemSize"] = config["clock_bar_plugin_item_size"]
    if (
        "clockBarVerticalPluginItemSize" not in config
        and "clock_bar_vertical_plugin_item_size" not in config
    ):
        config["clockBarVerticalPluginItemSize"] = 16
    elif (
        "clock_bar_vertical_plugin_item_size" in config
        and "clockBarVerticalPluginItemSize" not in config
    ):
        config["clockBarVerticalPluginItemSize"] = config["clock_bar_vertical_plugin_item_size"]
    # Master toggle for plugin statusbar items. Renamed from the legacy
    # weather-named clockBarShowWeather (retired in the contract-1.0 rename):
    # any plugin can now ship a statusbar item, and each service opts in via its
    # own show_in_statusbar. This master defaults on — the per-instance flag is
    # the real gate — so nothing shows until a service opts in.
    if "clockBarShowPluginItems" not in config and "clock_bar_show_plugin_items" not in config:
        config["clockBarShowPluginItems"] = True
    elif "clock_bar_show_plugin_items" in config and "clockBarShowPluginItems" not in config:
        config["clockBarShowPluginItems"] = config["clock_bar_show_plugin_items"]
    if "clockBarShowLogo" not in config and "clock_bar_show_logo" not in config:
        config["clockBarShowLogo"] = True
    elif "clock_bar_show_logo" in config and "clockBarShowLogo" not in config:
        config["clockBarShowLogo"] = config["clock_bar_show_logo"]
    # The clock bar design is optional: absent means the frontend derives one
    # from the old keys, so a null is the honest value here.
    if "clockBarDesign" not in config:
        config["clockBarDesign"] = None
    if "uiSize" not in config and "ui_size" not in config:
        config["uiSize"] = "default"  # Global UI size preset
    elif "ui_size" in config and "uiSize" not in config:
        config["uiSize"] = config["ui_size"]
    if "gitRepoUrl" not in config and "git_repo_url" not in config:
        config["gitRepoUrl"] = "https://github.com/osterbergsimon/calvin.git"  # Default repo
    elif "git_repo_url" in config and "gitRepoUrl" not in config:
        config["gitRepoUrl"] = config["git_repo_url"]
    if "gitBranch" not in config and "git_branch" not in config:
        config["gitBranch"] = "develop"  # main is release-only and far behind
    elif "git_branch" in config and "gitBranch" not in config:
        config["gitBranch"] = config["git_branch"]
    # The add-on catalog the provider picker may install from (§3.7). An unset
    # value falls back to the shipped official repository, so the picker works
    # on a fresh install without configuration.
    if "pluginCatalogRepo" not in config and "plugin_catalog_repo" not in config:
        config["pluginCatalogRepo"] = settings.plugin_catalog_repo
    elif "plugin_catalog_repo" in config and "pluginCatalogRepo" not in config:
        config["pluginCatalogRepo"] = config["plugin_catalog_repo"]
    if "consoleLogEnabled" not in config and "console_log_enabled" not in config:
        config["consoleLogEnabled"] = True  # Default to enabled for backwards compatibility
    elif "console_log_enabled" in config and "consoleLogEnabled" not in config:
        config["consoleLogEnabled"] = config["console_log_enabled"]
    if "consoleLogLevel" not in config and "console_log_level" not in config:
        config["consoleLogLevel"] = "info"  # Default to 'info' level
    elif "console_log_level" in config and "consoleLogLevel" not in config:
        config["consoleLogLevel"] = config["console_log_level"]
    if "configPollInterval" not in config and "config_poll_interval" not in config:
        config["configPollInterval"] = 30  # Default to 30 seconds
    elif "config_poll_interval" in config and "configPollInterval" not in config:
        config["configPollInterval"] = config["config_poll_interval"]
    if "calendarRefreshInterval" not in config and "calendar_refresh_interval" not in config:
        config["calendarRefreshInterval"] = 15  # Default to 15 minutes
    elif "calendar_refresh_interval" in config and "calendarRefreshInterval" not in config:
        config["calendarRefreshInterval"] = config["calendar_refresh_interval"]

    # Release version (app.__version__) plus the build's source revision.
    # get_revision checks CALVIN_GIT_SHA first and caches the git fallback, so
    # a Docker image with no git still reports its commit.
    config["version"] = get_version()
    # "development" builds meet every plugin requirement (updates design §2.2).
    config["channel"] = await asyncio.to_thread(get_channel)
    config["revision"] = await asyncio.to_thread(get_revision)

    # Add frontend version (from built HTML)
    config["frontendVersion"] = get_frontend_version()

    config["devMode"] = settings.is_dev_mode

    # Each installed theme's version, so a screen re-reads the theme it shows
    # when a theme made here is saved under the same id (calvin-dugi.1). It is
    # computed, never stored: the config ETag changes with it.
    config["themeVersions"] = theme_installer.installed_theme_versions()

    return config


@router.get("/config")
async def get_config():
    """Get the global configuration (per-kiosk config: GET /api/kiosks/{id}/config)."""
    return await build_global_config()


async def _check_holiday_region(update_dict: dict) -> None:
    """Refuse a region, sent without a country, that the stored country lacks."""
    region = update_dict.get("holidaysRegion")
    if region is None or "holidaysCountry" in update_dict:
        return
    country = await config_service.get_value("holidays_country")
    if not holidays_service.is_region(country, region):
        raise HTTPException(
            status_code=422, detail="holidaysRegion: choose a region of that country"
        )


async def _save_pages(update_dict: dict, *, admin: bool) -> None:
    """Write the page keys, in either form, and take them out of ``update_dict``."""
    try:
        if "dashboardScreens" in update_dict:
            await save_dashboard_screens(update_dict.pop("dashboardScreens"), admin=admin)
        change = update_dict.pop("dashboardScreensChange", None)
        if change is not None:
            await save_dashboard_change(change, admin=admin)
    except StructureChangeError:
        raise admin_error(get_admin_store().is_configured()) from None
    except PageLimitError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from None
    except OutdatedChangeError:
        raise HTTPException(
            status_code=409,
            detail="The pages have changed since this screen loaded them. Try again in a moment.",
        ) from None


async def _apply_holiday_choice(update_dict: dict) -> None:
    """Write the holiday keys and take them out of ``update_dict``.

    Off is stored as no row (``set_value`` would store the text "None"), and a
    country write clears the region unless the same write sends one.
    """
    if not HOLIDAY_KEYS & update_dict.keys():
        return
    region = update_dict.pop("holidaysRegion", None)
    if "holidaysCountry" in update_dict:
        country = update_dict.pop("holidaysCountry")
        choices = {"holidays_country": country, "holidays_region": region}
    else:
        choices = {"holidays_region": region}
    for key, value in choices.items():
        if value is None:
            await config_service.delete_value(key)
        else:
            await config_service.set_value(key, value)


@router.post("/config")
async def update_config(config_update: ConfigUpdate, request: Request):
    """Update configuration."""
    update_dict = config_update.model_dump(exclude_unset=True)

    # Without an admin session the dashboard may only change display state.
    # A mixed request is rejected as a whole (design §3).
    if not is_admin(request) and not update_dict.keys() <= CONFIG_DISPLAY_KEYS:
        raise admin_error(get_admin_store().is_configured())

    # The removed-screen list is written by Calvin itself (removal, approval,
    # a restore), never by Settings (calvin-0xns).
    if "kioskRemoved" in update_dict:
        raise HTTPException(
            status_code=422,
            detail="kioskRemoved is managed by Calvin, not by a settings update.",
        )

    # Brightness belongs to one panel, and the screen stack is a per-screen
    # choice: a household value would reach every screen.
    household_refused = sorted(PER_SCREEN_ONLY_KEYS & update_dict.keys())
    if household_refused:
        raise HTTPException(
            status_code=422,
            detail=f"{', '.join(household_refused)}: set per screen (Screens), not household-wide",
        )

    # The last check, then the first of the writes: a refusal of either leaves
    # every key unsaved.
    await _check_holiday_region(update_dict)
    await _save_pages(update_dict, admin=is_admin(request))

    # Convert camelCase to snake_case for storage
    if "orientationFlipped" in update_dict:
        update_dict["orientation_flipped"] = update_dict.pop("orientationFlipped")
    if "applyDisplayRotation" in update_dict:
        update_dict["apply_display_rotation"] = update_dict.pop("applyDisplayRotation")
    if "lastSideViewMode" in update_dict:
        update_dict["last_side_view_mode"] = update_dict.pop("lastSideViewMode")
    if "calendarSplit" in update_dict:
        update_dict["calendar_split"] = update_dict.pop("calendarSplit")
    if "dashboardLayout" in update_dict:
        update_dict["dashboard_layout"] = update_dict.pop("dashboardLayout")
    if "photoFrameEnabled" in update_dict:
        update_dict["photo_frame_enabled"] = update_dict.pop("photoFrameEnabled")
    if "photoFrameTimeout" in update_dict:
        update_dict["photo_frame_timeout"] = update_dict.pop("photoFrameTimeout")
    if "showUI" in update_dict:
        update_dict["show_ui"] = update_dict.pop("showUI")
    if "photoRotationInterval" in update_dict:
        update_dict["photo_rotation_interval"] = update_dict.pop("photoRotationInterval")
    if "timeFormat" in update_dict:
        update_dict["time_format"] = update_dict.pop("timeFormat")
    if "modeIndicatorTimeout" in update_dict:
        update_dict["mode_indicator_timeout"] = update_dict.pop("modeIndicatorTimeout")
    if "keyboardFeedbackEnabled" in update_dict:
        update_dict["keyboard_feedback_enabled"] = update_dict.pop("keyboardFeedbackEnabled")
    if "keyboardFeedbackMode" in update_dict:
        update_dict["keyboard_feedback_mode"] = update_dict.pop("keyboardFeedbackMode")
    if "weekStartDay" in update_dict:
        update_dict["week_start_day"] = update_dict.pop("weekStartDay")
    if "showWeekNumbers" in update_dict:
        update_dict["show_week_numbers"] = update_dict.pop("showWeekNumbers")
    if "weekendDays" in update_dict:
        update_dict["weekend_days"] = update_dict.pop("weekendDays")
    if "maxVisibleEvents" in update_dict:
        update_dict["max_visible_events"] = update_dict.pop("maxVisibleEvents")
    for key in RETIRED_KEYS:
        update_dict.pop(key, None)
        await config_service.delete_value(key)
    await _apply_holiday_choice(update_dict)
    if "uiSize" in update_dict:
        update_dict["ui_size"] = update_dict.pop("uiSize")
    if "themeMode" in update_dict:
        update_dict["theme_mode"] = update_dict.pop("themeMode")
    if "selectedTheme" in update_dict:
        update_dict["selected_theme"] = update_dict.pop("selectedTheme")
    if "darkModeStart" in update_dict:
        update_dict["dark_mode_start"] = update_dict.pop("darkModeStart")
    if "darkModeEnd" in update_dict:
        update_dict["dark_mode_end"] = update_dict.pop("darkModeEnd")
    if "typeTheme" in update_dict:
        update_dict["type_theme"] = update_dict.pop("typeTheme")
    if "displayScheduleEnabled" in update_dict:
        update_dict["display_schedule_enabled"] = update_dict.pop("displayScheduleEnabled")
    # Screen power (calvin-25g9): a mode write keeps the schedule switch in step,
    # and an old page's switch-only write gets the derived mode, so the two never
    # disagree. displaySchedule is never touched.
    if "screenPower" in update_dict:
        update_dict["screen_power"] = update_dict.pop("screenPower")
    if "screen_power" in update_dict or "display_schedule_enabled" in update_dict:
        update_dict = screen_power.sync_mode_keys(update_dict, snake=True)
    if "displaySchedule" in update_dict:
        # Store schedule with explicit type
        # Pass the schedule directly (list/array) to set_value, which will serialize it
        import json

        schedule = update_dict.pop("displaySchedule")
        if isinstance(schedule, str):
            # If it's already a JSON string, parse it first so we store the actual data structure
            try:
                schedule = json.loads(schedule)
            except json.JSONDecodeError:
                # Invalid JSON, skip storing
                pass

        # Store with explicit value_type="json" so it gets parsed correctly on retrieval
        # Pass the list directly - set_value will serialize it with json.dumps()
        # This will also update any old entries that were stored with value_type="string"
        await config_service.set_value("display_schedule", schedule, value_type="json")
    if "rebootComboKey1" in update_dict:
        update_dict["reboot_combo_key1"] = update_dict.pop("rebootComboKey1")
    if "rebootComboKey2" in update_dict:
        update_dict["reboot_combo_key2"] = update_dict.pop("rebootComboKey2")
    if "rebootComboDuration" in update_dict:
        update_dict["reboot_combo_duration"] = update_dict.pop("rebootComboDuration")
    if "displayTimeoutEnabled" in update_dict:
        update_dict["display_timeout_enabled"] = update_dict.pop("displayTimeoutEnabled")
    if "displayTimeout" in update_dict:
        update_dict["display_timeout"] = update_dict.pop("displayTimeout")
    if "imageDisplayMode" in update_dict:
        update_dict["image_display_mode"] = update_dict.pop("imageDisplayMode")
    if "randomizeImages" in update_dict:
        # Convert boolean to string for storage
        randomize_value = update_dict.pop("randomizeImages")
        update_dict["randomize_images"] = "true" if randomize_value else "false"
    if "timezone" in update_dict:
        # Store timezone as-is (no camelCase conversion needed)
        update_dict["timezone"] = update_dict.pop("timezone")
    clock_key_map = {
        "clockShowDate": "clock_show_date",
        "clockShowSeconds": "clock_show_seconds",
        "clockBarMode": "clock_bar_mode",
        "clockBarShowInKiosk": "clock_bar_show_in_kiosk",
        "clockBarPosition": "clock_bar_position",
        "clockBarFontSize": "clock_bar_font_size",
        "clockBarDateFontSize": "clock_bar_date_font_size",
        "clockBarLayout": "clock_bar_layout",
        "clockBarVerticalLayout": "clock_bar_vertical_layout",
        "clockBarVerticalFontSize": "clock_bar_vertical_font_size",
        "clockBarVerticalDateFontSize": "clock_bar_vertical_date_font_size",
        "clockBarVerticalPadding": "clock_bar_vertical_padding",
        "clockBarPadding": "clock_bar_padding",
        "clockBarPluginItemSize": "clock_bar_plugin_item_size",
        "clockBarVerticalPluginItemSize": "clock_bar_vertical_plugin_item_size",
        "clockBarShowPluginItems": "clock_bar_show_plugin_items",
        "clockBarShowLogo": "clock_bar_show_logo",
    }
    for camel_key, snake_key in clock_key_map.items():
        if camel_key in update_dict:
            update_dict[snake_key] = update_dict.pop(camel_key)
    if "gitRepoUrl" in update_dict:
        update_dict["git_repo_url"] = update_dict.pop("gitRepoUrl")
        _write_update_setting("GIT_REPO", update_dict["git_repo_url"])
    if "gitBranch" in update_dict:
        update_dict["git_branch"] = update_dict.pop("gitBranch")
        _write_update_setting("GIT_BRANCH", update_dict["git_branch"])
    if "pluginCatalogRepo" in update_dict:
        update_dict["plugin_catalog_repo"] = update_dict.pop("pluginCatalogRepo")
    if "consoleLogEnabled" in update_dict:
        update_dict["console_log_enabled"] = update_dict.pop("consoleLogEnabled")
    if "consoleLogLevel" in update_dict:
        update_dict["console_log_level"] = update_dict.pop("consoleLogLevel")
    if "configPollInterval" in update_dict:
        update_dict["config_poll_interval"] = update_dict.pop("configPollInterval")
    if "calendarRefreshInterval" in update_dict:
        calendar_refresh_interval = update_dict.pop("calendarRefreshInterval")
        update_dict["calendar_refresh_interval"] = calendar_refresh_interval
        # Update scheduler with new interval
        from app.services.scheduler import calendar_scheduler

        await calendar_scheduler.set_refresh_interval(calendar_refresh_interval)

    # A household write that moves the mode ends the command on every screen
    # that follows the household (decision 5); a screen with its own mode keeps
    # it. Snapshot the old config only for a write that can touch the mode.
    old_config = None
    if "screen_power" in update_dict or "display_schedule_enabled" in update_dict:
        old_config = await config_service.get_config()
    await config_service.update_config(update_dict)
    if old_config is not None:
        new_config = await config_service.get_config()
        if screen_power.effective_mode(old_config) != screen_power.effective_mode(new_config):
            from app.services.kiosk_registry import clear_commands_for_mode_change

            await clear_commands_for_mode_change(old_config, new_config)

    # Apply display orientation if orientation settings changed and rotation is enabled
    if (
        "orientation" in update_dict
        or "orientation_flipped" in update_dict
        or "apply_display_rotation" in update_dict
    ):
        if not host_control_enabled():
            # Saving the setting is fine; rotating a desktop's screen is not.
            logger.info("CALVIN_HOST_CONTROL is off - saved rotation without applying it")
        else:
            try:
                # Get the final config values (after update)
                config = await config_service.get_config()
                apply_rotation = config.get("apply_display_rotation", True) or config.get(
                    "applyDisplayRotation", True
                )

                # Only apply physical rotation if enabled
                if apply_rotation:
                    orientation = config.get("orientation", "landscape")
                    flipped = config.get("orientation_flipped", False) or config.get(
                        "orientationFlipped", False
                    )

                    # Apply display rotation on RPi
                    result = await display_orientation_service.apply_orientation(
                        orientation, flipped
                    )
                    if result.get("success"):
                        print(f"Display orientation applied: {result.get('message')}")
                    else:
                        print(f"Display orientation update failed: {result.get('message')}")
                else:
                    print("Display rotation is disabled - only UI layout will change")
            except Exception as e:
                # Don't fail the config update if orientation application fails
                print(f"Warning: Failed to apply display orientation: {e}")

    # Return updated config
    return await get_config()


@router.get("/config/display/orientation")
async def get_display_orientation():
    """
    Get current display orientation (Raspberry Pi only).

    Returns:
        Dictionary with current display orientation info
    """
    return await display_orientation_service.get_current_orientation()


@router.get("/config/git/branches")
async def get_git_branches(repo_url: str | None = None):
    """
    Fetch available branches from a git repository.

    Args:
        repo_url: Git repository URL (e.g., https://github.com/user/repo.git)
                 If not provided, uses the configured git_repo_url or default

    Returns:
        List of branch names
    """
    import os

    # Get repo URL from parameter, config, or default
    if not repo_url:
        from app.services.config_service import config_service

        repo_url = await config_service.get_value("git_repo_url")
        if not repo_url:
            repo_url = "https://github.com/osterbergsimon/calvin.git"

    # https only: no file://, ssh or option-looking "URLs" (audit S6)
    try:
        validate_git_repo_url(repo_url)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e

    try:
        # Use git ls-remote to fetch branches without cloning. "--" ends option
        # parsing; it runs in a thread so it can't block the event loop.
        result = await asyncio.to_thread(
            subprocess.run,
            ["git", "ls-remote", "--heads", "--", repo_url],
            capture_output=True,
            text=True,
            timeout=10,
            env={**os.environ, "GIT_TERMINAL_PROMPT": "0"},
        )

        if result.returncode != 0:
            logger.warning(f"git ls-remote failed for {repo_url}: {result.stderr.strip()}")
            raise HTTPException(status_code=400, detail="Failed to fetch branches")

        # Parse branch names from output
        # Format: <commit_hash>	refs/heads/branch_name
        branches = []
        for line in result.stdout.strip().split("\n"):
            if line:
                # Extract branch name from refs/heads/branch_name
                match = re.search(r"refs/heads/(.+)$", line)
                if match:
                    branches.append(match.group(1))

        # Sort branches (main/master first, then alphabetically)
        def sort_key(branch):
            if branch in ["main", "master"]:
                return (0, branch)
            return (1, branch)

        branches.sort(key=sort_key)

        return {"branches": branches, "repo_url": repo_url}

    except HTTPException:
        raise
    except subprocess.TimeoutExpired:
        raise HTTPException(status_code=408, detail="Request timeout while fetching branches")
    except FileNotFoundError as e:
        raise internal_error(
            "git_not_installed",
            "Git is not installed on this system, so branches cannot be listed.",
            error=e,
        ) from e
    except Exception as e:
        raise internal_error(
            "git_branches_failed",
            "Could not fetch the branch list. Check the server logs for details.",
            error=e,
        ) from e
