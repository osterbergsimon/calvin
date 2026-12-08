import { describe, expect, it } from "vitest";
import fixtures from "../../../../backend/tests/fixtures/theme_contract_cases.json";
import builtins from "../../../../backend/data/themes/builtin.json";
import {
  PAIR_KEYS,
  checkPalette,
  contrastRatio,
  parseColour,
  readableInks,
  readableShade,
  withPairs,
} from "@/utils/themeContrast";
import { draftFrom } from "@/utils/themeDraft";

// The server's errors name keys (ink, ok-ink, ok-text); the editor names the
// colour to change and what it fails against.
const serverKeys = failures =>
  [
    ...new Set(
      failures
        .filter(f => f.on !== "page" && f.on !== "ring")
        .filter(f => f.on !== "controls" || f.text.startsWith("ink"))
        .map(f => {
          if (f.on === "controls") return f.text;
          if (f.key.startsWith("ink")) return f.key;
          return f.on === "fill" ? `${f.key}-ink` : `${f.key}-text`;
        })
    ),
  ].sort();

describe("themeContrast mirrors theme_contract.py", () => {
  it.each(fixtures.cases)("$name", ({ change, errors, pairs }) => {
    const palette = { ...fixtures.base, ...change };
    expect(serverKeys(checkPalette(palette))).toEqual(errors);
    const full = withPairs(palette);
    expect(Object.fromEntries(PAIR_KEYS.map(key => [key, full[key]]))).toEqual(pairs);
  });
});

describe("the editor's guard", () => {
  it("passes Calvin and every built-in theme in both modes, so none opens as faint", () => {
    for (const theme of [null, ...Object.values(builtins)]) {
      const draft = draftFrom(theme);
      const check = palette => checkPalette(readableInks(palette));
      expect([theme?.name, check(draft.light), check(draft.dark)]).toEqual([theme?.name, [], []]);
    }
  });

  it("flags quiet text below 4.5:1 and offers a shade that passes", () => {
    const palette = { ...draftFrom(null).light, "ink-3": "#c0c4c8" };
    expect(checkPalette(palette)).toContainEqual({ key: "ink-3", on: "cards" });
    const shade = readableShade(palette, "ink-3");
    expect(checkPalette({ ...palette, "ink-3": shade })).toEqual([]);
  });

  it("flags Controls that text cannot be read on, and can fix it", () => {
    const palette = { ...draftFrom(null).light, "bg-2": "#1b242b" };
    expect(checkPalette(readableInks(palette))).toContainEqual({
      key: "bg-2",
      on: "controls",
      text: "ink",
    });
    const shade = readableShade(palette, "bg-2");
    expect(checkPalette(readableInks({ ...palette, "bg-2": shade }))).toEqual([]);
  });

  it("deepens tone text that would be faint on Controls", () => {
    const palette = { ...draftFrom(null).light, "bg-2": "#d4d4d4", "ink-3": "#454d54" };
    palette["ink-2"] = "#3d464d";
    const full = withPairs(readableInks(palette));
    for (const tone of ["focus", "ok", "warn", "err"]) {
      const ratio = contrastRatio(parseColour(full[`${tone}-text`]).rgb, [212, 212, 212]);
      expect(ratio, tone).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("flags an accent whose focus ring would not show", () => {
    const palette = { ...draftFrom(null).light, focus: "#ffffff" };
    expect(checkPalette(palette)).toContainEqual({ key: "focus", on: "ring" });
  });
});
