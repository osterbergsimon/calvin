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
 * @param {number} d.height the day's list with no "+N more" (px); 0 until it is
 *   measured
 * @param {number} [d.countLine] what a "+N more" on a line of its own takes from
 *   the list (a narrow cell). It is there only when something is hidden, so a
 *   day whose events all fit without it shows them all.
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
  if (!(height > 0) || !(countLine > 0)) return fit(height);
  if (!hiddenRibbons && fit(height) >= timed) return timed;
  // A list the count uses up is measured, and holds nothing.
  return fit(Math.max(height - countLine, TOLERANCE_PX));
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
 * "+N more". A week's band folds (0 lanes) only when the day numbers and the
 * counts' own lines would not fit beside one lane each: then only as many weeks
 * fold as the height needs, the current one last (calvin-tcml). A band of n
 * lanes is `pad + n * lane + (n - 1) * gap`.
 *
 * In a narrow cell a "+N more" has a line of its own, about as tall as a row
 * (calvin-rger). A day with one event hides nothing once it is drawn: its row
 * takes the count's place, gap and all, so every week with such a day gets that
 * row before any week gets a busier day's, which needs both lines.
 *
 * @param {object} m
 * @param {number} m.height the month's measured height for weeks (px)
 * @param {{lanes: number, days: {timed: number, lanes: number}[], current: boolean, head: number, chrome: number, hang?: number}[]} m.weeks
 *   each week's lane count (uncapped), each day's timed events and the lanes its
 *   ribbons reach, whether it holds today, its day row with no list and no
 *   count's line (`head`: top padding, header, rule), that plus the list's gap
 *   and the bottom padding (`chrome`), and how far a holiday's name reaches under
 *   the header (`hang`): any row or count has that room; an empty week gets it
 *   from what rows and ribbons leave, or its name is not drawn
 * @param {number} m.lane one lane's height (px)
 * @param {number} m.gap the gap between lanes (px)
 * @param {number} m.pad the band's padding, top and bottom together (px)
 * @param {number} m.listGap the gap between a day's header and its list (px)
 * @param {number} m.row a whole timed row (px)
 * @param {number} m.line the least a timed row is drawn at (px)
 * @param {number} [m.countLine] a count's own line under the day number (px); 0
 *   when it stands beside the number
 * @returns {{maxLanes: number|number[], basis: number[]|null, nameless?: boolean[]}}
 *   the lanes a week may draw (Infinity: no cut), one number for all or, when some
 *   weeks fold, one per week; when the day rows are not uniform, each one's height;
 *   and, when some week has no room for a holiday's name, which ones
 */
