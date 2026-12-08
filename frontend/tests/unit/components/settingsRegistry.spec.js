import { describe, expect, it } from "vitest";
import { mdiMonitor } from "@mdi/js";
import {
  defaultSettingsCategoryId,
  filterSettingsDestinations,
  getSettingDestinationById,
  isKnownSettingsCategory,
  normalizeSettingsCategoryId,
  settingsCategories,
  settingsDestinations,
} from "@/components/settings/settingsRegistry";

describe("settings registry", () => {
  it("defines the six settings categories in rail order", () => {
    expect(settingsCategories.map(category => category.id)).toEqual([
      "content",
      "dashboard",
      "screens",
      "plugins",
      "maintenance",
      "security",
    ]);
    expect(settingsCategories.map(category => category.label)).toEqual([
      "Content",
      "Dashboard",
      "Screens",
      "Plugins",
      "System",
      "Security",
    ]);
    expect(settingsCategories.find(category => category.id === "screens")).toMatchObject({
      icon: mdiMonitor,
      subtitle: "Pages · rotation · power · touch",
    });
    expect(defaultSettingsCategoryId).toBe("content");
  });

  it("resolves the Plugins deep links the Content picker sends", () => {
    // "Get more in Plugins ›" and "See details in Plugins ›" both navigate with
    // ?setting=plugins-install; without a destination they opened no category.
    expect(getSettingDestinationById("plugins-install")).toMatchObject({
      category: "plugins",
      section: "plugins-install",
    });
    expect(getSettingDestinationById("plugins-installed")).toMatchObject({
      category: "plugins",
      section: "plugins-installed",
    });
  });

  it("keeps the destination ids stable", () => {
    expect(settingsDestinations.map(destination => destination.id)).toEqual([
      "screens-default",
      "dashboard-layout",
      "screen-faster-switching",
      "dashboard-regions",
      "dashboard-ui",
      "dashboard-kiosk",
      "dashboard-kiosk-focus",
      "screen-behaviour",
      "clock-bar",
      "content-calendars",
      "content-calendar-display",
      "content-holidays",
      "content-photos",
      "content-images",
      "content-services",
      "content-clock-bar",
      "plugins",
      "plugins-install",
      "plugins-installed",
      "plugins-services",
      "kiosks",
      "kiosks-software",
      "device-power",
      "device-keyboard",
      "screen-remote",
      "device-notifications",
      "device-reboot",
      "device-hardware",
      "security-admin",
      "security-api-keys",
      "maintenance-updates",
      "maintenance-backup",
      "maintenance-diagnostics",
    ]);
  });

  it("points every destination at a live category", () => {
    const categoryIds = new Set(settingsCategories.map(category => category.id));
    for (const destination of settingsDestinations) {
      expect(categoryIds.has(destination.category), destination.id).toBe(true);
      expect(destination.category).not.toBe("clock-bar");
      expect(destination.category).not.toBe("device");
      expect(destination.category).not.toBe("kiosks");
    }
  });

  it("validates category ids and resolves the retired category aliases", () => {
    expect(isKnownSettingsCategory("screens")).toBe(true);
    expect(isKnownSettingsCategory("dashboard")).toBe(true);
    expect(isKnownSettingsCategory("content")).toBe(true);
    expect(isKnownSettingsCategory("clock-bar")).toBe(true);
    // Deep links and phone QR codes from before the merge still resolve.
    expect(isKnownSettingsCategory("device")).toBe(true);
    expect(isKnownSettingsCategory("kiosks")).toBe(true);
    expect(normalizeSettingsCategoryId("clock-bar")).toBe("dashboard");
    expect(normalizeSettingsCategoryId("device")).toBe("screens");
    expect(normalizeSettingsCategoryId("kiosks")).toBe("screens");
    expect(normalizeSettingsCategoryId("content")).toBe("content");
    expect(normalizeSettingsCategoryId("missing")).toBeNull();
    expect(isKnownSettingsCategory(null)).toBe(false);
  });

  it("finds the Default page with the old All-screens words", () => {
    const byId = getSettingDestinationById("screens-default");
    expect(byId).toMatchObject({
      category: "screens",
      section: "layout",
      path: "Screens / Default",
    });
    expect(byId.keywords).toEqual(expect.arrayContaining(["all screens", "default", "shared"]));
    expect(filterSettingsDestinations("all screens")).toContainEqual(
      expect.objectContaining({ id: "screens-default" })
    );
  });

  it("moves destinations to their new categories", () => {
    expect(getSettingDestinationById("dashboard-layout")).toMatchObject({
      category: "screens",
      section: "layout",
      path: "Screens / Default · Display",
    });
    // Look moved from Dashboard › Appearance to Screens (§7 item 6); the old
    // deep link and words still land on the new section.
    expect(getSettingDestinationById("dashboard-ui")).toMatchObject({
      category: "screens",
      section: "screen-look",
      path: "Screens / Default · Look",
    });
    expect(getSettingDestinationById("dashboard-regions")).toMatchObject({
      category: "dashboard",
      path: "Dashboard / Pages & regions",
    });
    expect(getSettingDestinationById("clock-bar-appearance")).toMatchObject({
      id: "clock-bar",
      category: "dashboard",
      tab: "clock",
      tabKey: "settings_tab_dashboard",
      path: "Dashboard / Clock bar",
    });
    expect(getSettingDestinationById("clock-bar-items")).toMatchObject({
      id: "clock-bar",
      category: "dashboard",
      tab: "clock",
      tabKey: "settings_tab_dashboard",
      path: "Dashboard / Clock bar",
    });
    expect(getSettingDestinationById("clock-bar-layout")).toMatchObject({
      id: "clock-bar",
      category: "dashboard",
      tab: "clock",
    });
    expect(getSettingDestinationById("device-hardware")).toMatchObject({
      category: "maintenance",
      tab: "hardware",
      tabKey: "settings_tab_maintenance",
      path: "System / Versions & status",
    });
    // The whole remote is one Screens section, the reboot keys included.
    expect(getSettingDestinationById("device-notifications")).toMatchObject({
      category: "screens",
      section: "device-remote",
      path: "Screens / Default · Remote & keys",
    });
    expect(getSettingDestinationById("device-reboot")).toMatchObject({
      category: "screens",
      section: "device-remote",
    });
    // Clock bar info sits with the clock bar; its old id still resolves.
    expect(getSettingDestinationById("content-clock-bar")).toMatchObject({
      category: "dashboard",
      section: "content-clock-bar",
      path: "Dashboard / Clock bar info",
    });
    // The per-screen Controls and Effects & focus groups moved to Screens.
    expect(getSettingDestinationById("dashboard-kiosk")).toMatchObject({
      category: "screens",
      section: "screen-controls",
      path: "Screens / Default · Controls",
    });
    expect(getSettingDestinationById("dashboard-kiosk-focus")).toMatchObject({
      category: "screens",
      section: "screen-effects",
      path: "Screens / Default · Effects & focus",
    });
    expect(getSettingDestinationById("device-power")).toMatchObject({
      category: "screens",
      section: "device-power",
      path: "Screens / Default · Power",
    });
    expect(getSettingDestinationById("device-reboot")).toMatchObject({
      category: "screens",
      section: "device-remote",
      path: "Screens / Default · Remote & keys",
    });
    expect(getSettingDestinationById("device-keyboard")).toMatchObject({
      category: "screens",
      section: "device-keyboard",
      path: "Screens / Default · Touch & keyboard",
    });
  });

  it("finds Look with the old appearance, theme, dark mode and font words", () => {
    for (const word of ["appearance", "theme", "dark mode", "font", "typeface"]) {
      expect(
        filterSettingsDestinations(word).map(item => item.id),
        word
      ).toContain("dashboard-ui");
    }
    expect(filterSettingsDestinations("dashboard size").map(item => item.id)).toContain(
      "dashboard-layout"
    );
    expect(filterSettingsDestinations("settings text size").map(item => item.id)).toContain(
      "dashboard-layout"
    );
  });

  it("finds the moved Controls and Effects rows with their old words", () => {
    for (const word of ["controls", "hot corner", "hide controls", "dashboard"]) {
      expect(
        filterSettingsDestinations(word).map(item => item.id),
        word
      ).toContain("dashboard-kiosk");
    }
    for (const word of ["focus", "focus light", "dim", "dashboard", "controls"]) {
      expect(
        filterSettingsDestinations(word).map(item => item.id),
        word
      ).toContain("dashboard-kiosk-focus");
    }
    // Hide label after belongs to the shared half of Remote & keys.
    expect(filterSettingsDestinations("hide label after").map(item => item.id)).toContain(
      "device-notifications"
    );
  });

  it("sends the per-screen label words to the screen's own Remote & keys rows", () => {
    // The button-press label and its size are overrides on a kiosk. Landing on
    // Default's household row made the edit a no-op (review finding).
    expect(getSettingDestinationById("screen-remote")).toMatchObject({
      category: "screens",
      section: "device-remote",
      path: "Screens / A screen · Remote & keys",
    });
    for (const word of ["show button presses", "button presses", "label size"]) {
      expect(
        filterSettingsDestinations(word).map(item => item.id),
        word
      ).toEqual(["screen-remote"]);
    }
    // "key-press" stays a per-screen word, so it finds only that destination.
    expect(filterSettingsDestinations("key-press").map(item => item.id)).toEqual(["screen-remote"]);
    // "mode indicator" is the old name of Hide label after, a shared row.
    expect(filterSettingsDestinations("mode indicator").map(item => item.id)).toEqual([
      "device-notifications",
    ]);
    // The shared rows keep their own destination.
    expect(filterSettingsDestinations("hide label after").map(item => item.id)).toEqual([
      "device-notifications",
    ]);
    expect(filterSettingsDestinations("button bindings").map(item => item.id)).toEqual([
      "device-notifications",
    ]);
  });

  it("points the moved behaviour rows at Screens while the old words still find them", () => {
    expect(getSettingDestinationById("screen-behaviour")).toMatchObject({
      category: "screens",
      section: "device-behaviour",
      path: "Screens / Default · Behaviour",
    });
    for (const word of ["photo frame", "loading light", "layout"]) {
      expect(filterSettingsDestinations(word).map(item => item.id)).toContain("screen-behaviour");
    }
    // The old label words still find the renamed rows (§4 copy).
    expect(filterSettingsDestinations("show it").map(item => item.id)).toContain("device-keyboard");
    expect(filterSettingsDestinations("daily schedule").map(item => item.id)).toContain(
      "device-power"
    );
  });

  it("resolves Add a web page to Content / Web pages & apps", () => {
    expect(getSettingDestinationById("plugins-services")).toMatchObject({
      category: "content",
      tab: "content-services",
      tabKey: "settings_tab_content_sources",
      label: "Add a web page",
    });
  });

  it("searches labels, paths, and keywords under the new names", () => {
    expect(filterSettingsDestinations("seconds").map(item => item.id)).toEqual(["clock-bar"]);
    expect(filterSettingsDestinations("tiles").map(item => item.id)).toEqual(["clock-bar"]);
    expect(filterSettingsDestinations("two lines").map(item => item.id)).toEqual(["clock-bar"]);
    // "github" is a plugin-install word; the update source now lives in Advanced.
    expect(filterSettingsDestinations("github").map(item => item.id)).toContain("plugins");

    // Old names still find their new home.
    expect(filterSettingsDestinations("clock bar").map(item => item.id)).toContain("clock-bar");
    expect(filterSettingsDestinations("display").map(item => item.id)).toContain(
      "dashboard-layout"
    );
    expect(filterSettingsDestinations("maintenance").map(item => item.id)).toContain(
      "maintenance-updates"
    );
    expect(filterSettingsDestinations("notifications").map(item => item.id)).toContain(
      "device-notifications"
    );
    expect(filterSettingsDestinations("touchscreen").map(item => item.id)).toContain(
      "device-keyboard"
    );
    expect(filterSettingsDestinations("content sources").map(item => item.id)).toContain(
      "content-services"
    );
    expect(filterSettingsDestinations("weather").map(item => item.id)).toContain(
      "content-clock-bar"
    );
    // The old category words still find a screen setting.
    expect(filterSettingsDestinations("kiosk").map(item => item.id)).toContain("kiosks");
  });

  it("resolves kiosk software to the Screens category and list section", () => {
    expect(getSettingDestinationById("kiosks-software")).toMatchObject({
      label: "Update kiosk software",
      path: "Screens / Kiosk software",
      category: "screens",
      section: "screens-list",
    });
    expect(filterSettingsDestinations("fleet").map(item => item.id)).toContain("kiosks-software");
    expect(filterSettingsDestinations("kiosk update").map(item => item.id)).toContain(
      "maintenance-updates"
    );
  });

  it("finds the Holidays setting under Calendar basics (calvin-xlyk)", () => {
    for (const word of ["holidays", "red days", "bank holidays"]) {
      expect(filterSettingsDestinations(word).map(item => item.id)).toContain("content-holidays");
    }
  });

  it("limits search results", () => {
    expect(filterSettingsDestinations("display", 2)).toHaveLength(2);
  });
});
