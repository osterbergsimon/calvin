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
    expect(visibleTimedRows({ ...day, height: 63, countLine: 15, timed: 3 })).toBe(3);
    expect(visibleTimedRows({ ...day, height: 63, countLine: 15, timed: 4 })).toBe(2);
  });

  it("keeps the count's line while a hidden ribbon needs it", () => {
    expect(
      visibleTimedRows({ ...day, height: 63, countLine: 15, timed: 3, hiddenRibbons: 1 })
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
    timed,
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

  it("folds the bands only when the day numbers would not fit beside them", () => {
    const weeks = [0, 1, 2, 3, 4].map(() => week(1));
    expect(plan(150, weeks).maxLanes).toBe(0);
    expect(plan(195, weeks).maxLanes).toBe(Infinity);
  });

  it("keeps no room for rows in a month with no timed event", () => {
    // 5 * 26 + 4 * 20 = 210.
    const weeks = [week(1), week(1), week(0), week(1), week(1)];
    expect(plan(215, weeks)).toEqual({ maxLanes: Infinity, basis: null });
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
  const plan = (chrome, minRow = 14) => ({ row: 24, minRow, weeks: [{ head: 18, chrome }] });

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

  it("ends when a count changes the plan that shows it", async () => {
    // Cutting shows a count under the number, which makes the header taller;
    // a taller header leads to a plan that would not show the count.
    const m = page(fit => ({
      plan: plan(fit.lists ? 43 : 28),
      lists: [{ height: fit.lists ? 5 : 20, countLine: fit.lists ? 15 : 0 }],
    }));
    await settleMonthRows(m);
    expect(m.shown.length).toBeLessThan(8);
    expect(m.shown.at(-1).plan.weeks[0].chrome).toBe(43);
    expect(m.shown.at(-1).lists).toEqual([{ height: 5, countLine: 15 }]);
  });

  it("keeps a title's line once seen, though folding takes the title away", async () => {
    const m = page(fit => ({
      plan: plan(28, fit.lists ? 0 : 14),
      lists: [{ height: 5, countLine: 0 }],
    }));
    await settleMonthRows(m);
    expect(m.shown.at(-1).plan.minRow).toBe(14);
  });

  it("stops on a page that never holds still, and gives up for a newer fit", async () => {
    let height = 0;
    const m = page(() => ({ plan: plan(28), lists: [{ height: (height += 1), countLine: 0 }] }));
    await settleMonthRows({ ...m, passes: 5 });
    expect(m.shown).toHaveLength(5);
    expect(await settleMonthRows({ show: async () => false, read: m.read })).toBeNull();
  });
});
