// Corner presets (theme_api 3, calvin-dugi.1): `soft` is today's corners, and
// every preset stays inside the limits the 800x480 layout and the clock bar
// fit rule assume. The limits are read from the code, not restated.
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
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

// Design review M4: a preset sets three roles, so every surface must take its
// radius from a role (or a role derived from one), never from the primitive
// scale, or Sharp and Round come out mixed.
const PRIMITIVE = /var\(--radius-(?:xs|sm|md|lg|xl|2xl)\)/;
const BASE_ROLES = ["--radius-control", "--radius-card", "--radius-panel"];
const DERIVED_ROLES = ["--radius-inset", "--radius-field", "--radius-field-inset"];

const walk = dir =>
  readdirSync(dir).flatMap(name => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return walk(path);
    return /\.(vue|css)$/.test(name) ? [relative(SRC, path)] : [];
  });

// "calc(var(--radius-control) * 0.75)" -> 0.75
const factor = name => {
  const match = new RegExp(
    `\\s${name}:\\s*calc\\(var\\(--radius-control\\) \\* ([\\d.]+)\\);`
  ).exec(themeCss);
  if (!match) throw new Error(`${name} is not derived from --radius-control in theme.css`);
  return Number(match[1]);
};

describe("every surface follows the corner preset (design M4)", () => {
  it("no component or stylesheet uses the primitive radius scale", () => {
    const offenders = [];
    for (const file of walk(SRC)) {
      if (file === "styles/theme.css") continue;
      readFileSync(resolve(SRC, file), "utf-8")
        .split("\n")
        .forEach((line, i) => {
          if (PRIMITIVE.test(line)) offenders.push(`${file}:${i + 1}: ${line.trim()}`);
        });
    }
    expect(offenders).toEqual([]);
  });

  it("in theme.css only the three preset roles alias a primitive", () => {
    const aliases = themeCss
      .split("\n")
      .filter(line => PRIMITIVE.test(line))
      .map(line => /^\s*(--[\w-]+):/.exec(line)?.[1]);
    expect(aliases.sort()).toEqual([...BASE_ROLES].sort());
  });

  it("the derived roles keep soft pixel-identical: 6, 11 and 10px", () => {
    const control = token("--radius-control");
    expect(control * factor("--radius-inset")).toBe(token("--radius-xs"));
    expect(control * factor("--radius-field")).toBe(token("--radius-lg"));
    expect(control * factor("--radius-field-inset")).toBe(token("--radius-md"));
  });

  it.each(DERIVED_ROLES)("%s is sharper under sharp and rounder under round", role => {
    const at = id => toPx(CORNER_PRESETS[id].control) * factor(role);
    expect(at("sharp")).toBeLessThan(at("soft"));
    expect(at("round")).toBeGreaterThan(at("soft"));
  });

  it.each(Object.keys(CORNER_PRESETS))(
    "%s nests: a field's inner corner is inside the field",
    id => {
      const control = toPx(CORNER_PRESETS[id].control);
      expect(control * factor("--radius-field-inset")).toBeLessThan(
        control * factor("--radius-field")
      );
      expect(control * factor("--radius-inset")).toBeLessThan(control);
    }
  );

  it("the tag and the region frame follow the roles", () => {
    expect(themeCss).toMatch(/\s--tag-radius:\s*var\(--radius-control\);/);
    expect(themeCss).toMatch(/\s--radius-frame:\s*var\(--radius-inset\);/);
  });
});
