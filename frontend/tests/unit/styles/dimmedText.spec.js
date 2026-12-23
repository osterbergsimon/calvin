/**
 * Text in a row or tab that is off, and in a selected row, measured as the
 * browser composites it: a faded colour is blended over the surface behind it
 * before the ratio is taken (calvin-ycu0, calvin-ibd0).
 */
import { describe, expect, it } from "vitest";
import { contrast, mix, over, palettes, parse, percentage, todayTint } from "./contrast";
import { sfc } from "./sfc";

const row = sfc("ui/ListRow.vue");
const tabs = sfc("ui/Tabs.vue");
const card = sfc("settings/specialized/PluginCard.vue");
const calendar = sfc("CalendarView.vue");

const DIMMED = ".tabs__tab.is-dimmed:not(.is-active)";
const DIMMED_QUIET = `${DIMMED}:not(:hover)`;

/** `var(--x)`, or ink faded by a percentage token, as [token, alpha]. */
const resolveColour = value => {
  const faded = value.match(
    /color-mix\(in srgb, var\(--([\w-]+)\) var\((--[\w-]+)\), transparent\)/
  );
  if (faded) return [faded[1], percentage(faded[2])];
  return [value.match(/^var\(--([\w-]+)\)$/)[1], 1];
};

/** An off row must have no rule that fades its body: the second line lives there. */
const bodyAlpha = () => (row.style.includes(".list-row--disabled .list-row__body") ? 0.5 : 1);

const offName = () => resolveColour(row.colour(".list-row--disabled .list-row__name"));

/** A row's own surface: at rest, under a pointer. */
const rowSurfaces = vars => {
  const panel = parse(vars["bg-2"]);
  return { rest: panel, hover: mix(parse(vars.ink), panel, 0.04) };
};

const selectedSurface = vars => {
  const share = row.value(".list-row--selected", "background").match(/var\(--focus\) (\d+)%/)[1];
  return mix(parse(vars.focus), parse(vars["bg-2"]), share / 100);
};

const reads = (vars, token, alpha, surface, label) =>
  expect(contrast(over(parse(vars[token]), alpha, surface), surface), label).toBeGreaterThanOrEqual(
    4.5
  );

describe.each(palettes())("$id $mode", ({ vars }) => {
  it("an off row's second line reads", () => {
    for (const [state, surface] of Object.entries(rowSurfaces(vars))) {
      reads(vars, "ink-2", bodyAlpha(), surface, state);
    }
  });

  it("an off plugin card's version reads", () => {
    const [token] = resolveColour(card.colour(".pc-ver"));
    for (const [state, surface] of Object.entries(rowSurfaces(vars))) {
      reads(vars, token, bodyAlpha(), surface, state);
    }
  });

  it("an off row's name reads, dimmed", () => {
    const [token, alpha] = offName();
    expect(alpha).toBeLessThan(1);
    for (const [state, surface] of Object.entries(rowSurfaces(vars))) {
      reads(vars, token, alpha, surface, state);
    }
  });

  it.each(["ink-2", "ok-text", "warn-text", "err-text"])("--%s reads in a selected row", token =>
    reads(vars, token, 1, selectedSurface(vars))
  );

  it("a dimmed tab's name is quieter than an ordinary tab's, and reads", () => {
    const [token, alpha] = resolveColour(tabs.colour(DIMMED_QUIET));
    const [ordinary] = resolveColour(tabs.colour(".tabs__tab"));
    expect(token).toBe("ink-3");
    expect(alpha).toBe(1);
    for (const key of ["bg-0", "bg-1", "bg-2"]) {
      const surface = parse(vars[key]);
      reads(vars, token, alpha, surface, `name on ${key}`);
      expect(contrast(parse(vars[token]), surface), `against ordinary on ${key}`).toBeLessThan(
        contrast(parse(vars[ordinary]), surface)
      );
    }
  });

  it("a dimmed tab's warn meta reads", () => {
    const warnShare = tabs.colour(".tabs__meta--warn").match(/var\(--warn\) (\d+)%/)[1] / 100;
    const warn = mix(parse(vars.warn), parse(vars.ink), warnShare);
    for (const key of ["bg-0", "bg-1", "bg-2"]) {
      const surface = parse(vars[key]);
      expect(contrast(warn, surface), `warn meta on ${key}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('the "+N more" button reads in a day cell and on today', () => {
    const selector = ".event-overflow-indicator";
    const [text] = resolveColour(calendar.colour(selector));
    const [fill] = resolveColour(calendar.value(selector, "background"));
    const opacity = Number(calendar.value(selector, "opacity") ?? 1);
    // Element opacity blends the button's text and its fill with what is behind.
    for (const [state, behind] of Object.entries({
      cell: parse(vars["bg-1"]),
      today: todayTint(vars),
    })) {
      const ink = over(parse(vars[text]), opacity, behind);
      const paper = over(parse(vars[fill]), opacity, behind);
      expect(contrast(ink, paper), state).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe("dimmed and selected states", () => {
  it("never fades a dimmed tab", () => {
    const dimmed = tabs.rules.filter(rule => rule.selector.includes("is-dimmed"));
    expect(dimmed.length).toBeGreaterThan(0);
    for (const { selector, body } of dimmed) {
      expect(body, selector).not.toMatch(/opacity|transparent/);
    }
  });

  it("leaves a selected dimmed tab its weight and ink, and lets hover raise the name", () => {
    // Every rule that restyles a dimmed tab steps aside for the selected one...
    for (const { selector } of tabs.rules.filter(rule => rule.selector.includes("is-dimmed"))) {
      expect(selector).toContain(":not(.is-active)");
    }
    // ...and the quiet ink for the hovered one, which then takes the hover ink.
    expect(tabs.value(DIMMED, "font-weight")).toBe("var(--weight-body)");
    expect(tabs.value(DIMMED, "color")).toBeUndefined();
    expect(tabs.colour(".tabs__tab:hover:not(:disabled)")).toBe("var(--ink)");
  });

  it("keeps a selected row's tint under a pointer", () => {
    expect(row.value(".list-row--selected:hover", "background")).toBe(
      row.value(".list-row--selected", "background")
    );
  });
});
