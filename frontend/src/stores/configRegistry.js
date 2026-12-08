import { normalizeDashboardLayout, normalizeDashboardScreens } from "../utils/layout";
import { normalizeOskExtraLayouts, normalizeOskLayout } from "../utils/oskLayouts";
import { normalizeLayoutMode } from "../utils/layoutMode";
import { normalizeEffectsLevel } from "../utils/effectsLevel";
import { isTypeTheme } from "../styles/typeThemes";

export const createDefaultDisplaySchedule = () => [
  { day: 0, enabled: true, onTime: "06:00", offTime: "22:00" },
  { day: 1, enabled: true, onTime: "06:00", offTime: "22:00" },
  { day: 2, enabled: true, onTime: "06:00", offTime: "22:00" },
  { day: 3, enabled: true, onTime: "06:00", offTime: "22:00" },
  { day: 4, enabled: true, onTime: "06:00", offTime: "22:00" },
  { day: 5, enabled: true, onTime: "06:00", offTime: "22:00" },
  { day: 6, enabled: true, onTime: "06:00", offTime: "22:00" },
];

const cloneDefault = value => {
  if (typeof value === "function") return value();
  if (Array.isArray(value) || (value && typeof value === "object")) {
    return JSON.parse(JSON.stringify(value));
  }
  return value;
};

const parseJsonString = (value, fallback) => {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
};

