import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { mount } from "@vue/test-utils";
import IconButton from "@/components/ui/IconButton.vue";

const SOURCE = readFileSync(
  resolve(__dirname, "../../../../src/components/ui/IconButton.vue"),
  "utf-8"
);
const STYLE = SOURCE.slice(SOURCE.indexOf("<style"), SOURCE.indexOf("</style>"));

describe("IconButton", () => {
  it("renders a <button type=button> with the label as aria-label", () => {
    const w = mount(IconButton, { props: { label: "Close" } });
    expect(w.element.tagName).toBe("BUTTON");
    expect(w.attributes("type")).toBe("button");
    expect(w.attributes("aria-label")).toBe("Close");
  });

  it("applies default variant/size/shape classes", () => {
    const w = mount(IconButton, { props: { label: "x" } });
    expect(w.classes()).toEqual(
      expect.arrayContaining(["icon-btn", "icon-btn--default", "icon-btn--sm", "icon-btn--square"])
    );
    expect(w.classes()).not.toContain("icon-btn--active");
  });

  it("applies requested variant/size/shape and the active modifier", () => {
    const w = mount(IconButton, {
      props: { label: "Fullscreen", variant: "primary", size: "lg", shape: "circle", active: true },
    });
    expect(w.classes()).toEqual(
      expect.arrayContaining([
        "icon-btn--primary",
        "icon-btn--lg",
        "icon-btn--circle",
        "icon-btn--active",
      ])
    );
  });

  // calvin-sg4y: the lit colour was the only sign that a setting was changed.
  it("says an active button is changed in its accessible name", async () => {
    const w = mount(IconButton, { props: { label: "View options", active: true } });
    expect(w.attributes("aria-label")).toBe("View options (changed)");
    await w.setProps({ active: false });
    expect(w.attributes("aria-label")).toBe("View options");
  });

  // A pause button is lit while paused; its label already says what a press does.
  it("stays lit and adds nothing when the active words are empty", () => {
    const w = mount(IconButton, {
      props: { label: "Play slideshow", active: true, activeSuffix: "" },
    });
    expect(w.classes()).toContain("icon-btn--active");
    expect(w.attributes("aria-label")).toBe("Play slideshow");
  });

  it("forwards native click", async () => {
    const onClick = vi.fn();
    const w = mount(IconButton, { props: { label: "x" }, attrs: { onClick } });
    await w.trigger("click");
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("reflects disabled on the native button", () => {
    const w = mount(IconButton, { props: { label: "x", disabled: true } });
    expect(w.attributes("disabled")).toBeDefined();
  });

  it("renders default-slot content", () => {
    const w = mount(IconButton, {
      props: { label: "Close" },
      slots: { default: "<svg data-test='glyph'></svg>" },
    });
    expect(w.find("[data-test='glyph']").exists()).toBe(true);
  });

  it("draws an @mdi/js icon at the button's type size", () => {
    const w = mount(IconButton, {
      props: { label: "Next", icon: "M0 0h24v24H0z" },
    });
    const glyph = w.find("svg.icon-btn__glyph");
    expect(glyph.exists()).toBe(true);
    expect(glyph.find("path").attributes("d")).toBe("M0 0h24v24H0z");
    expect(w.text()).toBe("");
  });

  it("accepts the custom size escape-hatch (consumer drives --icon-size/--icon-font)", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const w = mount(IconButton, { props: { label: "Next", size: "custom" } });
    expect(w.classes()).toContain("icon-btn--custom");
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it("passes aria-* through to the button", () => {
    const w = mount(IconButton, {
      props: { label: "More" },
      attrs: { "aria-expanded": "true", "aria-haspopup": "menu" },
    });
    expect(w.attributes("aria-expanded")).toBe("true");
    expect(w.attributes("aria-haspopup")).toBe("menu");
  });

  it("gives the small box a centred --touch-target hit area", () => {
    // The visible sm box stays 28px; a transparent ::before brings the
    // tappable area up to 44x44 (the kiosk browser has no touch adjustment).
    expect(STYLE).toMatch(/\.icon-btn\s*\{[^}]*position:\s*relative/s);
    expect(STYLE).toMatch(/\.icon-btn::before\s*\{[^}]*max\(100%,\s*var\(--touch-target\)\)/s);
    expect(STYLE).toMatch(/\.icon-btn::before\s*\{[^}]*top:\s*50%/s);
    expect(STYLE).toMatch(/\.icon-btn::before\s*\{[^}]*left:\s*50%/s);
    expect(STYLE).toMatch(/\.icon-btn::before\s*\{[^}]*translate\(-50%,\s*-50%\)/s);
  });
});
