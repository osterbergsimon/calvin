import { describe, it, expect } from "vitest";
import {
  autoVisibleEventCount,
  DEFAULT_EVENT_ROW_HEIGHT,
  MIN_ROW_EMS,
  planMonthRows,
  settleMonthRows,
  visibleTimedRows,
} from "@/utils/calendarDensity";

describe("autoVisibleEventCount", () => {
  it("fits as many rows as the measured day cell allows", () => {
    expect(autoVisibleEventCount(100, 20)).toBe(5);
    expect(autoVisibleEventCount(96, 20)).toBe(4);
  });

  it("shows one event row, squeezed, in a list shorter than a row", () => {
    expect(autoVisibleEventCount(12, 20)).toBe(1);
    expect(autoVisibleEventCount(16, 26, 14)).toBe(1);
  });

  it("shows one row before the list is measured", () => {
    expect(autoVisibleEventCount(0, 20)).toBe(1);
    expect(autoVisibleEventCount(null, 20)).toBe(1);
    expect(autoVisibleEventCount(0, 20, 14)).toBe(1);
  });

  it("shows no row in a list shorter than one readable line", () => {
    expect(autoVisibleEventCount(6, 26, 14)).toBe(0);
    expect(autoVisibleEventCount(13.9, 26, 14)).toBe(0);
    expect(autoVisibleEventCount(14, 26, 14)).toBe(1);
  });

  it("falls back to the default chip height when a row cannot be measured", () => {
    expect(autoVisibleEventCount(80, 0)).toBe(Math.floor(80 / DEFAULT_EVENT_ROW_HEIGHT));
    expect(autoVisibleEventCount(80, null)).toBe(Math.floor(80 / DEFAULT_EVENT_ROW_HEIGHT));
  });
});

describe("the least row", () => {
  it("is the squeezed row's line box, so descenders are whole", () => {
    // CalendarTimedEvent draws a squeezed row at line-height 1.2.
    expect(MIN_ROW_EMS).toBe(1.2);
  });
});

describe("visibleTimedRows: one day's rows (calvin-dvj6)", () => {
  // Heights as the calendar passes them: each with the list's 2px gap added.
  const day = { row: 26, minRow: 16 };

  it("counts from the day's own list", () => {
    expect(visibleTimedRows({ ...day, height: 27, timed: 3 })).toBe(1);
    expect(visibleTimedRows({ ...day, height: 11, timed: 3 })).toBe(0);
    expect(visibleTimedRows({ ...day, height: 80, timed: 5 })).toBe(3);
  });

  it("shows every event when they fit once the count's own line is gone", () => {
    // A phone cell: 78px without a "+N more" line (three rows), 63px with it (two).
    expect(visibleTimedRows({ ...day, height: 78, countLine: 15, timed: 3 })).toBe(3);
    expect(visibleTimedRows({ ...day, height: 78, countLine: 15, timed: 4 })).toBe(2);
  });

  it("gives a count that leaves no room for a row the whole list (calvin-rger)", () => {
    expect(visibleTimedRows({ ...day, height: 16, countLine: 15, timed: 1 })).toBe(1);
    expect(visibleTimedRows({ ...day, height: 16, countLine: 15, timed: 2 })).toBe(0);
    expect(visibleTimedRows({ ...day, height: 10, countLine: 15, timed: 1 })).toBe(0);
  });

  it("keeps the count's line while a hidden ribbon needs it", () => {
    expect(
      visibleTimedRows({ ...day, height: 78, countLine: 15, timed: 3, hiddenRibbons: 1 })
    ).toBe(2);
  });

  it("obeys a fixed number, but draws no row as a sliver", () => {
    expect(visibleTimedRows({ ...day, height: 27, timed: 5, fixed: 3 })).toBe(3);
    expect(visibleTimedRows({ ...day, height: 5, timed: 5, fixed: 3 })).toBe(0);
  });

  it("shows one row before the list is measured", () => {
    expect(visibleTimedRows({ ...day, height: 0, timed: 3 })).toBe(1);
  });
});

