/**
 * Auto events per day (CLV-49).
 *
 * The region no longer inherits a household-wide row count: Auto fits as many
 * event rows as the measured day cell allows, using the rendered chip's height.
 */

/** A whole timed row before one has been measured: CalendarTimedEvent's min-height. */
export const DEFAULT_EVENT_ROW_HEIGHT = 24;

/**
 * The least a timed row is drawn at, in ems of its title: the line height
 * CalendarTimedEvent gives a squeezed row. Under it the title's clip cuts the
 * descenders, and far under it the glyphs (the 4px "Uentist" slivers).
 */
export const MIN_ROW_EMS = 1.2;

// Layout works in fractions of a pixel; a row this much short is a whole row.
const TOLERANCE_PX = 0.05;

/**
 * @param {number} cellHeight measured height available for event rows
 * @param {number} [rowHeight] measured height of one rendered chip
 * @param {number} [minRow] the least height a row is drawn at (one readable
 *   line); a measured list shorter than it shows no row, and its events count
 *   in "+N more" (calvin-efyr)
 * @returns {number} 1 before the list is measured, 0 when it cannot hold one
 *   readable line, else at least 1
 */
export function autoVisibleEventCount(
  cellHeight,
  rowHeight = DEFAULT_EVENT_ROW_HEIGHT,
  minRow = 0
) {
  const height = Number(cellHeight);
  const row = Number(rowHeight) > 0 ? Number(rowHeight) : DEFAULT_EVENT_ROW_HEIGHT;
  if (!(height > 0)) return 1;
  if (height < Number(minRow) - TOLERANCE_PX) return 0;
  return Math.max(1, Math.floor((height + TOLERANCE_PX) / row));
}

/**
 * The timed rows one month day draws, from its own list (calvin-dvj6): a day
 * whose list is short folds its own rows and no other day's. Heights include
 * the list's gap once, as n rows need n * row + (n - 1) * gap.
 *
 * @param {object} d
 * @param {number} d.height the day's list (px); 0 until it is measured
 * @param {number} [d.countLine] what a "+N more" on a line of its own takes from
 *   the list (a phone cell). It goes when nothing is hidden, so a day whose
 *   events all fit without it shows them all.
 * @param {number} d.timed how many timed events the day has
 * @param {number} [d.hiddenRibbons] all-day events its count holds anyway
 * @param {number} d.row a whole row (px)
 * @param {number} d.minRow the least a row is drawn at (px)
 * @param {number|null} [d.fixed] the region's own "events per day", if set
 * @returns {number} rows to draw, 0 or more
 */
export function visibleTimedRows({
  height,
  countLine = 0,
  timed,
  hiddenRibbons = 0,
  row,
  minRow,
  fixed = null,
}) {
  const fit = list => {
    const auto = autoVisibleEventCount(list, row, minRow);
    return fixed === null || auto === 0 ? auto : fixed;
  };
  if (height > 0 && countLine > 0 && !hiddenRibbons && fit(height + countLine) >= timed) {
    return timed;
  }
  return fit(height);
}

// Which weeks get a timed row first when not all can: the current one, the
// weeks after it, then back from it. Without a current week, from the top.
function weekPriority(weeks) {
  const now = weeks.findIndex(week => week.current);
  const order = weeks.map((_, i) => i);
  return now < 0 ? order : [...order.slice(now), ...order.slice(0, now).reverse()];
}

/**
 * How a month's height is spent, week by week (calvin-0wme). In order, each
 * week gets its day numbers, one ribbon lane, one timed row, more lanes.
 *
 * While every week can hold one row at the same height, the day rows are
 * uniform (`basis` null): whole rows with as many lanes as fit, else readable
 * lines. When they cannot, each week is as tall as what it holds, so a week
 * with no timed event leaves its row's room to those that have some; when that
 * is still too little, `weekPriority` says whose timed events count in
 * "+N more". The bands fold (0 lanes) only when the day numbers would not fit
 * beside one lane each. A band of n lanes is `pad + n * lane + (n - 1) * gap`.
 *
 * @param {object} m
 * @param {number} m.height the month's measured height for weeks (px)
 * @param {{lanes: number, timed: boolean, current: boolean, head: number, chrome: number}[]} m.weeks
 *   each week's lane count (uncapped), whether it has timed events, whether it
 *   holds today, its day row with no list (`head`: top padding, header, rule),
 *   and that plus the list's gap and the bottom padding (`chrome`)
 * @param {number} m.lane one lane's height (px)
 * @param {number} m.gap the gap between lanes (px)
 * @param {number} m.pad the band's padding, top and bottom together (px)
 * @param {number} m.listGap the gap between a day's header and its list (px)
 * @param {number} m.row a whole timed row (px)
 * @param {number} m.line the least a timed row is drawn at (px)
 * @returns {{maxLanes: number, basis: number[]|null}} the lanes a week may draw
 *   (Infinity: no cut) and, when the day rows are not uniform, each one's height
 */
