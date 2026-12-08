import {
  mdiCogOutline,
  mdiLockOutline,
  mdiMonitor,
  mdiPackageVariantClosed,
  mdiPowerPlugOutline,
  mdiViewDashboardOutline,
} from "@mdi/js";

export const SETTINGS_CATEGORY_STORAGE_KEY = "settings_active_category";

export const defaultSettingsCategoryId = "content";

export const settingsCategories = [
  {
    id: "content",
    label: "Content",
    icon: mdiPackageVariantClosed,
    subtitle: "Calendars · photos · web pages",
  },
  {
    id: "dashboard",
    label: "Dashboard",
    icon: mdiViewDashboardOutline,
    subtitle: "Pages · clock bar",
  },
  {
    id: "screens",
    label: "Screens",
    icon: mdiMonitor,
    subtitle: "Pages · rotation · power · touch",
  },
  { id: "plugins", label: "Plugins", icon: mdiPowerPlugOutline, subtitle: "Install · manage" },
  {
    id: "maintenance",
    label: "System",
    icon: mdiCogOutline,
    subtitle: "Updates · backup · diagnostics",
  },
  {
    id: "security",
    label: "Security",
    icon: mdiLockOutline,
    subtitle: "Admin password · API keys · allowed sites",
  },
];

// Long categories become a list of their sections on a phone, each section a
// page of its own (?section=<id>, useSettingsPhoneNav.js). Short categories
// (Dashboard, Plugins, Security) stay one page. Screens lists the sections of
// a screen's page itself.
export const phoneSectionPages = {
  content: [
    { id: "content-calendars", label: "Calendars", meta: "Add and edit calendars" },
    {
      id: "content-calendar-display",
      label: "Calendar basics",
      meta: "Week start, weekend days, holidays, time format",
    },
    { id: "content-photos", label: "Photos", meta: "Photo sources, guest uploads" },
    { id: "content-services", label: "Web pages & apps", meta: "Pages and apps on the dashboard" },
  ],
  maintenance: [
    { id: "maintenance-updates", label: "Updates", meta: "Install Calvin updates" },
    { id: "device-hardware", label: "Versions & status" },
    { id: "maintenance-system", label: "Restart", meta: "Restart the server or its screen" },
    { id: "maintenance-backup", label: "Backup", meta: "Download a backup" },
    { id: "maintenance-restore", label: "Restore", meta: "Restore from a backup file" },
    { id: "maintenance-auto-backup", label: "Automatic backups" },
    { id: "maintenance-advanced", label: "Advanced", meta: "Logs and diagnostics" },
  ],
};

// A retired category still resolves, so a stored session value or an old link
// never falls back to the default. Clock Bar is now part of Dashboard; Kiosks
// and Screen & keyboard are now one Screens category.
export const settingsCategoryAliases = {
  "clock-bar": "dashboard",
  device: "screens",
  kiosks: "screens",
};

