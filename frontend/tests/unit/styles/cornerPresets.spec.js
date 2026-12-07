// Corner presets (theme_api 3, calvin-dugi.1): `soft` is today's corners, and
// every preset stays inside the limits the 800x480 layout and the clock bar
// fit rule assume. The limits are read from the code, not restated.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  CORNER_LIMITS_PX,
  CORNER_PRESETS,
  DEFAULT_CORNERS,
  cornerVars,
  isCornerPreset,
} from "@/styles/cornerPresets";
import { REGION_CHROME_SCALE } from "@/styles/regionChromeScale";

const SRC = resolve(__dirname, "../../../src");
const themeCss = readFileSync(resolve(SRC, "styles/theme.css"), "utf-8");
const chipVue = readFileSync(resolve(SRC, "components/ClockBarChip.vue"), "utf-8");

const ROOT_PX = 16;
const toPx = value => {
  const match = /^([\d.]+)(rem|px)$/.exec(value);
  if (!match) throw new Error(`not a length: ${value}`);
  return Number(match[1]) * (match[2] === "rem" ? ROOT_PX : 1);
};
// Resolve a theme.css token through var() aliases to a length in px.
const token = name => {
  const match = new RegExp(`\\s${name}:\\s*([^;]+);`).exec(themeCss);
  if (!match) throw new Error(`no ${name} in theme.css`);
  const value = match[1].trim();
  const alias = /^var\((--[\w-]+)\)$/.exec(value);
  return alias ? token(alias[1]) : toPx(value);
};

describe("corner presets", () => {
  it("offers sharp, soft and round, soft by default", () => {
    expect(Object.keys(CORNER_PRESETS)).toEqual(["sharp", "soft", "round"]);
    expect(DEFAULT_CORNERS).toBe("soft");
    expect(isCornerPreset("round")).toBe(true);
    expect(isCornerPreset("pill")).toBe(false);
  });

  it("soft is exactly theme.css's radius roles, so it changes nothing", () => {
    const soft = CORNER_PRESETS.soft;
    expect(toPx(soft.control)).toBe(token("--radius-control"));
    expect(toPx(soft.card)).toBe(token("--radius-card"));
    expect(toPx(soft.panel)).toBe(token("--radius-panel"));
  });

  it("the limits come from the layout they protect", () => {
    const smallestRail = Math.min(...Object.values(REGION_CHROME_SCALE).map(t => toPx(t.rail)));
    const chipHeight = toPx(/min-height:\s*([\d.]+rem)/.exec(chipVue)[1]);
    expect(CORNER_LIMITS_PX.control).toBe(Math.floor(Math.min(smallestRail, chipHeight) / 2));
    expect(CORNER_LIMITS_PX.card).toBe(token("--gap-4"));
    expect(CORNER_LIMITS_PX.panel).toBe(token("--gap-5"));
  });

  it.each(Object.keys(CORNER_PRESETS))("%s stays within the fit limits", id => {
    const preset = CORNER_PRESETS[id];
    for (const role of ["control", "card", "panel"]) {
      expect(toPx(preset[role])).toBeLessThanOrEqual(CORNER_LIMITS_PX[role]);
    }
    // Rounder surfaces stay rounder than what sits inside them.
    expect(toPx(preset.control)).toBeLessThanOrEqual(toPx(preset.card));
    expect(toPx(preset.card)).toBeLessThanOrEqual(toPx(preset.panel));
  });

  it("sharp and round really differ from soft", () => {
    for (const role of ["control", "card", "panel"]) {
      expect(toPx(CORNER_PRESETS.sharp[role])).toBeLessThan(toPx(CORNER_PRESETS.soft[role]));
      expect(toPx(CORNER_PRESETS.round[role])).toBeGreaterThan(toPx(CORNER_PRESETS.soft[role]));
    }
  });

  it("sets only the three radius roles, and nothing for an unknown id", () => {
    expect(cornerVars("round")).toEqual({
      "--radius-control": "0.625rem",
      "--radius-card": "1rem",
      "--radius-panel": "1.25rem",
    });
    expect(cornerVars("pill")).toEqual({});
    expect(cornerVars(null)).toEqual({});
  });
});