describe("planMonthRows: a month's height, week by week (calvin-0wme)", () => {
  // The pi-panel's region: a band of n lanes is 3 + 17n (one lane 20). A week is
  // its head (19) with no row, 35 with one readable line, and 26 + 24 with a
  // whole row in an untightened cell.
  const geometry = { lane: 15, gap: 2, pad: 5, listGap: 2, row: 24, line: 14 };
  const week = (lanes, timed = false, current = false) => ({
    lanes,
    days: [{ timed: timed ? 1 : 0, lanes }],
    current,
    head: 19,
    chrome: 26,
  });
  const plan = (height, weeks) => planMonthRows({ ...geometry, height, weeks });

  it("cuts nothing before the month is measured", () => {
    expect(plan(0, [week(6, true)])).toEqual({ maxLanes: Infinity, basis: null });
    expect(plan(300, [])).toEqual({ maxLanes: Infinity, basis: null });
  });

  it("keeps uniform rows and every lane when they fit", () => {
    // 5 * 50 = 250, bands 20 + 37.
    expect(plan(310, [week(1), week(2, true), week(0), week(0), week(0)])).toEqual({
      maxLanes: Infinity,
      basis: null,
    });
  });

  it("caps a crowded week's lanes before it squeezes the month's rows", () => {
    // 250 for the rows; four lanes in one week (71) and one in three (60).
    expect(plan(387, [week(1), week(1), week(0), week(6, true), week(1)])).toEqual({
      maxLanes: 4,
      basis: null,
    });
  });

  it("squeezes the rows of a six-week month alike while one line fits each", () => {
    // 6 * 50 is too tall; 6 * 40 + 2 * 20 fits.
    const weeks = [week(1, true), week(0), week(1), week(0), week(0), week(0)];
    expect(plan(280, weeks)).toEqual({ maxLanes: Infinity, basis: null });
  });

  it("gives a week with no timed event no row, so the weeks that have some keep theirs", () => {
    // Bins out every week, timed events in three of them: 5 * 39 + 3 * 16 = 243.
    const weeks = [week(1), week(1, true), week(1, true, true), week(1, true), week(1)];
    expect(plan(257, weeks)).toEqual({ maxLanes: Infinity, basis: [19, 35, 35, 35, 19] });
  });

  it("keeps a ribbon line in every week and gives the last rows to the current week and on", () => {
    // Timed events in all five: 195 + 5 * 16 = 275 does not fit 257; three do.
    const family = [0, 1, 2, 3, 4].map(i => week(1, true, i === 2));
    expect(plan(257, family)).toEqual({ maxLanes: Infinity, basis: [19, 19, 35, 35, 35] });
    // From the last week the rest go backwards.
    const late = [0, 1, 2, 3, 4].map(i => week(1, true, i === 4));
    expect(plan(257, late)).toEqual({ maxLanes: Infinity, basis: [19, 19, 35, 35, 35] });
    // A month that does not hold today starts at its top.
    const other = [0, 1, 2, 3, 4].map(() => week(1, true));
    expect(plan(257, other)).toEqual({ maxLanes: Infinity, basis: [35, 35, 35, 19, 19] });
  });

  it("caps a crowded week at one lane when the rows need the rest", () => {
    const weeks = [week(1, true), week(1, true), week(1, true, true), week(6, true), week(1, true)];
    const { maxLanes, basis } = plan(257, weeks);
    expect(maxLanes).toBe(1);
    expect(basis).toEqual([19, 19, 35, 35, 35]);
  });

  it("keeps a ribbon line in all six weeks of a long month on the wall", () => {
    const weeks = [0, 1, 2, 3, 4, 5].map(i => week(1, i === 2, i === 2));
    // 6 * 39 = 234, and one row (16) fits.
    expect(plan(257, weeks)).toEqual({ maxLanes: Infinity, basis: [19, 19, 35, 19, 19, 19] });
  });

  it("folds bands only when the day numbers would not fit beside them, and only as many", () => {
    const weeks = [0, 1, 2, 3, 4].map(() => week(1));
    // 5 * 19 leaves 55 of 150: two bands of 20.
    expect(plan(150, weeks).maxLanes).toEqual([Infinity, Infinity, 0, 0, 0]);
    expect(plan(95, weeks).maxLanes).toEqual([0, 0, 0, 0, 0]);
    expect(plan(195, weeks).maxLanes).toBe(Infinity);
  });

  it("keeps no room for rows in a month with no timed event", () => {
    // 5 * 26 + 4 * 20 = 210.
    const weeks = [week(1), week(1), week(0), week(1), week(1)];
    expect(plan(215, weeks)).toEqual({ maxLanes: Infinity, basis: null });
  });
});

