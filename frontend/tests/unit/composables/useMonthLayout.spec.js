import { describe, it, expect } from "vitest";
import { buildMonthWeeks, isSpanningEvent } from "@/composables/useMonthLayout";

// Build a per-day event copy the way getEventsForDate does, carrying the
// position flags the layout relies on.
function copy(id, { start, allDay = false, multi = false, isStart, isEnd, title = id }) {
  return {
    id,
    title,
    start: start ?? "2026-07-14T09:00:00Z",
    end: start ?? "2026-07-14T09:00:00Z",
    all_day: allDay,
    _isMultiDay: multi,
    _isStart: isStart,
    _isEnd: isEnd,
    _isMiddle: multi && !isStart && !isEnd,
  };
}

// Assemble one week (7 day cells) from a map of column -> event copies.
function week(colEvents) {
  return Array.from({ length: 7 }, (_, col) => ({
    date: new Date(2026, 6, 13 + col),
    otherMonth: false,
    isToday: false,
    events: colEvents[col] || [],
  }));
}

describe("isSpanningEvent", () => {
  it("treats all-day and multi-day events as spanning, timed single-day as not", () => {
    expect(isSpanningEvent({ all_day: true })).toBe(true);
    expect(isSpanningEvent({ _isMultiDay: true })).toBe(true);
    expect(isSpanningEvent({ all_day: false, _isMultiDay: false })).toBe(false);
  });
});

describe("buildMonthWeeks — segmentation", () => {
  it("collapses a multi-day event's per-day copies into one spanning segment", () => {
    // Grandma visiting: Tue(1) -> Thu(3), contained in the week.
    const days = week({
      1: [copy("g", { multi: true, isStart: true, isEnd: false })],
      2: [copy("g", { multi: true, isStart: false, isEnd: false })],
      3: [copy("g", { multi: true, isStart: false, isEnd: true })],
    });
    const [wk] = buildMonthWeeks(days);
    expect(wk.ribbons).toHaveLength(1);
    const seg = wk.ribbons[0];
    expect(seg.startCol).toBe(1);
    expect(seg.span).toBe(3);
    expect(seg.continuesLeft).toBe(false);
    expect(seg.continuesRight).toBe(false);
  });

  it("flags continuation when a span crosses the week's edges", () => {
    // Enters from a previous week (no real start in-week) and runs to the edge
    // without ending: continuesLeft on the left week, continuesRight here.
    const days = week({
      0: [copy("trip", { multi: true, isStart: false, isEnd: false })],
      1: [copy("trip", { multi: true, isStart: false, isEnd: false })],
      2: [copy("trip", { multi: true, isStart: false, isEnd: false })],
    });
    const [wk] = buildMonthWeeks(days);
    const seg = wk.ribbons[0];
    expect(seg.startCol).toBe(0);
    expect(seg.span).toBe(3);
    expect(seg.continuesLeft).toBe(true);
    expect(seg.continuesRight).toBe(true);
  });

  it("keeps a single-day all-day event as a one-column ribbon", () => {
    const days = week({
      2: [copy("holiday", { allDay: true, multi: false, isStart: true, isEnd: true })],
    });
    const [wk] = buildMonthWeeks(days);
    expect(wk.ribbons).toHaveLength(1);
    expect(wk.ribbons[0].span).toBe(1);
    expect(wk.ribbons[0].continuesLeft).toBe(false);
    expect(wk.ribbons[0].continuesRight).toBe(false);
  });
});

describe("buildMonthWeeks — lane assignment", () => {
  it("stacks overlapping spans on separate lanes and reports laneCount", () => {
    const days = week({
      0: [copy("a", { multi: true, isStart: true, isEnd: false })],
      1: [
        copy("a", { multi: true, isStart: false, isEnd: true }),
        copy("b", { multi: true, isStart: true, isEnd: false }),
      ],
      2: [copy("b", { multi: true, isStart: false, isEnd: true })],
    });
    const [wk] = buildMonthWeeks(days);
    expect(wk.laneCount).toBe(2);
    const a = wk.ribbons.find(r => r.event.id === "a");
    const b = wk.ribbons.find(r => r.event.id === "b");
    expect(a.lane).not.toBe(b.lane);
  });

  it("reuses a lane for non-overlapping spans in the same week", () => {
    const days = week({
      0: [copy("early", { multi: true, isStart: true, isEnd: false })],
      1: [copy("early", { multi: true, isStart: false, isEnd: true })],
      4: [copy("late", { multi: true, isStart: true, isEnd: false })],
      5: [copy("late", { multi: true, isStart: false, isEnd: true })],
    });
    const [wk] = buildMonthWeeks(days);
    expect(wk.laneCount).toBe(1);
    expect(wk.ribbons.every(r => r.lane === 0)).toBe(true);
  });

  it("gives the longest overlapping span the top lane for stability", () => {
    const days = week({
      0: [copy("long", { multi: true, isStart: true, isEnd: false })],
      1: [
        copy("long", { multi: true, isStart: false, isEnd: false }),
        copy("short", { multi: true, isStart: true, isEnd: true, title: "short" }),
      ],
      2: [copy("long", { multi: true, isStart: false, isEnd: true })],
    });
    const [wk] = buildMonthWeeks(days);
    expect(wk.ribbons.find(r => r.event.id === "long").lane).toBe(0);
    expect(wk.ribbons.find(r => r.event.id === "short").lane).toBe(1);
  });
});

