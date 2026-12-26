import { describe, it, expect } from "vitest";
import { fitWeekDay, fitWeekRows, weekStripLayout } from "@/utils/weekStrip";

// `width` is what the strip has inside the calendar's padding: the region less 16px.
const strip = (width, days = 7, rem = 16) => weekStripLayout({ width, days, rem });

describe("weekStripLayout: one decision for a week column's spacing", () => {
  it("keeps the usual spacing on wide columns", () => {
    expect(strip(1264)).toEqual({ columns: 7, spacing: "wide", dense: false });
    expect(strip(1904)).toMatchObject({ spacing: "wide" });
    // Three days on a portrait phone, and one.
    expect(strip(374, 3)).toMatchObject({ spacing: "wide" });
    expect(strip(374, 1)).toMatchObject({ spacing: "wide" });
  });

  it("halves it on the full-width 800x480 wall, so a 73px word fits (calvin-p8jt)", () => {
    expect(strip(784)).toEqual({ columns: 7, spacing: "snug", dense: false });
    // Less three gaps' share, two cell and two chip paddings of 4px, 6px of borders.
    expect(784 / 7 - 5 * 4 - 6).toBeGreaterThan(73);
  });

  it("gives all of it to the text on narrow columns", () => {
    // 65% of the wall, half of a 1280px screen.
    expect(strip(488)).toEqual({ columns: 7, spacing: "narrow", dense: false });
    expect(strip(624)).toMatchObject({ spacing: "narrow", dense: false });
  });

  it("takes the phone's type too where a common word would lose its last letter (calvin-96bx)", () => {
    expect(strip(368)).toEqual({ columns: 7, spacing: "narrow", dense: true });
    expect(strip(374)).toMatchObject({ spacing: "narrow", dense: true });
  });

  it("leaves no size where only a part of the spacing goes (calvin-zv6c)", () => {
    // Five days at 390 and 412px, four at 320, seven at 540 and 568: all narrow.
    for (const [width, days] of [
      [374, 5],
      [396, 5],
      [304, 4],
      [524, 7],
      [552, 7],
    ]) {
      expect(strip(width, days), `${days} days in ${width}px`).toMatchObject({
        columns: days,
        spacing: "narrow",
      });
    }
  });

  it("only ever tightens as columns get narrower", () => {
    const rank = { wide: 0, snug: 1, narrow: 2 };
    let last = 0;
    for (let width = 1400; width >= 280; width--) {
      const { spacing, dense } = strip(width);
      const now = rank[spacing] + (dense ? 1 : 0);
      expect(now).toBeGreaterThanOrEqual(last);
      last = now;
    }
  });

  it("puts a long strip in rows of seven when its columns cannot hold a word", () => {
    // 14 days in half of the wall are 26px each.
    expect(strip(368, 14)).toMatchObject({ columns: 7, spacing: "narrow", dense: true });
    expect(strip(368, 10)).toMatchObject({ columns: 7 });
    expect(strip(368, 9)).toMatchObject({ columns: 9 });
    expect(strip(784, 14)).toMatchObject({ columns: 14 });
    // The spacing is then the one of seven columns.
    expect(strip(520, 14)).toEqual({ ...strip(520, 7), columns: 7 });
    // Seven or fewer stay in one row.
    expect(strip(200, 7)).toMatchObject({ columns: 7 });
    expect(strip(100, 5)).toMatchObject({ columns: 5 });
  });

  it("follows the text size", () => {
    expect(strip(1264, 7, 24)).toMatchObject({ spacing: "wide" });
    expect(strip(784, 7, 24)).toMatchObject({ spacing: "narrow" });
  });

  it("keeps the usual spacing before the width is known", () => {
    expect(strip(0)).toEqual({ columns: 7, spacing: "wide", dense: false });
  });
});