export const CONFIG_FIELD_DEFINITIONS = [
  { name: "orientation", keys: ["orientation"], defaultValue: "landscape" },
  {
    name: "orientationFlipped",
    keys: ["orientationFlipped", "orientation_flipped"],
    defaultValue: false,
  },
  {
    name: "applyDisplayRotation",
    keys: ["applyDisplayRotation", "apply_display_rotation"],
    defaultValue: true,
  },
  { name: "calendarSplit", keys: ["calendarSplit", "calendar_split"], defaultValue: 70 },
  {
    name: "lastSideViewMode",
    keys: ["lastSideViewMode", "last_side_view_mode"],
    defaultValue: "photos",
  },
  {
    name: "dashboardLayout",
    keys: ["dashboardLayout", "dashboard_layout"],
    defaultValue: null,
    parse: (value, refsByName) =>
      normalizeDashboardLayout(value, {
        calendarSplit: refsByName.calendarSplit?.value ?? 70,
        lastSideViewMode: refsByName.lastSideViewMode?.value ?? "photos",
      }),
  },
  {
    name: "dashboardScreens",
    keys: ["dashboardScreens", "dashboard_screens"],
    defaultValue: null,
    parse: value => normalizeDashboardScreens(value),
  },
  {
    name: "photoFrameEnabled",
    keys: ["photoFrameEnabled", "photo_frame_enabled"],
    defaultValue: false,
  },
  {
    name: "photoFrameTimeout",
    keys: ["photoFrameTimeout", "photo_frame_timeout"],
    defaultValue: 300,
  },
  {
    // Per-screen photo frame sources (calvin-3xz9). Empty means all sources.
    name: "photoFrameSourceIds",
    keys: ["photoFrameSourceIds", "photo_frame_source_ids"],
    defaultValue: [],
    parse: value =>
      Array.isArray(value)
        ? value.filter(id => typeof id === "string" && id.trim()).map(id => id.trim())
        : [],
  },
  { name: "showUI", keys: ["showUI", "show_ui"], defaultValue: true },
  {
    name: "modeIndicatorTimeout",
    keys: ["modeIndicatorTimeout", "mode_indicator_timeout"],
    defaultValue: 5,
  },
  {
    name: "photoRotationInterval",
    keys: ["photoRotationInterval", "photo_rotation_interval"],
    defaultValue: 30,
  },
  {
    name: "calendarRefreshInterval",
    keys: ["calendarRefreshInterval", "calendar_refresh_interval"],
    defaultValue: 15,
  },
  { name: "timeFormat", keys: ["timeFormat", "time_format"], defaultValue: "24h" },
  { name: "weekStartDay", keys: ["weekStartDay", "week_start_day"], defaultValue: 1 },
  {
    name: "showWeekNumbers",
    keys: ["showWeekNumbers", "show_week_numbers"],
    defaultValue: false,
  },
  { name: "weekendDays", keys: ["weekendDays", "weekend_days"], defaultValue: [0, 6] },
  {
    name: "holidaysCountry",
    keys: ["holidaysCountry", "holidays_country"],
    defaultValue: null,
    parse: value => value ?? null,
  },
  {
    name: "holidaysRegion",
    keys: ["holidaysRegion", "holidays_region"],
    defaultValue: null,
    parse: value => value ?? null,
  },
  {
    name: "maxVisibleEvents",
    keys: ["maxVisibleEvents", "max_visible_events"],
    defaultValue: 4,
  },
  { name: "themeMode", keys: ["themeMode", "theme_mode"], defaultValue: "auto" },
  { name: "selectedTheme", keys: ["selectedTheme", "selected_theme"], defaultValue: null },
  {
    // Computed by the server: each installed theme's version, so a screen
    // re-reads the theme it shows when it is saved again (calvin-dugi.1).
    name: "themeVersions",
    keys: ["themeVersions"],
    defaultValue: () => ({}),
    parse: value => (value && typeof value === "object" && !Array.isArray(value) ? value : {}),
  },
  { name: "darkModeStart", keys: ["darkModeStart", "dark_mode_start"], defaultValue: 18 },
  { name: "darkModeEnd", keys: ["darkModeEnd", "dark_mode_end"], defaultValue: 6 },
  {
    // Household font (H4). Null means no household choice yet: the frontend
    // migrates an old browser-local font once, then this holds the value.
    name: "typeTheme",
    keys: ["typeTheme", "type_theme"],
    defaultValue: null,
    parse: value => (isTypeTheme(value) ? value : null),
  },
  {
    name: "displayScheduleEnabled",
    keys: ["displayScheduleEnabled", "display_schedule_enabled"],
    defaultValue: false,
  },
  {
    name: "displaySchedule",
    keys: ["displaySchedule", "display_schedule"],
    defaultValue: createDefaultDisplaySchedule,
    parse: value => parseJsonString(value, createDefaultDisplaySchedule()),
  },
  {
    name: "displayTimeoutEnabled",
    keys: ["displayTimeoutEnabled", "display_timeout_enabled"],
    defaultValue: false,
  },
  { name: "displayTimeout", keys: ["displayTimeout", "display_timeout"], defaultValue: 0 },
  {
    name: "rebootComboKey1",
    keys: ["rebootComboKey1", "reboot_combo_key1"],
    defaultValue: "KEY_1",
  },
  {
    name: "rebootComboKey2",
    keys: ["rebootComboKey2", "reboot_combo_key2"],
    defaultValue: "KEY_7",
  },
  {
    name: "rebootComboDuration",
    keys: ["rebootComboDuration", "reboot_combo_duration"],
    defaultValue: 10000,
  },
  {
    name: "keyboardFeedbackEnabled",
    keys: ["keyboardFeedbackEnabled", "keyboard_feedback_enabled"],
    defaultValue: true,
  },
  {
    name: "keyboardFeedbackMode",
    keys: ["keyboardFeedbackMode", "keyboard_feedback_mode"],
    defaultValue: "normal",
  },
  {
    name: "imageDisplayMode",
    keys: ["imageDisplayMode", "image_display_mode"],
    defaultValue: "smart",
  },
  { name: "timezone", keys: ["timezone"], defaultValue: null, parse: value => value ?? null },
  { name: "clockShowDate", keys: ["clockShowDate", "clock_show_date"], defaultValue: false },
  {
    name: "clockShowSeconds",
    keys: ["clockShowSeconds", "clock_show_seconds"],
    defaultValue: false,
  },
  { name: "clockBarMode", keys: ["clockBarMode", "clock_bar_mode"], defaultValue: "horizontal" },
  {
    name: "clockBarShowInKiosk",
    keys: ["clockBarShowInKiosk", "clock_bar_show_in_kiosk"],
    defaultValue: false,
  },
  {
    name: "clockBarPosition",
    keys: ["clockBarPosition", "clock_bar_position"],
    defaultValue: "top",
  },
  {
    name: "clockBarFontSize",
    keys: ["clockBarFontSize", "clock_bar_font_size"],
    defaultValue: 16,
  },
  {
    name: "clockBarDateFontSize",
    keys: ["clockBarDateFontSize", "clock_bar_date_font_size"],
    defaultValue: 14,
  },
  {
    name: "clockBarLayout",
    keys: ["clockBarLayout", "clock_bar_layout"],
    defaultValue: "single-line",
    parse: value => (value === "two-lines" ? "two-lines" : "single-line"),
  },
  {
    name: "clockBarVerticalLayout",
    keys: ["clockBarVerticalLayout", "clock_bar_vertical_layout"],
    defaultValue: "upright",
    parse: value =>
      ["upright", "compact-time", "compact-time-date"].includes(value)
        ? value
        : value === "vertical-compact"
          ? "compact-time"
          : "upright",
  },
  {
    name: "clockBarVerticalFontSize",
    keys: ["clockBarVerticalFontSize", "clock_bar_vertical_font_size"],
    defaultValue: 18,
  },
  {
    name: "clockBarVerticalDateFontSize",
    keys: ["clockBarVerticalDateFontSize", "clock_bar_vertical_date_font_size"],
    defaultValue: 11,
  },
  {
    name: "clockBarVerticalPadding",
    keys: ["clockBarVerticalPadding", "clock_bar_vertical_padding"],
    defaultValue: 8,
  },
  { name: "clockBarPadding", keys: ["clockBarPadding", "clock_bar_padding"], defaultValue: 8 },
  {
    name: "clockBarPluginItemSize",
    keys: ["clockBarPluginItemSize", "clock_bar_plugin_item_size"],
    defaultValue: 16,
  },
  {
    name: "clockBarVerticalPluginItemSize",
    keys: ["clockBarVerticalPluginItemSize", "clock_bar_vertical_plugin_item_size"],
    defaultValue: 16,
  },
  {
    name: "clockBarShowPluginItems",
    keys: ["clockBarShowPluginItems", "clock_bar_show_plugin_items"],
    defaultValue: true,
  },
  {
    name: "clockBarShowLogo",
    keys: ["clockBarShowLogo", "clock_bar_show_logo"],
    defaultValue: true,
  },
  {
    // The one household clock bar design. null means the resolver derives one
    // from the old keys (docs/design/2026-11-04-clock-bar-editor.md §4).
    name: "clockBarDesign",
    keys: ["clockBarDesign", "clock_bar_design"],
    defaultValue: null,
  },
  {
    name: "focusLightMode",
    keys: ["focusLightMode", "focus_light_mode"],
    defaultValue: "interaction",
  },
  {
    name: "focusLightDimOthers",
    keys: ["focusLightDimOthers", "focus_light_dim_others"],
    defaultValue: true,
  },
  {
    // Per screen (kiosk override + household default): "auto" | "full" | "standard"
    // (calvin-uudb). Auto resolves on the client until a kiosk model report exists.
    name: "effectsLevel",
    keys: ["effectsLevel", "effects_level"],
    defaultValue: "auto",
    parse: normalizeEffectsLevel,
  },
  {
    name: "loadingLight",
    keys: ["loadingLight", "loading_light"],
    defaultValue: "comet",
  },
  {
    // Per-screen layout override (calvin-tnkg): a kiosk's override arrives
    // here from its merged config; other browsers keep their own choice in
    // localStorage. Auto is the viewport rule.
    name: "layoutMode",
    keys: ["layoutMode", "layout_mode"],
    defaultValue: "auto",
    parse: value => normalizeLayoutMode(value),
  },
  {
    name: "regionsLocked",
    keys: ["regionsLocked", "regions_locked"],
    defaultValue: true,
  },
  {
    name: "keepScreensReady",
    keys: ["keepScreensReady", "keep_screens_ready"],
    defaultValue: false,
  },
  {
    name: "tapAnywhereReveal",
    keys: ["tapAnywhereReveal", "tap_anywhere_reveal"],
    defaultValue: false,
  },
  {
    name: "hotCornerPosition",
    keys: ["hotCornerPosition", "hot_corner_position"],
    defaultValue: "bottom-left",
  },
  {
    name: "hotCornerOpacity",
    keys: ["hotCornerOpacity", "hot_corner_opacity"],
    defaultValue: 55,
  },
  {
    name: "hotCornerSize",
    keys: ["hotCornerSize", "hot_corner_size"],
    defaultValue: 64,
  },
  {
    name: "hotCornerLongPressMs",
    keys: ["hotCornerLongPressMs", "hot_corner_long_press_ms"],
    defaultValue: 500,
  },
  {
    name: "touchControls",
    keys: ["touchControls", "touch_controls"],
    defaultValue: "auto",
  },
  {
    name: "touchControlSize",
    keys: ["touchControlSize", "touch_control_size"],
    defaultValue: "medium",
  },
  {
    name: "onScreenKeyboard",
    keys: ["onScreenKeyboard", "on_screen_keyboard"],
    defaultValue: "auto",
    parse: value => (["auto", "on", "off"].includes(value) ? value : "auto"),
  },
  {
    // The on-screen keyboard's letter layout. Never derived from the UI
    // language: an unset value means the device hint applies.
    name: "oskLayout",
    keys: ["oskLayout", "osk_layout"],
    defaultValue: null,
    parse: value => normalizeOskLayout(value),
  },
  {
    name: "oskExtraLayouts",
    keys: ["oskExtraLayouts", "osk_extra_layouts"],
    defaultValue: [],
    // The main layout is never one of its own extras.
    parse: (value, refsByName) =>
      normalizeOskExtraLayouts(value, refsByName.oskLayout?.value ?? null),
  },
  {
    name: "uiSize",
    keys: ["uiSize", "ui_size"],
    defaultValue: "default",
  },
  {
    name: "consoleLogEnabled",
    keys: ["consoleLogEnabled", "console_log_enabled"],
    defaultValue: true,
  },
  {
    name: "consoleLogLevel",
    keys: ["consoleLogLevel", "console_log_level"],
    defaultValue: "info",
  },
  {
    name: "configPollInterval",
    keys: ["configPollInterval", "config_poll_interval"],
    defaultValue: 30,
  },
  { name: "devMode", keys: ["devMode", "dev_mode"], defaultValue: false },
  {
    name: "pluginRepositoryUrl",
    keys: ["pluginRepositoryUrl", "plugin_repository_url"],
    defaultValue: "https://github.com/osterbergsimon/calvin-plugins",
  },
  {
    // The official catalog the Content picker may install from (CLV-45, §6).
    name: "pluginCatalogRepo",
    keys: ["pluginCatalogRepo", "plugin_catalog_repo"],
    defaultValue: "https://github.com/osterbergsimon/calvin-plugins",
  },
];

export const getConfigPayloadValue = (payload, field) => {
  for (const key of field.keys) {
    if (payload?.[key] !== undefined) {
      return { found: true, value: payload[key] };
    }
  }
  return { found: false, value: undefined };
};

export const applyConfigPayload = (payload, refsByName, { useDefaults = false } = {}) => {
  for (const field of CONFIG_FIELD_DEFINITIONS) {
    const targetRef = refsByName[field.name];
    if (!targetRef) continue;

    const { found, value } = getConfigPayloadValue(payload, field);
    if (!found && !useDefaults) continue;

    const rawValue = found ? value : cloneDefault(field.defaultValue);
    targetRef.value = field.parse ? field.parse(rawValue, refsByName) : rawValue;
  }
};