describe("buildMonthWeeks — timed events", () => {
  it("puts point-in-time events in the day's timed list, not the band", () => {
    const days = week({
      2: [copy("meeting", { start: "2026-07-15T14:00:00Z" })],
    });
    const [wk] = buildMonthWeeks(days);
    expect(wk.ribbons).toHaveLength(0);
    expect(wk.days[2].timed).toHaveLength(1);
    expect(wk.days[2].timed[0].id).toBe("meeting");
  });

  it("caps timed events at maxTimed and reports the remainder as hiddenCount", () => {
    const many = Array.from({ length: 5 }, (_, i) =>
      copy(`e${i}`, { start: `2026-07-15T0${i}:00:00Z` })
    );
    const days = week({ 2: many });
    const [wk] = buildMonthWeeks(days, { maxTimed: 3 });
    expect(wk.days[2].timed).toHaveLength(3);
    expect(wk.days[2].hiddenCount).toBe(2);
  });

  it("asks for each day's own cap, with what the day holds (calvin-dvj6)", () => {
    const events = n =>
      Array.from({ length: n }, (_, i) => copy(`e${i}`, { start: `2026-07-15T0${i}:00:00Z` }));
    const days = [...week({ 2: events(3) }), ...week({ 2: events(3), 4: events(1) })];
    const asked = [];
    const weeks = buildMonthWeeks(days, {
      maxTimed: day => {
        asked.push(day);
        return day.index === 2 ? 0 : 2;
      },
    });
    // One short day folds its own rows and nobody else's.
    expect(weeks[0].days[2]).toMatchObject({ timed: [], hiddenCount: 3 });
    expect(weeks[1].days[2].timed).toHaveLength(2);
    expect(weeks[1].days[2].hiddenCount).toBe(1);
    expect(weeks[1].days[4].timed).toHaveLength(1);
    expect(asked[9]).toEqual({ index: 9, timed: 3, hiddenRibbons: 0 });
  });

  it("does not hide anything when timed count is within the cap", () => {
    const days = week({ 2: [copy("only", { start: "2026-07-15T14:00:00Z" })] });
    const [wk] = buildMonthWeeks(days, { maxTimed: 4 });
    expect(wk.days[2].hiddenCount).toBe(0);
  });
});

describe("buildMonthWeeks — shape", () => {
  it("returns one entry per 7-day week with 7 day cells each", () => {
    const days = [...week({}), ...week({})];
    const weeks = buildMonthWeeks(days);
    expect(weeks).toHaveLength(2);
    expect(weeks[0].days).toHaveLength(7);
  });

  it("is empty for empty input", () => {
    expect(buildMonthWeeks([])).toEqual([]);
    expect(buildMonthWeeks()).toEqual([]);
  });
});

