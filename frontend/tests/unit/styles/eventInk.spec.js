/**
 * Calendar chip ink contract (CLV-530).
 *
 * A chip is painted in the calendar's own colour and `getEventInk` picks
 * `--on-event-ink` or `--on-event-ink-dark` for it. The pair that choice makes
 * must clear 4.5:1 for every colour the app ships (the `--event-N` tokens of
 * every built-in theme and mode, and the picker's "More colours"), and for any
 * hex a person typed or already saved.
 */
import { describe, it, expect, beforeEach } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { useEventHelpers } from "../../../src/composables/useEventHelpers";
import { MORE_COLOURS } from "../../../src/utils/themePalettes";
import { THEME_CSS, contrast, over, palettes, parse } from "./contrast";

const token = name => THEME_CSS.match(new RegExp(`${name}:\\s*(#[0-9a-fA-F]{3,8});`))[1];
const INKS = {
  "var(--on-event-ink)": parse(token("--on-event-ink")),
  "var(--on-event-ink-dark)": parse(token("--on-event-ink-dark")),
};

const SHIPPED = [
  ...MORE_COLOURS.map(({ name, hex }) => ({ name: `More colours: ${name}`, hex })),
  ...palettes().flatMap(({ id, mode, vars }) =>
    Array.from({ length: 8 }, (_, i) => ({
      name: `${id} ${mode}: --event-${i + 1}`,
      hex: vars[`event-${i + 1}`],
    }))
  ),
];

describe("calendar chip ink", () => {
  let getEventInk;

  beforeEach(() => {
    setActivePinia(createPinia());
    ({ getEventInk } = useEventHelpers());
  });

  const inkOn = hex => INKS[getEventInk({ color: hex })];
  const textRatio = hex => contrast(inkOn(hex), parse(hex));

  it.each(SHIPPED)("$name ($hex) keeps the text at 4.5:1", ({ hex }) => {
    expect(textRatio(hex)).toBeGreaterThanOrEqual(4.5);
  });

  // The continuation arrow is the one glyph still drawn at 0.7.
  it.each(SHIPPED)("$name ($hex) keeps the continuation arrow at 3:1", ({ hex }) => {
    const fill = parse(hex);
    expect(contrast(over(inkOn(hex), 0.7, fill), fill)).toBeGreaterThanOrEqual(3);
  });

  it("keeps the text at 4.5:1 on any custom or saved colour", () => {
    // Every channel in steps of 3 (0 to 255): 636,056 colours.
    let worst = { ratio: Infinity, hex: "" };
    const byte = value => value.toString(16).padStart(2, "0");
    for (let r = 0; r < 256; r += 3) {
      for (let g = 0; g < 256; g += 3) {
        for (let b = 0; b < 256; b += 3) {
          const hex = `#${byte(r)}${byte(g)}${byte(b)}`;
          const ratio = textRatio(hex);
          if (ratio < worst.ratio) worst = { ratio, hex };
        }
      }
    }
    expect(worst.ratio, worst.hex).toBeGreaterThanOrEqual(4.5);
  });
});