export const settingsDestinations = [
  {
    // The Default screen (Default-is-a-screen §7): old "All screens" words are
    // gone from the UI, but people still search for them.
    id: "screens-default",
    label: "Default screen settings",
    path: "Screens / Default",
    category: "screens",
    section: "layout",
    keywords: ["all screens", "default", "shared", "new screens", "browsers", "screens"],
  },
  {
    id: "dashboard-layout",
    label: "Display: orientation and sizes",
    path: "Screens / Default · Display",
    category: "screens",
    section: "layout",
    keywords: [
      "display",
      "orientation",
      "flip",
      "rotation",
      "landscape",
      "portrait",
      "dashboard size",
      "settings text size",
      "text size",
      "ui size",
      "size",
    ],
  },
  {
    // Per screen only (a kiosk), so there is no Default row for it.
    id: "screen-faster-switching",
    label: "Faster page switching",
    path: "Screens / this screen · Display",
    category: "screens",
    section: "screen-display",
    keywords: [
      "faster page switching",
      "page switching",
      "switch pages",
      "pages ready",
      "keep pages ready",
      "slow screen",
      "slow",
      "speed",
      "performance",
      "pi",
      "display",
    ],
  },
  {
    id: "dashboard-regions",
    label: "Pages and regions",
    path: "Dashboard / Pages & regions",
    category: "dashboard",
    tabKey: "settings_tab_dashboard",
    tab: "regions",
    keywords: [
      "screens",
      "regions",
      "layout",
      "split",
      "multi-screen",
      "dashboard",
      "display",
      "primary region",
      "activate screen",
    ],
  },
  {
    // Look moved from Dashboard › Appearance (settings-scope §7 item 6). The
    // old id and words stay, so a search from habit and an old deep link still
    // land; Themes themselves are still installed in Plugins.
    id: "dashboard-ui",
    label: "Look: theme, light or dark and font",
    path: "Screens / Default · Look",
    category: "screens",
    section: "screen-look",
    keywords: [
      "ui",
      "display",
      "look",
      "theme",
      "appearance",
      "typeface",
      "font",
      "dark mode",
      "light or dark",
      "dark hours",
      "selected theme",
      "theme picker",
      "dashboard",
    ],
  },
  {
    // Moved from Dashboard › Controls (settings-scope §7 item 4). The old id
    // and words stay so a search from habit, and an old deep link, still land.
    id: "dashboard-kiosk",
    label: "Controls",
    path: "Screens / Default · Controls",
    category: "screens",
    section: "screen-controls",
    keywords: [
      "dashboard",
      "dashboard controls",
      "kiosk",
      "wall",
      "controls",
      "hide controls",
      "keep clock bar",
      "tap anywhere",
      "show-controls corner",
      "hot corner",
      "reveal corner",
      "corner visibility",
      "corner size",
      "hold for",
    ],
  },
  {
    // The per-screen half of the old Dashboard › Focus & remote. The button
    // labels went on to Remote & keys with the rest of the remote.
    id: "dashboard-kiosk-focus",
    label: "Effects and focus light",
    path: "Screens / Default · Effects & focus",
    category: "screens",
    section: "screen-effects",
    keywords: [
      "dashboard",
      "dashboard focus",
      "focus",
      "focus light",
      "spotlight",
      "dim",
      "dim other regions",
      "controls",
      "hot corner",
      "effects",
    ],
  },
  {
    // Photo frame, Loading light and Layout used to live under Dashboard ›
    // Focus & remote; their old words still find them in their new home (§4).
    id: "screen-behaviour",
    label: "Photo time, photo frame, loading light and layout",
    path: "Screens / Default · Behaviour",
    category: "screens",
    section: "device-behaviour",
    keywords: [
      "behaviour",
      "behavior",
      "photo frame",
      "photo-frame",
      "photo slideshow",
      "show each photo for",
      "photo time",
      "rotation interval",
      "next photo",
      "start after",
      "photos from",
      "loading light",
      "loading",
      "comet",
      "pulse",
      "spinner",
      "layout",
      "layout mode",
      "desktop layout",
      "phone layout",
    ],
  },
  {
    // One destination for the one clock bar section. The old ids
    // (clock-bar-appearance / -layout / -items) stay as aliases so an old
    // search word or deep link still lands here (§5).
    id: "clock-bar",
    label: "Clock bar",
    path: "Dashboard / Clock bar",
    category: "dashboard",
    tabKey: "settings_tab_dashboard",
    tab: "clock",
    keywords: [
      "clock",
      "clock bar",
      "status bar",
      "date",
      "seconds",
      "weather",
      "font",
      "logo",
      "position",
      "appearance",
      "layout",
      "two lines",
      "clock bar items",
      "tiles",
      "items",
      "components",
      "plugins",
      "plugin tiles",
      "weather tile",
      "size",
    ],
  },
  {
    id: "content-calendars",
    label: "Calendar sources and refresh",
    path: "Content / Calendars",
    category: "content",
    tabKey: "settings_tab_content_sources",
    tab: "calendars",
    keywords: ["calendar", "ical", "google", "source", "refresh", "content sources"],
  },
  {
    id: "content-calendar-display",
    label: "Calendar basics",
    path: "Content / Calendar basics",
    category: "content",
    tabKey: "settings_tab_content_sources",
    tab: "calendar-display",
    keywords: ["calendar", "week start", "weekend", "time format", "content sources"],
  },
  {
    id: "content-holidays",
    label: "Holidays",
    path: "Content / Calendar basics",
    category: "content",
    tabKey: "settings_tab_content_sources",
    tab: "calendar-display",
    keywords: ["holidays", "public holidays", "red days", "bank holidays", "country", "region"],
  },
  {
    id: "content-photos",
    label: "Shuffle photos",
    path: "Content / Photos",
    category: "content",
    tabKey: "settings_tab_content_sources",
    tab: "photos",
    keywords: ["photos", "shuffle", "random", "order", "content sources"],
  },
  {
    id: "content-images",
    label: "Photo sources",
    path: "Content / Photos",
    category: "content",
    tabKey: "settings_tab_content_sources",
    tab: "images",
    keywords: [
      "image",
      "photos",
      "upload",
      "add",
      "ordering",
      "sources",
      "plugins",
      "content sources",
    ],
  },
  {
    id: "content-services",
    label: "Web pages and apps",
    path: "Content / Web pages & apps",
    category: "content",
    tabKey: "settings_tab_content_sources",
    tab: "content-services",
    keywords: ["services", "web services", "web pages", "apps", "ordering", "content sources"],
  },
  {
    // Clock bar info joined the clock bar in Dashboard; the id is kept so
    // links from Plugins and the clock bar editor still land.
    id: "content-clock-bar",
    label: "Clock bar info",
    path: "Dashboard / Clock bar info",
    category: "dashboard",
    section: "content-clock-bar",
    keywords: ["clock bar", "status bar", "weather", "tile", "clock bar info", "content sources"],
  },
  {
    id: "plugins",
    label: "Install and manage plugins",
    path: "Plugins",
    category: "plugins",
    keywords: ["plugins", "install", "github", "zip", "themes", "instances"],
  },
  {
    id: "plugins-install",
    label: "Install add-ons",
    path: "Plugins / Install",
    category: "plugins",
    section: "plugins-install",
    keywords: ["plugins", "install", "catalog", "calvin catalog", "add-ons", "github", "zip"],
  },
  {
    id: "plugins-installed",
    label: "Installed add-ons",
    path: "Plugins / Installed",
    category: "plugins",
    section: "plugins-installed",
    keywords: ["plugins", "installed", "updates", "uninstall", "settings", "add-ons"],
  },
  {
    id: "plugins-services",
    label: "Add a web page",
    path: "Content / Web pages & services",
    category: "content",
    tabKey: "settings_tab_content_sources",
    tab: "content-services",
    keywords: ["services", "web services", "web page", "iframe", "add", "url", "content sources"],
  },
  {
    id: "kiosks",
    label: "Add and manage screens",
    path: "Screens",
    category: "screens",
    section: "screens-list",
    keywords: [
      "kiosk",
      "kiosks",
      "screen",
      "screens",
      "add screen",
      "install",
      "raspberry pi",
      "device",
      "qr",
    ],
  },
  {
    id: "kiosks-software",
    label: "Update kiosk software",
    path: "Screens / Kiosk software",
    category: "screens",
    section: "screens-list",
    keywords: ["kiosk", "agent", "update", "software", "version", "bundle", "fleet"],
  },
  {
    id: "device-power",
    label: "Screen on/off and idle",
    path: "Screens / Default · Power",
    category: "screens",
    section: "device-power",
    keywords: [
      "screen power",
      "schedule",
      "always on",
      "external",
      "home automation",
      "homey",
      "home assistant",
      "power",
      "display",
      "daily schedule",
      "timeout",
      "screen",
      "brightness",
      "dim",
      "ramp",
      "ddc",
      "display check",
      "under-voltage",
      "brown out",
      "power supply",
      "wake",
    ],
  },
  {
    id: "device-keyboard",
    label: "On-screen keyboard and layout",
    path: "Screens / Default · Touch & keyboard",
    category: "screens",
    section: "device-keyboard",
    // "language" stays a search keyword only: people who think of keyboard
    // layouts as languages still find it, but the setting is a layout.
    keywords: [
      "keyboard",
      "on-screen",
      "typing",
      "osk",
      "layout",
      "keyboard layout",
      "touchscreen",
      "touch",
      "language",
      "svenska",
      "åäö",
      "hardware keyboard",
      "physical keyboard",
      "turn off keyboard",
      "show it",
    ],
  },
  {
    // The button-press label is the screen's own setting: on a kiosk this
    // opens that screen's Remote & keys section, never Default's household
    // value (an override there would be a no-op).
    id: "screen-remote",
    label: "Show button presses and label size",
    path: "Screens / A screen · Remote & keys",
    category: "screens",
    section: "device-remote",
    keywords: [
      "key-press",
      "key press",
      "show button presses",
      "button presses",
      "label size",
      "keyboard feedback",
    ],
  },
  {
    // The shared half of Remote & keys: Hide label after, the bindings and the
    // reboot keys are the same on every screen, so they live on Default.
    id: "device-notifications",
    label: "Remote, button bindings and reboot keys",
    path: "Screens / Default · Remote & keys",
    category: "screens",
    section: "device-remote",
    keywords: [
      "notifications",
      "hide label after",
      "auto-hide",
      "mode indicator",
      "remote",
      "remote buttons",
      "buttons",
      "button bindings",
      "mappings",
      "shortcuts",
      "focus & remote",
    ],
  },
  {
    id: "device-reboot",
    label: "Reboot button combo",
    path: "Screens / Default · Remote & keys",
    category: "screens",
    section: "device-remote",
    keywords: ["reboot", "restart", "combo", "keys"],
  },
  {
    id: "device-hardware",
    label: "Hardware and version status",
    path: "System / Versions & status",
    category: "maintenance",
    tabKey: "settings_tab_maintenance",
    tab: "hardware",
    keywords: ["hardware", "device", "version", "versions", "status", "backend", "frontend"],
  },
  {
    id: "security-admin",
    label: "Admin access",
    path: "Security / Admin access",
    category: "security",
    tabKey: "settings_tab_security",
    tab: "admin",
    keywords: ["password", "sign out", "admin", "lock", "admin password", "security"],
  },
  {
    id: "security-api-keys",
    label: "API keys",
    path: "Security / API keys",
    category: "security",
    tabKey: "settings_tab_security",
    tab: "api-keys",
    keywords: ["api", "api key", "token", "bearer", "home assistant", "script", "automation"],
  },
  {
    id: "maintenance-updates",
    label: "Software updates",
    path: "System / Updates",
    category: "maintenance",
    tabKey: "settings_tab_maintenance",
    tab: "updates",
    keywords: ["updates", "git", "maintenance", "kiosk update", "agent"],
  },
  {
    id: "maintenance-backup",
    label: "Backup and restore",
    path: "System / Backup & restore",
    category: "maintenance",
    tabKey: "settings_tab_maintenance",
    tab: "backup",
    keywords: [
      "backup",
      "restore",
      "export",
      "import",
      "migrate",
      "seed",
      "copy settings",
      "maintenance",
    ],
  },
  {
    // Installer-facing rows that live behind the closed Advanced disclosure.
    // Search is the intended way in: a hit opens the section (§4).
    id: "maintenance-diagnostics",
    label: "Advanced: update source, logging and change checking",
    path: "System / Advanced",
    category: "maintenance",
    tabKey: "settings_tab_maintenance",
    tab: "diagnostics",
    keywords: [
      "advanced",
      "diagnostics",
      "debug",
      "logs",
      "console",
      "console logging",
      "log level",
      "polling",
      "config polling",
      "check for setting changes",
      "repository",
      "branch",
      "git",
      "maintenance",
    ],
  },
];