describe("buildMonthWeeks — ribbon lane cap (calvin-efyr)", () => {
  // Six one-day all-day events on Wednesday (col 2), a two-day one from
  // Wednesday to Thursday, and a timed event on Wednesday.
  const crowded = () =>
    week({
      2: [
        copy("trip", { allDay: true, multi: true, isStart: true, isEnd: false }),
        ...["a", "b", "c", "d", "e"].map(id =>
          copy(id, { allDay: true, isStart: true, isEnd: true })
        ),
        copy("swim", {}),
      ],
      3: [copy("trip", { allDay: true, multi: true, isStart: false, isEnd: true })],
    });

  it("takes a cap for each week, so one week folds and the next keeps its ribbons", () => {
    const weeks = buildMonthWeeks([...crowded(), ...crowded()], { maxLanes: [0, 2] });
    expect(weeks.map(wk => wk.laneCount)).toEqual([0, 2]);
    expect(weeks[0].ribbons).toEqual([]);
    expect(Math.max(...weeks[0].days.map(d => d.hiddenAllDay))).toBeGreaterThan(
      Math.max(...weeks[1].days.map(d => d.hiddenAllDay))
    );
  });

  it("draws no more than maxLanes lanes of ribbons", () => {
    const [wk] = buildMonthWeeks(crowded(), { maxLanes: 2 });
    expect(wk.laneCount).toBe(2);
    expect(wk.ribbons).toHaveLength(2);
    expect(wk.ribbons.every(r => r.lane < 2)).toBe(true);
  });

  it("counts each hidden ribbon in +N more on every day it covers", () => {
    const [wk] = buildMonthWeeks(crowded(), { maxLanes: 2 });
    // The two-day trip holds the top lane; four one-day ribbons are hidden.
    expect(wk.ribbons[0].event.id).toBe("trip");
    expect(wk.days[2].hiddenCount).toBe(4);
    expect(wk.days[3].hiddenCount).toBe(0);
    expect(wk.days[2].timed).toHaveLength(1);
  });

  it("adds hidden ribbons to the hidden timed count", () => {
    const [wk] = buildMonthWeeks(crowded(), { maxLanes: 1, maxTimed: 0 });
    expect(wk.laneCount).toBe(1);
    expect(wk.days[2].hiddenCount).toBe(5 + 1);
    expect(wk.days[3].hiddenCount).toBe(0);
  });

  it("hides a multi-day ribbon on each of its days", () => {
    const days = week({
      0: [copy("x", { allDay: true, isStart: true, isEnd: true })],
      1: [
        copy("y", { allDay: true, isStart: true, isEnd: true }),
        copy("z", { allDay: true, multi: true, isStart: true, isEnd: false }),
      ],
      2: [copy("z", { allDay: true, multi: true, isStart: false, isEnd: true })],
    });
    const [wk] = buildMonthWeeks(days, { maxLanes: 1 });
    // z (longer, from col 1) is placed after x (col 0), so lane 0 holds x and
    // z; y is the one in lane 1, hidden.
    expect(wk.ribbons.map(r => r.event.id).sort()).toEqual(["x", "z"]);
    expect(wk.days.map(d => d.hiddenCount)).toEqual([0, 1, 0, 0, 0, 0, 0]);
  });

  it("folds the whole band into +N more with a cap of 0 lanes", () => {
    const [wk] = buildMonthWeeks(crowded(), { maxLanes: 0 });
    expect(wk.laneCount).toBe(0);
    expect(wk.ribbons).toEqual([]);
    expect(wk.days[2].hiddenCount).toBe(6);
    expect(wk.days[3].hiddenCount).toBe(1);
    expect(wk.days[2].timed).toHaveLength(1);
  });

  it("says how many of a day's hidden events are all-day ones", () => {
    const [wk] = buildMonthWeeks(crowded(), { maxLanes: 2, maxTimed: 0 });
    expect(wk.days[2].hiddenCount).toBe(5);
    expect(wk.days[2].hiddenAllDay).toBe(4);
    expect(wk.days[3].hiddenAllDay).toBe(0);
  });

  it("does not call a hidden multi-day timed event all day", () => {
    const days = week({
      0: [
        copy("a", { allDay: true, isStart: true, isEnd: true }),
        copy("red-eye", { multi: true, isStart: true, isEnd: false }),
      ],
      1: [copy("red-eye", { multi: true, isStart: false, isEnd: true })],
    });
    const [wk] = buildMonthWeeks(days, { maxLanes: 0 });
    expect(wk.days.map(d => d.hiddenCount).slice(0, 2)).toEqual([2, 1]);
    expect(wk.days.map(d => d.hiddenAllDay).slice(0, 2)).toEqual([1, 0]);
  });

  it("says how many timed events a day has, drawn or hidden (calvin-6yyl)", () => {
    for (const maxTimed of [0, 1, 5]) {
      const [wk] = buildMonthWeeks(crowded(), { maxLanes: 0, maxTimed });
      expect(wk.days[2].timedCount).toBe(1);
      // Only a folded ribbon.
      expect(wk.days[3].timedCount).toBe(0);
      expect(wk.days[3].hiddenCount).toBe(1);
    }
  });

  it("hides nothing without a cap", () => {
    const [wk] = buildMonthWeeks(crowded());
    expect(wk.laneCount).toBe(6);
    expect(wk.days[2].hiddenCount).toBe(0);
  });
});