export function planMonthRows({
  height,
  weeks,
  lane,
  gap,
  pad,
  listGap,
  row,
  line,
  countLine = 0,
}) {
  if (!(height > 0) || !weeks.length) return { maxLanes: Infinity, basis: null };
  const room = height + TOLERANCE_PX;
  const most = Math.max(...weeks.map(week => week.lanes));
  const sum = values => values.reduce((total, value) => total + value, 0);
  const band = (week, n) => {
    const lanes = Math.min(week.lanes, n);
    return lanes > 0 ? pad + lanes * lane + (lanes - 1) * gap : 0;
  };
  const bands = n => sum(weeks.map(week => band(week, n)));
  const rowRoom = listGap + line;
  const hasRows = week => week.days.some(day => day.timed > 0);
  const hides = (day, n) => day.timed > 1 || day.lanes > n;
  // What a week's day row holds under its numbers with n lanes drawn: only its
  // counts; a row in the count's place, on a day that hides nothing else; or a
  // row in every day with timed events, with the count's line where it has one.
  const counts = (week, n) =>
    week.days.some(day => day.timed > 0 || day.lanes > n) ? countLine : 0;
  const swapped = (week, n) => {
    if (!countLine) return Math.max(counts(week, n), hasRows(week) ? rowRoom : 0);
    const swaps = week.days.some(day => day.timed > 0 && !hides(day, n));
    return Math.max(counts(week, n), swaps ? line : 0);
  };
  const full = (week, n) =>
    countLine && week.days.some(day => day.timed > 0 && hides(day, n))
      ? countLine + rowRoom
      : swapped(week, n);

  const heads = sum(weeks.map(week => week.head));
  // The fewest lanes a week is cut to, unless the numbers and counts need more.
  const least = Math.min(most, 1);
  // The most lanes that leave the day rows what they need beside them, or -1.
  const lanesBeside = need => {
    for (let n = most; n >= least; n--) if (bands(n) + need(n) <= room) return n;
    return -1;
  };
  const cap = n => (n >= most ? Infinity : n);

  const days = weeks.flatMap(week => week.days);
  const chrome = Math.max(...weeks.map(week => week.chrome));
  // One height for every day row: the tallest day's, a row and a count's line
  // where a day may need both.
  const uniform = (target, n) =>
    Math.max(
      target,
      ...days.map(day => (day.timed > 0 ? target : 0) + (hides(day, n) ? countLine : 0))
    );
  for (const target of weeks.some(hasRows) ? [Math.max(row, line), line] : [0]) {
    const n = lanesBeside(lanes => weeks.length * (chrome + uniform(target, lanes)));
    if (n >= 0) return { maxLanes: cap(n), basis: null };
  }

  const all = lanesBeside(lanes => heads + sum(weeks.map(week => full(week, lanes))));
  const n = all >= 0 ? all : least;
  const order = weekPriority(weeks);
  const lanes = weeks.map(() => n);
  const spent = (week, k) => counts(week, k) + band(week, k);
  let left = room - heads - sum(weeks.map(week => spent(week, n)));
  // Too low for a lane in every week: fold where it frees the most, so the
  // fewest weeks lose their ribbon, then in the order opposite to the rows'.
  if (left < 0) {
    const frees = week => spent(week, n) - spent(week, 0);
    const current = i => (weeks[i].current ? 1 : 0);
    const folds = [...order]
      .reverse()
      .filter(i => frees(weeks[i]) > 0)
      .sort((a, b) => current(a) - current(b) || frees(weeks[b]) - frees(weeks[a]));
    const folded = [];
    for (const i of folds) {
      if (left >= 0) break;
      lanes[i] = 0;
      left += frees(weeks[i]);
      folded.unshift(i);
    }
    // The last fold may free more than was missing: undo the ones it covers.
    for (const i of folded) {
      if (left < frees(weeks[i])) continue;
      lanes[i] = n;
      left -= frees(weeks[i]);
    }
  }
  const held = weeks.map((week, i) => counts(week, lanes[i]));
  for (const need of [swapped, full]) {
    for (const i of order) {
      const more = need(weeks[i], lanes[i]) - held[i];
      if (left < more) continue;
      held[i] += more;
      left -= more;
    }
  }
  // A holiday's name takes only what rows and ribbons leave. The weeks share that,
  // and a share that holds every name needs no room of its own.
  const lacks = i => (weeks[i].hang ?? 0) - held[i];
  const cutsName = i => lacks(i) > Math.max(0, left) / weeks.length + TOLERANCE_PX;
  if (order.some(cutsName)) {
    for (const i of order) {
      const more = lacks(i);
      if (more <= 0 || left < more) continue;
      held[i] += more;
      left -= more;
    }
  }
  const basis = weeks.map((week, i) => week.head + held[i]);
  const nameless = weeks.map((_, i) => cutsName(i));
  return {
    maxLanes: lanes.includes(0) && n > 0 ? lanes.map(k => k && cap(k)) : cap(n),
    basis,
    nameless: nameless.includes(true) ? nameless : undefined,
  };
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// What the plan is made from, never less than an earlier look in the same fit
// saw: a count's line is known only while a count is drawn, and a title's only
// while a title is, and a row in a count's place has no gap over it. It can only
// grow, so the fit cannot go round.
function growPlan(plan, seen) {
  if (!plan) return seen;
  const most = (now, before = 0) => (now > before + TOLERANCE_PX ? now : before);
  return {
    ...seen,
    listGap: most(seen.listGap, plan.listGap),
    row: most(seen.row, plan.row),
    minRow: most(seen.minRow, plan.minRow),
    countLine: most(seen.countLine, plan.countLine),
    weeks: seen.weeks.map((week, i) => ({
      head: most(week.head, plan.weeks[i]?.head),
      chrome: most(week.chrome, plan.weeks[i]?.chrome),
      hang: most(week.hang ?? 0, plan.weeks[i]?.hang),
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
 * @param {number} [m.passes] the most looks to take, 2 or more. A fit takes
 *   three, and two more when a count turns out to have a line of its own; the
 *   limit makes sure it ends, always on a month whose days are cut.
 * @returns {Promise<object|null>} what the page measures once it is fitted, or
 *   null when the fit was given up
 */
export async function settleMonthRows({ show, read, passes = 12 }) {
  let plan = null;
  let lists = null;
  for (let left = passes; ; left--) {
    if (!(await show({ plan, lists }))) return null;
    const seen = read();
    if (!seen || left <= 1) return seen;
    const grown = growPlan(plan, seen.plan);
    // The last two looks keep their plan: one to measure its lists, one to cut.
    if (left > 2 && !same(grown, plan)) {
      plan = grown;
      lists = null;
    } else if (lists) {
      return seen;
    } else {
      lists = seen.lists;
    }
  }
}