export function planMonthRows({ height, weeks, lane, gap, pad, listGap, row, line }) {
  if (!(height > 0) || !weeks.length) return { maxLanes: Infinity, basis: null };
  const room = height + TOLERANCE_PX;
  const most = Math.max(...weeks.map(week => week.lanes));
  const sum = values => values.reduce((total, value) => total + value, 0);
  const bands = n =>
    sum(
      weeks.map(week => {
        const lanes = Math.min(week.lanes, n);
        return lanes > 0 ? pad + lanes * lane + (lanes - 1) * gap : 0;
      })
    );
  const heads = sum(weeks.map(week => week.head));
  // The fewest lanes a week is cut to: one, unless the numbers need the room.
  const least = Math.min(most, heads + bands(1) <= room ? 1 : 0);
  // The most lanes that leave `rest` px for the day rows, or -1.
  const lanesBeside = rest => {
    for (let n = most; n >= least; n--) if (bands(n) + rest <= room) return n;
    return -1;
  };
  const cap = n => (n >= most ? Infinity : n);

  const hasTimed = weeks.some(week => week.timed);
  const chrome = Math.max(...weeks.map(week => week.chrome));
  for (const target of hasTimed ? [Math.max(row, line), line] : [0]) {
    const n = lanesBeside(weeks.length * (chrome + target));
    if (n >= 0) return { maxLanes: cap(n), basis: null };
  }

  const rowRoom = listGap + line;
  const timedWeeks = weeks.filter(week => week.timed).length;
  const all = lanesBeside(heads + timedWeeks * rowRoom);
  const n = all >= 0 ? all : least;
  let left = room - heads - bands(n);
  const basis = weeks.map(week => week.head);
  for (const i of weekPriority(weeks)) {
    if (!weeks[i].timed || left < rowRoom) continue;
    basis[i] += rowRoom;
    left -= rowRoom;
  }
  return { maxLanes: cap(n), basis };
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// What the plan is made from, never less than an earlier look in the same fit
// saw: a header with a count under its number needs its line whether or not the
// plan it leads to still shows that count, and a title's line is known only
// while a title is drawn. It can only grow, so the fit cannot go round.
function growPlan(plan, seen) {
  if (!plan) return seen;
  return {
    ...seen,
    row: Math.max(plan.row, seen.row),
    minRow: Math.max(plan.minRow, seen.minRow),
    weeks: seen.weeks.map((week, i) => ({
      head: Math.max(week.head, plan.weeks[i]?.head ?? 0),
      chrome: Math.max(week.chrome, plan.weeks[i]?.chrome ?? 0),
    })),
  };
}

/**
 * Fit the month's rows to what is on the page (CLV-597). It always starts from
 * the month with nothing cut, plans the weeks first, and cuts a day's rows only
 * by its list as that plan draws it, so the answer follows from the sizes alone:
 * not from the rows shown before, nor from when a browser reports a resize.
 *
 * @param {object} m
 * @param {(fit: {plan: object|null, lists: object[]|null}) => Promise<boolean>} m.show
 *   put a fit on the page (`lists` null: no day's rows are cut); false when a
 *   newer fit has taken over
 * @param {() => {plan: object, lists: object[]}|null} m.read measure the page as
 *   it is now; null when the month is not drawn
 * @param {number} [m.passes] the most looks to take. A fit settles in three to
 *   seven; the limit only makes sure it ends.
 * @returns {Promise<object|null>} what the page measures once it is fitted, or
 *   null when the fit was given up
 */
export async function settleMonthRows({ show, read, passes = 12 }) {
  let fit = { plan: null, lists: null };
  let seen = null;
  for (let pass = 0; pass < passes; pass++) {
    if (!(await show(fit))) return null;
    seen = read();
    if (!seen) return null;
    const plan = growPlan(fit.plan, seen.plan);
    const next = same(plan, fit.plan) ? { plan, lists: seen.lists } : { plan, lists: null };
    if (same(next, fit)) return seen;
    // The last look has no pass left to show what it would change.
    if (pass < passes - 1) fit = next;
  }
  return seen;
}