describe("planMonthRows: a count on a line of its own (calvin-rger)", () => {
  // A half-width region of the 800x480 wall: a count under the number is 15px, a
  // row 14px. In the count's place it needs no gap above it: such a week is 34.
  const geometry = { lane: 15, gap: 2, pad: 5, listGap: 2, row: 24, line: 14, countLine: 15 };
  // `timed` is each day's timed events, `lanes` each day's ribbon lanes.
  const week = (timed, lanes = [], current = false) => ({
    lanes: Math.max(0, ...lanes),
    days: timed.map((n, i) => ({ timed: n, lanes: lanes[i] ?? 0 })),
    current,
    head: 19,
    chrome: 26,
  });
  const plan = (height, weeks) => planMonthRows({ ...geometry, height, weeks });

  it("lets a row take the count's place in every week that has a day with one event", () => {
    // 5 * 34 and three bands of 20 is 230; a count's line on top of each row
    // would be 310.
    const weeks = [week([1, 1], [0, 1]), week([1, 2]), week([1], [1]), week([1], [1]), week([1])];
    expect(plan(230, weeks)).toEqual({ maxLanes: Infinity, basis: [34, 34, 34, 34, 34] });
  });

  it("gives a busy day a row beside its count where there is room, the current week first", () => {
    // Two events a day everywhere: a row needs 50 (19 + 15 + 16), a count 34.
    const busy = [0, 1, 2, 3, 4].map(i => week([2], [], i === 1));
    expect(plan(205, busy)).toEqual({ maxLanes: Infinity, basis: [34, 50, 50, 34, 34] });
    // A day with one event in the same week does not settle it for less.
    const mixed = [0, 1, 2, 3, 4].map(i => week([1, 3], [], i === 1));
    expect(plan(205, mixed)).toEqual({ maxLanes: Infinity, basis: [34, 50, 50, 34, 34] });
  });

  it("never takes another week's only row for a busy day's", () => {
    const weeks = [week([1]), week([2], [], true), week([1]), week([1]), week([1])];
    expect(plan(185, weeks)).toEqual({ maxLanes: Infinity, basis: [34, 34, 34, 34, 34] });
    expect(plan(186, weeks)).toEqual({ maxLanes: Infinity, basis: [34, 50, 34, 34, 34] });
    // A row taller than the count's line costs the difference.
    const tall = { ...geometry, line: 18, weeks };
    expect(planMonthRows({ ...tall, height: 185 }).basis).toEqual([37, 34, 37, 37, 37]);
  });

  it("counts a folded ribbon's line: its day cannot give it to a row", () => {
    // One lane drawn: the second ribbon is counted on the day of the event.
    const weeks = [week([1], [2]), week([0]), week([0]), week([0]), week([0])];
    // 5 * 19 + band 20 leaves 31 of 146: the count's line and the row's.
    expect(plan(146, weeks)).toEqual({ maxLanes: 1, basis: [50, 19, 19, 19, 19] });
    // On another day it stands beside the row.
    const beside = [week([1, 0], [0, 2]), ...weeks.slice(1)];
    expect(plan(131, beside)).toEqual({ maxLanes: 1, basis: [34, 19, 19, 19, 19] });
  });

  it("keeps uniform rows with room for a busy day's count and its row", () => {
    // A phone: 26 + 24 + 15 a week.
    const weeks = [0, 1, 2, 3, 4].map(() => week([4, 1]));
    expect(plan(325, weeks)).toEqual({ maxLanes: Infinity, basis: null });
    expect(plan(250, weeks).basis).not.toBeNull();
    // Without a second event no day needs both.
    expect(
      plan(
        250,
        [0, 1, 2, 3, 4].map(() => week([1, 1]))
      )
    ).toEqual({ maxLanes: Infinity, basis: null });
  });
});