// Old destination ids keep working: a saved link or a search habit lands on the
// section that replaced them.
const SETTINGS_DESTINATION_ALIASES = {
  "clock-bar-appearance": "clock-bar",
  "clock-bar-layout": "clock-bar",
  "clock-bar-items": "clock-bar",
};

export const normalizeSettingsCategoryId = categoryId => {
  if (typeof categoryId !== "string") return null;
  const resolved = settingsCategoryAliases[categoryId] ?? categoryId;
  return settingsCategories.some(category => category.id === resolved) ? resolved : null;
};

export const isKnownSettingsCategory = categoryId =>
  normalizeSettingsCategoryId(categoryId) !== null;

export const getSettingDestinationById = destinationId => {
  const resolved = SETTINGS_DESTINATION_ALIASES[destinationId] ?? destinationId;
  return settingsDestinations.find(destination => destination.id === resolved);
};

export const getSettingsDestinationSearchText = destination =>
  [destination.label, destination.path, ...(destination.keywords || [])].join(" ").toLowerCase();

export const filterSettingsDestinations = (query, limit = 8) => {
  const normalizedQuery = query.trim().toLowerCase();
  if (!normalizedQuery) return [];

  return settingsDestinations
    .filter(destination => getSettingsDestinationSearchText(destination).includes(normalizedQuery))
    .slice(0, limit);
};