describe("fitWeekDay: what a day of a wrapped strip shows", () => {
  // A list of 58px under a 12px count, chips 4px apart, 12px lines in 8px of chip.
  const fit = (heights, more = {}) =>
    fitWeekDay({ heights, room: 58, countLine: 12, gap: 4, line: 12, chrome: 8, ...more });

  it("shows every event that fits without a count", () => {
    expect(fit([])).toEqual({ shown: 0, lines: null });
    expect(fit([20, 20])).toEqual({ shown: 2, lines: null });
    // 3 * 20 + 2 * 4 = 68 of the 70px a day has when it needs no count.
    expect(fit([20, 20, 20])).toEqual({ shown: 3, lines: null });
  });

  it("keeps whole events, in order, and leaves the rest to the count", () => {
    expect(fit([20, 20, 20, 20])).toEqual({ shown: 2, lines: null });
    expect(fit([32, 32, 20])).toEqual({ shown: 1, lines: null });
  });

  it("cuts a first title that is too tall to whole lines, so the day never looks empty", () => {
    // 8 + 4 * 12 = 56 of 58.
    expect(fit([80, 20])).toEqual({ shown: 1, lines: 4 });
    // Alone it needs no count: 8 + 5 * 12 = 68 of 70.
    expect(fit([80])).toEqual({ shown: 1, lines: 5 });
  });

  it("leaves a list too low for one line to the count", () => {
    expect(fit([20, 20], { room: 10 })).toEqual({ shown: 0, lines: null });
  });

  it("does not drop an event for a rounding error", () => {
    expect(fit([20, 20], { room: 43.98, countLine: 0 })).toEqual({ shown: 2, lines: null });
  });
});

describe("fitWeekRows: the height a cut row leaves goes to events", () => {
  // A 100px cell: 30px of its own, a 12px count and a list of 58px under it.
  const day = (heights, cell = 100) => ({
    heights,
    cell,
    room: cell - 42,
    countLine: 12,
    gap: 4,
    line: 12,
    chrome: 8,
  });
  const none = day([]);
  const fit = (days, first) => fitWeekRows({ days, columns: 2, first }).map(cut => cut.shown);

  it("draws one more event where the other row does not need its share", () => {
    // 3 * 20 + 2 * 4 + 42 = 110, and the second row needs 30 + 12 + 32 = 74 of its 100.
    expect(fit([day([20, 20, 20, 40]), none, day([32, 60]), none])).toEqual([3, 0, 1, 0]);
  });

  it("gives it to today's row first", () => {
    const busy = day([20, 20, 32, 20]);
    // Each row holds two (86px); 28 are left, and a third takes 36 of them in neither.
    expect(fit([busy, none, busy, none], 1)).toEqual([2, 0, 2, 0]);
    // 26 of the 28 for a 22px event: one row only.
    const third = day([20, 20, 22, 60]);
    expect(fit([third, none, third, none], 0)).toEqual([3, 0, 2, 0]);
    expect(fit([third, none, third, none], 1)).toEqual([2, 0, 3, 0]);
  });

  it("draws the whole of a title it had cut, before another event", () => {
    const days = [day([68, 20]), none, day([], 100), none];
    expect(fitWeekRows({ days, columns: 2, first: 0 })[0]).toEqual({ shown: 2, lines: null });
    const less = [day([68, 60]), none, day([20, 60]), none];
    expect(fitWeekRows({ days: less, columns: 2, first: 0 })[0]).toEqual({ shown: 1, lines: null });
  });

  it("never asks for more than the rows have", () => {
    const sizes = [20, 32, 44, 80];
    for (let seed = 0; seed < 400; seed++) {
      const pick = i => sizes[(seed * 7 + i * i * 3 + (seed >> 3)) % 4];
      const days = [0, 1, 2, 3].map(d => {
        const count = (seed + d * 3) % 5;
        return day(Array.from({ length: count }, (_, i) => pick(i + d)));
      });
      const cuts = fitWeekRows({ days, columns: 2, first: seed % 2 });
      const need = (d, { shown, lines }) => {
        const { heights } = days[d];
        const drawn = lines ? [8 + lines * 12] : heights.slice(0, shown);
        const list = drawn.reduce((sum, height) => sum + height + 4, drawn.length ? -4 : 0);
        return 30 + (shown < heights.length ? 12 : 0) + list;
      };
      const rows = [0, 2].map(d => Math.max(need(d, cuts[d]), need(d + 1, cuts[d + 1])));
      expect(rows[0] + rows[1], `seed ${seed}`).toBeLessThanOrEqual(200);
    }
  });
});