describe("planMonthRows: folding ribbons for the counts' lines (calvin-tcml)", () => {
  // The half-width region of the 800x480 wall: 239.6px for the weeks, a band of
  // one lane 20px, a count's line 15px. A week with an event and a ribbon is 54.
  const geometry = { lane: 15, gap: 2, pad: 5, listGap: 2, row: 24, line: 14, countLine: 15 };
  const HALF = 239.6;
  const week = (timed, lanes, current = false) => ({
    lanes: Math.max(0, ...lanes),
    days: timed.map((n, i) => ({ timed: n, lanes: lanes[i] ?? 0 })),
    current,
    head: 19,
    chrome: 26,
  });
  const plan = (weeks, height = HALF) => planMonthRows({ ...geometry, height, weeks });
  const family = now => [0, 1, 2, 3, 4].map(i => week([1, 0], [0, 1], i === now));
  const folded = ({ maxLanes }) =>
    Array.isArray(maxLanes) ? maxLanes.flatMap((n, i) => (n === 0 ? [i] : [])) : maxLanes;

  it("folds only as many weeks as the height needs, the weeks gone by first", () => {
    // 5 * 54 = 270 is 30.4 too much: two bands of 20.
    const fit = plan(family(2));
    expect(folded(fit)).toEqual([0, 1]);
    // Each week still holds its count's line, or the row in its place.
    expect(fit.basis).toEqual([34, 34, 34, 34, 34]);
  });

  it("folds the current week last", () => {
    expect(folded(plan(family(0)))).toEqual([3, 4]);
    expect(folded(plan(family(4)))).toEqual([0, 1]);
    // 5 * 19 + 5 * 15 = 170 and one band: only the current week keeps its own.
    expect(folded(plan(family(3), 190))).toEqual([0, 1, 2, 4]);
    expect(folded(plan(family(3), 189))).toEqual([0, 1, 2, 3, 4]);
  });

  it("folds nothing while the counts fit beside one lane each", () => {
    expect(plan(family(2), 270).maxLanes).toBe(Infinity);
  });

  it("folds the week that gives the most, so the fewest weeks lose their ribbon", () => {
    // A week with only an all-day event trades its band for a count: 5px, not 20.
    const weeks = [
      week([0], [1]),
      week([0], [1]),
      week([1, 0], [0, 1]),
      week([1, 0], [0, 1], true),
      week([1, 0], [0, 1]),
    ];
    // 95 + 45 + 100 = 240.
    expect(folded(plan(weeks))).toEqual([2]);
  });

  it("does not fold a week whose count would be taller than its band", () => {
    const tall = [0, 1].map(i => week([0], [1], i === 0));
    const fit = planMonthRows({ ...geometry, countLine: 25, height: 60, weeks: tall });
    expect(folded(fit)).toBe(Infinity);
  });

  it("gives a folded week its ribbon back when the current week's fold frees enough", () => {
    // Four weeks with only an all-day event (5px each), and the current one (20px).
    const weeks = [0, 1, 2, 3, 4].map(i => (i === 2 ? week([1, 0], [0, 1], true) : week([0], [1])));
    // 95 + 15 + 3 * 20 + 15 = 185 keeps three ribbons.
    expect(folded(plan(weeks, 185))).toEqual([0, 2]);
    expect(folded(plan(weeks, 184))).toEqual([0, 1, 2]);
  });

  it("caps the weeks that keep a ribbon at one lane", () => {
    const weeks = family(2);
    weeks[4] = week([1, 0], [0, 3]);
    expect(plan(weeks).maxLanes).toEqual([0, 0, 1, 1, 1]);
  });
});

describe("planMonthRows: a holiday's name under its header (calvin-tcml)", () => {
  // `hang` is the part of the name below the header the plan measures.
  const geometry = { lane: 15, gap: 2, pad: 5, listGap: 2, row: 24, line: 14 };
  const week = (timed, { hang = 0, current = false } = {}) => ({
    lanes: 1,
    days: [{ timed, lanes: 1 }],
    current,
    head: 19,
    chrome: 26,
    hang,
  });
  const plan = (weeks, more = {}) =>
    planMonthRows({ ...geometry, height: 257, weeks, ...more }).basis;

  it("keeps room for it in a week that holds nothing else", () => {
    const weeks = [week(0, { hang: 2.4 }), week(1), week(1), week(1), week(0)];
    // 243 of 250: a share of the rest is 1.4px, which would cut the name.
    expect(plan(weeks, { height: 250 })).toEqual([21.4, 35, 35, 35, 19]);
  });

  it("reserves nothing where its share of the spare height holds it", () => {
    const month = hang => [week(0, { hang }), week(1), week(1), week(1), week(0)];
    // 243 of 257: 2.8px each.
    expect(plan(month(2.4))).toEqual(plan(month(0)));
    expect(plan(month(2.4))).toEqual([19, 35, 35, 35, 19]);
  });

  it("never costs another week its row: a name with no room is not drawn", () => {
    const month = hang => [week(0), week(0, { hang }), week(1), week(1), week(0, { hang })];
    // 195 of 229 and two rows of 16: 2px are left, and a name needs 2.4.
    const fit = planMonthRows({ ...geometry, height: 229, weeks: month(2.4) });
    expect(fit.basis).toEqual([19, 19, 35, 35, 19]);
    expect(fit.nameless).toEqual([false, true, false, false, true]);
    // Room for one of the two: the first in the weeks' order.
    const more = planMonthRows({ ...geometry, height: 230, weeks: month(2.4) });
    expect(more.basis).toEqual([19, 21.4, 35, 35, 19]);
    expect(more.nameless).toEqual([false, false, false, false, true]);
    expect(planMonthRows({ ...geometry, height: 257, weeks: month(2.4) }).nameless).toBeUndefined();
  });

  it("never costs a week its ribbon", () => {
    const low = { ...geometry, countLine: 15 };
    const month = hang =>
      [0, 1, 2, 3, 4].map(i => week(i === 2 ? 1 : 0, { hang, current: i === 2 }));
    for (let height = 100; height <= 260; height++) {
      const named = planMonthRows({ ...low, height, weeks: month(2.4) });
      const plain = planMonthRows({ ...low, height, weeks: month(0) });
      expect(named.maxLanes, `${height}px`).toEqual(plain.maxLanes);
    }
  });

  it("costs nothing where a row's room is under it, so that month does not move", () => {
    const month = hang => [week(0), week(1), week(1, { hang }), week(1), week(0)];
    expect(plan(month(2.4))).toEqual(plan(month(0)));
    // Nor where a count has the line under the number.
    const counted = [week(3, { hang: 2.4 }), week(0), week(0), week(0), week(0)];
    const low = { height: 215, countLine: 15 };
    expect(plan(counted, low)).toEqual([34, 19, 19, 19, 19]);
  });
});

