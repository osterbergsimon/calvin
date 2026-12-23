/**
 * Unit tests for the shell-native PluginCard (calvin-svo, CLV-44).
 * Plugins is about the add-ons themselves: a card counts its sources and links
 * to Content instead of listing them (§3.3).
 */

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { mount } from "@vue/test-utils";
import PluginCard from "@/components/settings/specialized/PluginCard.vue";

const STUBS = {
  PluginFieldRenderer: true,
  PluginActions: true,
  PluginSections: true,
};

const normalized = text => text.replace(/\s+/g, " ").trim();

const mountCard = (plugin, instances = [], extra = {}) =>
  mount(PluginCard, {
    props: { plugin, instances, ...extra },
    global: { stubs: STUBS },
  });

const service = (over = {}) => ({
  id: "svc",
  name: "Mealie",
  type: "service",
  enabled: true,
  _installed: true,
  ...over,
});

describe("PluginCard source count", () => {
  it("says the add-on is turned off and how many sources it hides", () => {
    const w = mountCard(service({ enabled: false }), [{ id: "a", running: true }]);
    expect(w.find(".pc-summary").text()).toBe("Turned off · 1 source");
    expect(w.find(".pc-dot").exists()).toBe(false);
  });

  it("links a used add-on to its sources in Content", async () => {
    const w = mountCard(service(), [{ id: "a" }, { id: "b" }]);
    const link = w.find(".pc-summary .pc-link");
    expect(link.text()).toBe("Used by 2 sources");
    await link.trigger("click");
    expect(w.emitted("used-by")?.[0]).toEqual(["svc"]);
  });

  it("counts calendar providers as sources too", () => {
    const cal = { id: "ical", name: "iCal", type: "calendar", enabled: true, _installed: true };
    const w = mountCard(cal, [{ id: "a" }, { id: "b" }]);
    expect(w.find(".pc-summary").text()).toBe("Used by 2 sources");
  });

  it("invites the first source when none exist", async () => {
    const w = mountCard(service(), []);
    expect(normalized(w.find(".pc-summary").text())).toBe("Not used yet · Add a source");
    await w.find(".pc-summary .pc-link").trigger("click");
    expect(w.emitted("add-source")?.[0]).toEqual(["svc"]);
  });

  it("says a theme is chosen in Screens › Look", async () => {
    const w = mountCard({ id: "ocean", name: "Ocean", type: "theme", enabled: true });
    expect(normalized(w.find(".pc-summary").text())).toBe("Choose it in Screens › Look");
    await w.find(".pc-summary .pc-link").trigger("click");
    expect(w.emitted("open-appearance")?.length).toBe(1);
  });

  it("says a theme that needs an update cannot be chosen yet", async () => {
    const w = mountCard({
      id: "midnight",
      name: "Midnight",
      type: "theme",
      enabled: true,
      selectable: false,
    });
    expect(normalized(w.find(".pc-summary").text())).toBe(
      "Needs an update to work with this Calvin."
    );
    expect(w.find(".pc-summary .pc-link").exists()).toBe(false);
    expect(w.emitted("open-appearance")).toBeUndefined();
  });

  it("says a background add-on has no sources", () => {
    const w = mountCard({ id: "imap", name: "IMAP", type: "backend", enabled: true });
    expect(w.find(".pc-summary").text()).toBe("Works in the background. No sources to add.");
  });

  it("never lists the sources themselves", () => {
    const w = mountCard(service(), [{ id: "a", name: "Family albums", running: true }]);
    expect(w.text()).not.toContain("Family albums");
  });
});

describe("PluginCard controls", () => {
  it("emits toggle-enabled from the switch", () => {
    const w = mountCard(service(), []);
    w.findComponent({ name: "ToggleSwitch" }).vm.$emit("update:modelValue", false);
    expect(w.emitted("toggle-enabled")?.[0]).toEqual(["svc", false]);
  });

  it("hides the Settings disclosure when the plugin is disabled", () => {
    const w = mountCard(service({ enabled: false, common_config_schema: { x: {} } }), []);
    expect(w.find("[aria-expanded]").exists()).toBe(false);
  });

  it("shows the Settings disclosure when the add-on has plugin-level settings", () => {
    const w = mountCard(service({ common_config_schema: { api_key: { type: "string" } } }), []);
    expect(w.find("[aria-expanded]").exists()).toBe(true);
  });

  it("offers Uninstall only for installed plugins", () => {
    const installed = mountCard(service({ _installed: true }), []);
    expect(installed.find(".pc-btn--danger").exists()).toBe(true);
    const builtin = mountCard(service({ _installed: false }), []);
    expect(builtin.find(".pc-btn--danger").exists()).toBe(false);
  });
});

