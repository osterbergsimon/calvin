/**
 * Text in a row or tab that is off, and in a selected row, measured as the
 * browser composites it: a faded colour is blended over the surface behind it
 * before the ratio is taken (calvin-ycu0, calvin-ibd0).
 */
import { describe, expect, it } from "vitest";
import { contrast, mix, over, palettes, parse, percentage } from "./contrast";
import { sfc } from "./sfc";

const row = sfc("ui/ListRow.vue");
const tabs = sfc("ui/Tabs.vue");
const card = sfc("settings/specialized/PluginCard.vue");

/** `var(--x)`, or ink faded by a percentage token, as [token, alpha]. */
const resolveColour = value => {
  const faded = value.match(
    /color-mix\(in srgb, var\(--([\w-]+)\) var\((--[\w-]+)\), transparent\)/
  );
  if (faded) return [faded[1], percentage(faded[2])];
  return [value.match(/^var\(--([\w-]+)\)$/)[1], 1];
};

/** An off row's body must not redefine an ink token: its second line is
    drawn from them. */
const bodyAlpha = token =>
  row.style.includes(`--${token}: var(--row-off-${token})`) ||
  row.rule(".list-row--disabled .list-row__body").includes("opacity")
    ? 0.5
    : 1;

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
      reads(vars, "ink-2", bodyAlpha("ink-2"), surface, state);
    }
  });

  it("an off plugin card's version reads", () => {
    const [token] = resolveColour(card.colour(".pc-ver"));
    for (const [state, surface] of Object.entries(rowSurfaces(vars))) {
      reads(vars, token, bodyAlpha(token), surface, state);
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

  it("a dimmed tab's label and meta read", () => {
    const opacity = Number(tabs.value(".tabs__tab.is-dimmed", "opacity") ?? 1);
    const label = tabs.colour(".tabs__tab.is-dimmed .tabs__label");
    const [labelToken, labelAlpha] = label ? resolveColour(label) : ["ink-2", 1];
    const warnShare = tabs.colour(".tabs__meta--warn").match(/var\(--warn\) (\d+)%/)[1] / 100;
    for (const key of ["bg-0", "bg-1", "bg-2"]) {
      const surface = parse(vars[key]);
      const warn = mix(parse(vars.warn), parse(vars.ink), warnShare);
      reads(vars, labelToken, labelAlpha * opacity, surface, `label on ${key}`);
      reads(vars, "ink-3", opacity, surface, `meta on ${key}`);
      expect(
        contrast(over(warn, opacity, surface), surface),
        `warn meta on ${key}`
      ).toBeGreaterThanOrEqual(4.5);
    }
  });
});
