/**
 * calvin-eo7n: in a SelectPill list the keyboard row and the chosen row used
 * --bg-2, which is #ffffff in the light Calvin theme, the same as the panel, so
 * neither could be seen; forced colours drops a background altogether.
 *
 * Contract: both rows take the --row-tint role token (a wash of the accent that
 * differs from the panel), the keyboard row adds a ring and the chosen row a
 * bar so the two read apart and neither relies on colour alone, and forced
 * colours gets system colours. The wash alone cannot reach 3:1 against the
 * panel in a light theme, so the marks are what carries the row; they must clear
 * 3:1 on the panel and on the wash, in every built-in theme and mode.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { mount } from "@vue/test-utils";
import { nextTick } from "vue";
import SelectPill from "@/components/ui/SelectPill.vue";
import { palettes, parse, contrast, mix, THEME_CSS } from "../../styles/contrast";

const SOURCE = readFileSync(
  resolve(__dirname, "../../../../src/components/ui/SelectPill.vue"),
  "utf-8"
);
const STYLE = SOURCE.slice(SOURCE.indexOf("<style"));
const FORCED = STYLE.slice(STYLE.indexOf("@media (forced-colors: active)"));

/** The declaration block that follows a selector list in the style block. */
const rule = selector => {
  const at = STYLE.indexOf(selector);
  if (at < 0) return "";
  return STYLE.slice(STYLE.indexOf("{", at), STYLE.indexOf("}", at));
};

const OPTIONS = ["Belgium", "Canada", "Denmark", "Finland"].map(v => ({ value: v, label: v }));

describe("SelectPill rows: classes", () => {
  it("marks the chosen row and the keyboard row apart", async () => {
    const wrapper = mount(SelectPill, {
      props: { modelValue: "Canada", options: OPTIONS, searchable: true },
      attachTo: document.body,
    });
    await wrapper.get("button.pill").trigger("click");
    await nextTick();
    const rows = () => [...document.body.querySelectorAll(".pill__opt")];
    expect(rows()[1].classList.contains("pill__opt--active")).toBe(true);
    expect(rows()[1].getAttribute("aria-selected")).toBe("true");

    document.body
      .querySelector(".pill__search-input")
      .dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    await nextTick();
    expect(rows()[2].classList.contains("pill__opt--active")).toBe(true);
    expect(rows()[2].getAttribute("aria-selected")).toBe("false");
    expect(rows()[1].classList.contains("pill__opt--active")).toBe(false);
    expect(rows()[1].getAttribute("aria-selected")).toBe("true");
    wrapper.unmount();
  });
});

describe("SelectPill rows: styles", () => {
  it("--row-tint is a role token that is declared on :root and .dark", () => {
    expect(THEME_CSS).toMatch(
      /:root,\s*\.dark\s*\{[^}]*--row-tint:\s*color-mix\(in srgb, var\(--focus\) \d+%, var\(--bg-1\)\);/
    );
  });

  it("the keyboard row and the chosen row use the tint, never the panel's own colour", () => {
    expect(rule(".pill__opt--active")).toContain("var(--row-tint)");
    expect(STYLE).not.toMatch(/\.pill__opt[^{]*\{[^}]*background:\s*var\(--bg-[12]\)/);
    expect(STYLE).toMatch(/\.pill__opt\[aria-selected="true"\]/);
  });

  it("the keyboard row has a ring and the chosen row a bar, so they differ", () => {
    expect(STYLE).toMatch(/\.pill__opt--active\s*\{[^}]*inset 0 0 0 2px var\(--focus-ring\)/);
    expect(STYLE).toMatch(
      /\.pill__opt\[aria-selected="true"\]\s*\{[^}]*inset \d+px 0 0 var\(--focus-ring\)/
    );
  });

  it("forced colours marks both rows with system colours", () => {
    expect(FORCED.startsWith("@media (forced-colors: active)")).toBe(true);
    expect(FORCED).toContain(".pill__opt--active");
    expect(FORCED).toContain('.pill__opt[aria-selected="true"]');
    expect(FORCED).toContain("Highlight");
    expect(FORCED).toContain("HighlightText");
    expect(FORCED).toMatch(/outline:\s*2px solid/);
  });

  // The wash is forced to Canvas, so hover needs a line of its own, weaker than
  // the keyboard row's and written before it.
  it("forced colours outlines a hovered row, below the keyboard row's outline", () => {
    const hover = FORCED.match(
      /\.pill__opt:where\(:hover\)\s*\{\s*outline:\s*1px dashed CanvasText;\s*outline-offset:\s*-2px;/
    );
    expect(hover).not.toBeNull();
    expect(hover.index).toBeLessThan(FORCED.indexOf(".pill__opt--active"));
  });
});

describe("SelectPill rows: hover wash", () => {
  const HOVER =
    /\.pill__opt:where\(:hover\)\s*\{\s*background:\s*color-mix\(in srgb, var\(--ink\) (\d+)%, var\(--bg-1\)\);/;
  const share = Number(STYLE.match(HOVER)?.[1]) / 100;
  const tintShare =
    Number(THEME_CSS.match(/--row-tint:\s*color-mix\(in srgb, var\(--focus\) (\d+)%/)?.[1]) / 100;

  it("is ink over the panel, so it carries no accent, and ships no gallery hook", () => {
    // The palette cases below model the formula with the share read here: this
    // fails first if the rule no longer matches. a11y/select-pill-rows.spec.js
    // reads the painted colours.
    expect(share, "the hover rule matched").toBeGreaterThan(0);
    expect(SOURCE).not.toContain("data-hover");
  });

  for (const { id, mode, vars } of palettes()) {
    it(`${id} ${mode}: shows on the panel, fainter than the row tint`, () => {
      const panel = parse(vars["bg-1"]);
      const hover = contrast(mix(parse(vars.ink), panel, share), panel);
      const tint = contrast(mix(parse(vars.focus), panel, tintShare), panel);
      expect(hover, "hover on panel").toBeGreaterThanOrEqual(1.1);
      expect(hover, "hover below tint").toBeLessThan(tint);
    });
  }
});

describe("SelectPill rows: contrast", () => {
  const share =
    Number(THEME_CSS.match(/--row-tint:\s*color-mix\(in srgb, var\(--focus\) (\d+)%/)?.[1]) / 100;

  for (const { id, mode, vars } of palettes()) {
    it(`${id} ${mode}: text 4.5:1 on the wash, marks 3:1 on the panel and the wash`, () => {
      expect(share).toBeGreaterThan(0);
      const panel = parse(vars["bg-1"]);
      const wash = mix(parse(vars.focus), panel, share);
      // --focus-ring: color-mix(in srgb, var(--focus) 75%, var(--ink))
      const ring = mix(parse(vars.focus), parse(vars.ink), 0.75);
      expect(contrast(parse(vars.ink), wash), "ink on wash").toBeGreaterThanOrEqual(4.5);
      expect(contrast(ring, panel), "mark on panel").toBeGreaterThanOrEqual(3);
      expect(contrast(ring, wash), "mark on wash").toBeGreaterThanOrEqual(3);
    });
  }
});
