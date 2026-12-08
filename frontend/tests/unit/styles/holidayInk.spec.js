/**
 * Holiday ink (calvin-xlyk): the day number and name stay readable on every
 * surface a holiday can sit on, in each built-in theme and mode.
 */
import { describe, it, expect } from "vitest";
import { palettes, parse, contrast, mix, THEME_CSS } from "./contrast";

describe("holiday ink", () => {
  it("is declared wherever the error ink is, so dark follows", () => {
    const count = pattern => THEME_CSS.match(pattern).length;
    expect(count(/--holiday-ink: var\(--err-text\);/g)).toBe(count(/--err-text:/g));
  });

  for (const { id, mode, vars } of palettes()) {
    it(`${id} ${mode} clears 4.5:1 on a plain, weekend and today cell`, () => {
      const base = parse(vars["bg-1"]);
      const surfaces = {
        plain: base,
        weekend: mix(parse(vars.ink), base, 0.02),
        today: mix(parse(vars.focus), base, 0.12),
      };
      for (const [name, surface] of Object.entries(surfaces)) {
        expect(contrast(parse(vars["err-text"]), surface), name).toBeGreaterThanOrEqual(4.5);
      }
    });
  }
});
