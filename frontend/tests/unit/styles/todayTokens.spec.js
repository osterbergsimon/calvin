/**
 * The "today" role tokens (calvin-phkx) must reproduce the calendar's look:
 * the accent as the edge, and 12% of it over --bg-1 as the tint.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { THEMES, THEME_CSS, parse, mix } from "./contrast";

describe("today tokens", () => {
  it("derives the defaults from the accent", () => {
    expect(THEME_CSS).toContain("--today-edge: var(--focus);");
    expect(THEME_CSS).toContain("--today-tint: color-mix(in srgb, var(--focus) 12%, var(--bg-1));");
  });

  for (const [id, theme] of Object.entries(THEMES)) {
    for (const mode of ["variables", "dark_mode"]) {
      it(`${id} ${mode} declares the same mark`, () => {
        const palette = theme[mode];
        expect(palette["today-edge"]).toBe(palette.focus);
        expect(parse(palette["today-tint"])).toEqual(
          mix(parse(palette.focus), parse(palette["bg-1"]), 0.12)
        );
      });
    }
  }

  it("is what the calendar draws today with", () => {
    const calendar = readFileSync(
      resolve(__dirname, "../../../src/components/CalendarView.vue"),
      "utf-8"
    );
    const rules = [...calendar.matchAll(/\.calendar-day\.today[^{]*\{([^}]*)\}/g)]
      .map(match => match[1])
      .join("");
    expect(rules).not.toContain("var(--focus)");
    expect(rules).toContain("var(--today-edge)");
    expect(rules).toContain("var(--today-tint)");
  });
});
