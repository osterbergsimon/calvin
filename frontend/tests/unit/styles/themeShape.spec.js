// theme_api 3 shape fields (calvin-dugi.1): what a theme may set, the font
// precedence, and the text scale multiplying each screen's own size.
import { describe, it, expect, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { resolveFont, scaleTextSize, themeShape } from "@/styles/themeShape";
import { REGION_CHROME_SCALE, regionChromeVars } from "@/styles/regionChromeScale";
import { applyThemeShape } from "@/composables/useTheme";

const themeCss = readFileSync(resolve(__dirname, "../../../src/styles/theme.css"), "utf-8").replace(
  /\/\*[\s\S]*?\*\//g,
  ""
);
const NONE = { font: null, textScale: null, corners: null };

describe("themeShape", () => {
  it("reads the three fields of a theme_api 3 theme", () => {
    const theme = { theme_api: 3, font: "marquee", text_scale: 1.1, corners: "round" };
    expect(themeShape(theme)).toEqual({ font: "marquee", textScale: 1.1, corners: "round" });
  });

  it("a theme_api 2 theme gets today's font, scale and corners", () => {
    expect(
      themeShape({ theme_api: 2, font: "marquee", text_scale: 1.1, corners: "round" })
    ).toEqual(NONE);
    expect(themeShape({ font: "marquee" })).toEqual(NONE);
    expect(themeShape(null)).toEqual(NONE);
  });

  it("an unselectable theme sets nothing", () => {
    expect(themeShape({ theme_api: 3, font: "marquee", selectable: false })).toEqual(NONE);
  });

  it("drops a value outside the lists, field by field", () => {
    expect(themeShape({ theme_api: 3, font: "comic", text_scale: 1.5, corners: "pill" })).toEqual(
      NONE
    );
    expect(themeShape({ theme_api: 3, text_scale: "1.1" }).textScale).toBeNull();
    expect(themeShape({ theme_api: 3, text_scale: 0.9 }).textScale).toBe(0.9);
    expect(themeShape({ theme_api: 3, text_scale: 1.15 }).textScale).toBe(1.15);
  });
});

describe("font precedence", () => {
  it("the screen's own font wins, then the theme's, then the household's", () => {
    const all = { screenFont: "station", themeFont: "marquee", householdFont: "instrument" };
    expect(resolveFont(all)).toBe("station");
    expect(resolveFont({ ...all, screenFont: null })).toBe("marquee");
    expect(resolveFont({ ...all, screenFont: null, themeFont: null })).toBe("instrument");
    expect(resolveFont({})).toBeNull();
    expect(resolveFont({ screenFont: "bogus", themeFont: "marquee" })).toBe("marquee");
  });
});

describe("text scale x screen size", () => {
  it("multiplies a size and leaves scale 1 untouched", () => {
    expect(scaleTextSize("1.25rem", 1.1)).toBe("1.375rem");
    expect(scaleTextSize("1.0rem", 0.9)).toBe("0.9rem");
    expect(scaleTextSize("1.25rem", 1)).toBe("1.25rem");
    expect(scaleTextSize("1.25rem", undefined)).toBe("1.25rem");
    expect(scaleTextSize("1.25rem", Number.NaN)).toBe("1.25rem");
  });

  it.each(Object.keys(REGION_CHROME_SCALE))(
    "the %s screen size keeps its own size and takes the theme's scale on top",
    size => {
      const base = REGION_CHROME_SCALE[size];
      for (const scale of [0.9, 1, 1.15]) {
        const vars = regionChromeVars(size, scale);
        for (const [property, key] of [
          ["--region-label-fs", "label"],
          ["--region-sublabel-fs", "sublabel"],
          ["--region-content-fs", "content"],
        ]) {
          expect(parseFloat(vars[property])).toBeCloseTo(parseFloat(base[key]) * scale, 4);
        }
        // Control geometry is the screen's: touch targets never shrink.
        expect(vars["--region-rail-h"]).toBe(base.rail);
        expect(vars["--region-glyph-fs"]).toBe(base.glyph);
      }
    }
  );

  it("a larger screen size stays larger under any theme scale", () => {
    const label = (size, scale) => parseFloat(regionChromeVars(size, scale)["--region-label-fs"]);
    expect(label("large", 0.9)).toBeGreaterThan(label("medium", 0.9));
    expect(label("medium", 1.15)).toBeGreaterThan(label("medium", 1));
  });

  it("every type size in theme.css takes the theme's scale", () => {
    const sizes = [...themeCss.matchAll(/\s(--fs-[\w-]+):\s*([^;]+);/g)];
    expect(sizes.length).toBeGreaterThan(10);
    for (const [, name, value] of sizes) {
      expect(value, name).toMatch(/^calc\([\d.]+rem \* var\(--theme-text-scale\)\)$/);
    }
    expect(themeCss).toMatch(/--theme-text-scale:\s*1;/);
  });
});

describe("applyThemeShape", () => {
  const root = document.documentElement;
  const read = property => root.style.getPropertyValue(property);

  beforeEach(() => {
    root.removeAttribute("style");
  });

  it("sets the scale and the corner roles of a theme_api 3 theme", () => {
    applyThemeShape({ theme_api: 3, text_scale: 1.1, corners: "sharp" });
    expect(read("--theme-text-scale")).toBe("1.1");
    expect(read("--radius-control")).toBe("0.125rem");
    expect(read("--radius-card")).toBe("0.25rem");
    expect(read("--radius-panel")).toBe("0.375rem");
  });

  it("clears what the next theme leaves out", () => {
    applyThemeShape({ theme_api: 3, text_scale: 1.1, corners: "round" });
    applyThemeShape({ theme_api: 2, text_scale: 1.1, corners: "round" });
    for (const property of [
      "--theme-text-scale",
      "--radius-control",
      "--radius-card",
      "--radius-panel",
    ]) {
      expect(read(property), property).toBe("");
    }
  });
});