describe("settleMonthRows (CLV-597)", () => {
  // A page whose sizes follow from the fit on it. `layout(fit)` gives them.
  const page = layout => {
    const shown = [];
    return {
      shown,
      show: async fit => {
        shown.push(fit);
        return true;
      },
      read: () => layout(shown.at(-1)),
    };
  };
  const plan = (chrome, minRow = 14, countLine = 0) => ({
    row: 24,
    minRow,
    listGap: 2,
    countLine,
    weeks: [{ head: 18, chrome, hang: 0 }],
  });

  it("cuts a day by its list under the plan, never by the list before it", async () => {
    // The list is 2px in the uncut month and 15px once the weeks are planned.
    const m = page(fit => ({
      plan: plan(28),
      lists: [{ height: fit.plan ? 15 : 2, countLine: 0 }],
    }));
    const seen = await settleMonthRows(m);
    expect(seen.lists[0].height).toBe(15);
    expect(m.shown.map(fit => fit.lists?.[0].height)).not.toContain(2);
    expect(m.shown.at(-1).lists[0].height).toBe(15);
  });

  it("starts from the uncut month every time", async () => {
    const m = page(() => ({ plan: plan(28), lists: [{ height: 15, countLine: 0 }] }));
    await settleMonthRows(m);
    expect(m.shown[0]).toEqual({ plan: null, lists: null });
  });

  it("plans again once for a count's line, which shows only when a day is cut", async () => {
    const m = page(fit => ({
      plan: plan(28, 14, fit.lists ? 15 : 0),
      lists: [{ height: fit.plan?.countLine ? 35 : 20 }],
    }));
    await settleMonthRows(m);
    // Uncut, planned, cut; then planned with the count's line, and cut.
    expect(m.shown).toHaveLength(5);
    expect(m.shown.at(-1).plan.countLine).toBe(15);
    expect(m.shown.at(-1).lists).toEqual([{ height: 35 }]);
  });

  it("ends on a cut month at the limit, however long the page grows (calvin-6yyl)", async () => {
    for (let passes = 2; passes <= 12; passes++) {
      let chrome = 28;
      const m = page(() => ({ plan: plan((chrome += 1)), lists: [{ height: chrome }] }));
      const seen = await settleMonthRows({ ...m, passes });
      expect(m.shown.length, `${passes} passes`).toBeLessThanOrEqual(passes);
      expect(m.shown.at(-1).lists, `${passes} passes`).not.toBeNull();
      expect(seen.plan.weeks[0].chrome).toBe(chrome);
    }
    // A header that grows each time a cut is shown (the review's proof).
    for (const steps of [3, 4, 5, 6, 20]) {
      let grown = 0;
      const m = page(fit => {
        if (fit.lists && grown < steps) grown += 1;
        return { plan: plan(28 + grown), lists: [{ height: 15 }] };
      });
      await settleMonthRows(m);
      expect(m.shown.at(-1).lists, `${steps} growths`).not.toBeNull();
    }
  });

  it("keeps a title's line once seen, though folding takes the title away", async () => {
    const m = page(fit => ({
      plan: plan(28, fit.lists ? 0 : 14),
      lists: [{ height: 5, countLine: 0 }],
    }));
    await settleMonthRows(m);
    expect(m.shown.at(-1).plan.minRow).toBe(14);
  });

  it("gives up for a newer fit", async () => {
    const m = page(() => ({ plan: plan(28), lists: [{ height: 15 }] }));
    expect(await settleMonthRows({ show: async () => false, read: m.read })).toBeNull();
  });
});