describe("PluginCard update (§3.3)", () => {
  it("offers Update when the catalog has a newer version", async () => {
    const w = mountCard(service({ version: "1.0.0" }), [], { latestVersion: "2.0.0" });
    const button = w.find(".pc-btn--update");
    expect(button.exists()).toBe(true);
    expect(button.text()).toBe("Update to v2.0.0");

    await button.trigger("click");
    expect(w.emitted("update")?.[0]).toEqual(["svc"]);
  });

  it("compares versions as semver, not as strings", () => {
    expect(
      mountCard(service({ version: "1.9.0" }), [], { latestVersion: "1.10.0" })
        .find(".pc-btn--update")
        .exists()
    ).toBe(true);
    expect(
      mountCard(service({ version: "1.10.0" }), [], { latestVersion: "1.9.0" })
        .find(".pc-btn--update")
        .exists()
    ).toBe(false);
  });

  it("does not offer Update for the same version", () => {
    const w = mountCard(service({ version: "1.0.0" }), [], { latestVersion: "1.0.0" });
    expect(w.find(".pc-btn--update").exists()).toBe(false);
  });

  it("shows progress while the update installs", () => {
    const w = mountCard(service({ version: "1.0.0" }), [], {
      latestVersion: "2.0.0",
      updating: true,
    });
    const button = w.find(".pc-btn--update");
    expect(button.text()).toBe("Updating…");
    expect(button.attributes("disabled")).toBeDefined();
  });
});

describe("PluginCard and the required Calvin version (calvin-nzhd.1)", () => {
  const blocked = { version: "2.2.0", requires: ">=0.1.0-rc.4", updateHelps: true };
  const off = (over = {}) =>
    service({
      enabled: false,
      version: "2.2.0",
      needs_calvin: { requires: ">=0.1.0-rc.4", update_helps: true },
      ...over,
    });

  it("says a newer version needs a newer Calvin and offers no update", async () => {
    const w = mountCard(service({ version: "2.1.0" }), [], { blockedUpdate: blocked });

    expect(normalized(w.find(".pc-note").text())).toContain(
      "Version 2.2.0 needs a newer Calvin (0.1.0-rc.4 or later)."
    );
    expect(w.find(".pc-btn--update").exists()).toBe(false);
    await w.find(".pc-updates-link").trigger("click");
    expect(w.emitted("open-updates")).toHaveLength(1);
  });

  it("says why the add-on is off, keeps Uninstall and drops the switch", () => {
    const w = mountCard(off(), [{ id: "a" }]);

    expect(w.find(".pc-note").classes()).toContain("inline-note--warn");
    expect(normalized(w.find(".pc-note").text())).toContain(
      "Off until Calvin is updated. This version needs Calvin 0.1.0-rc.4 or later. Its sources are kept."
    );
    expect(w.find(".pc-updates-link").text()).toBe("Update Calvin");
    expect(w.findComponent({ name: "ToggleSwitch" }).exists()).toBe(false);
    expect(w.find(".pc-btn--danger").exists()).toBe(true);
    expect(w.find(".pc-summary").exists()).toBe(false);
    // Dimming the card would take the warning below 4.5:1.
    expect(w.find(".pc-card--off").exists()).toBe(false);
  });

  it("does not offer Update Calvin when a newer Calvin is not the answer", () => {
    const w = mountCard(off({ needs_calvin: { requires: "<0.1.0", update_helps: false } }));

    expect(normalized(w.find(".pc-note").text())).toBe(
      "Off. Needs a Calvin older than 0.1.0. Its sources are kept."
    );
    expect(w.find(".pc-updates-link").exists()).toBe(false);
  });

  it("shows any other load error with what went wrong", () => {
    const w = mountCard(service({ enabled: false, load_error: "RuntimeError: broken" }));

    expect(w.find(".pc-note").classes()).toContain("inline-note--err");
    expect(normalized(w.find(".pc-note").text())).toContain(
      "Couldn't start, so it's off. Its sources are kept."
    );
    expect(w.find("details").text()).toContain("RuntimeError: broken");
    expect(w.findComponent({ name: "ToggleSwitch" }).exists()).toBe(false);
  });
});

describe("PluginCard turned off", () => {
  it("dims the row's text through ListRow, never the card with its switch", () => {
    const w = mountCard(service({ enabled: false }));
    expect(w.find(".list-row").classes()).toContain("list-row--disabled");
    const style = readFileSync(
      resolve(__dirname, "../../../src/components/settings/specialized/PluginCard.vue"),
      "utf-8"
    );
    expect(style).not.toMatch(/\.pc-card--off\s*\{[^}]*opacity/);
  });

  it("leaves a turned-on card's row alone", () => {
    expect(mountCard(service()).find(".list-row--disabled").exists()).toBe(false);
  });
});
