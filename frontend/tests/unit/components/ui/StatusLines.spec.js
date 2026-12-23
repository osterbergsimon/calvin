// calvin-mki7: a screen reader often skips a role="status" that mounts together
// with its text, so a status line's region is in the page before it has any.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { mount } from "@vue/test-utils";
import InlineNote from "@/components/ui/InlineNote.vue";
import DefaultEditNote from "@/components/settings/shared/DefaultEditNote.vue";
import ScreenNameSection from "@/components/settings/categories/screens/ScreenNameSection.vue";

const SRC = resolve(__dirname, "../../../../src");
const read = file => readFileSync(resolve(SRC, file), "utf-8");

const CALL_SITES = [
  "components/settings/categories/SecuritySettings.vue",
  "components/settings/categories/security/AdminAccessSection.vue",
  "components/settings/shared/DefaultEditNote.vue",
  "components/plugins/overlays/EmbedOverlay.vue",
  "components/settings/tabs/content/PhotoUpload.vue",
  "components/settings/categories/screens/ScreenPairingForm.vue",
  "components/settings/categories/ThisBrowserSettings.vue",
  "components/settings/categories/DefaultScreenSettings.vue",
  ...[
    "Behaviour",
    "Controls",
    "Display",
    "Effects",
    "Look",
    "Name",
    "Pages",
    "Pairing",
    "Power",
    "Remote",
    "Remove",
    "Touch",
  ].map(name => `components/settings/categories/screens/Screen${name}Section.vue`),
];

describe("status lines", () => {
  it("InlineNote keeps an empty region until its text arrives, then fills it", async () => {
    const w = mount(InlineNote, {
      props: { status: true, show: false, tone: "err" },
      slots: { default: "Not saved." },
    });
    const region = w.element;
    expect(w.attributes("role")).toBe("status");
    expect(w.classes()).toContain("status-region--empty");
    expect(region.textContent).toBe("");
    await w.setProps({ show: true });
    expect(w.element).toBe(region);
    expect(w.classes()).not.toContain("status-region--empty");
    expect(w.text()).toBe("Not saved.");
    expect(w.find(".inline-note__icon").exists()).toBe(true);
  });

  it("InlineNote without status is a plain note", () => {
    const w = mount(InlineNote, { slots: { default: "Hint." } });
    expect(w.attributes("role")).toBeUndefined();
    expect(w.classes()).not.toContain("status-region--empty");
    expect(w.text()).toBe("Hint.");
  });

  it("the Default row's note has its region before there is anything to say", async () => {
    const w = mount(DefaultEditNote, { props: { note: null, setting: "orientation" } });
    const region = w.element;
    expect(w.attributes("role")).toBe("status");
    expect(region.textContent).toBe("");
    expect(w.find("button").exists()).toBe(false);
    await w.setProps({ note: { key: "orientation", names: ["Hall"] } });
    expect(w.element).toBe(region);
    expect(w.text()).toContain("Hall");
  });

  it("a screen section has its region before the note arrives", async () => {
    const w = mount(ScreenNameSection, {
      props: {
        kiosk: { id: "hall", name: "Hall" },
        overrides: {},
        note: { text: "" },
        save: () => {},
      },
    });
    const region = w.find('[role="status"]');
    expect(region.exists()).toBe(true);
    await w.setProps({ note: { text: "Saved.", tone: "ok" } });
    expect(w.find('[role="status"]').element).toBe(region.element);
    expect(region.text()).toBe("Saved.");
  });

  // One shared way: no call site writes its own role, and none mounts the
  // region together with its text.
  it.each(CALL_SITES)("%s uses the shared status line", file => {
    // A countdown with aria-live="off" is kept silent on purpose.
    const template = read(file).split("<script")[0].replaceAll('role="status" aria-live="off"', "");
    expect(template).not.toContain('role="status"');
    expect(template).toMatch(/<StatusRegion|<InlineNote\s(?:[^>]*?\s)?status\s/);
  });

  // The dividers between rows are drawn by adjacency, and an empty region sits
  // between two rows.
  it.each(["SettingRow", "SettingRowStack"])("%s keeps its divider across one", name => {
    const source = read(`components/settings/shell/${name}.vue`);
    const selectors = source
      .slice(source.indexOf("<style"))
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/<style[^>]*>/, "")
      .split("{")
      .flatMap(part => part.split("}").pop().split(","))
      .map(selector => selector.trim())
      .filter(selector => selector.includes("+"));
    const root = document.createElement("div");
    const next = name === "SettingRow" ? "setting-row" : "setting-row-stack";
    root.innerHTML = `<div class="setting-row"></div><p class="status-region--empty"></p><div class="${next}"></div>`;
    expect(selectors.some(selector => root.lastElementChild.matches(selector))).toBe(true);
  });
});
