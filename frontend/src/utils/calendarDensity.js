/**
 * Auto events per day (CLV-49).
 *
 * The region no longer inherits a household-wide row count: Auto fits as many
 * event rows as the measured day cell allows, using the rendered chip's height.
 */

/** Fallback when no chip has rendered yet (the CSS chip is ~20px tall). */
export const DEFAULT_EVENT_ROW_HEIGHT = 20;

/**
 * A squeezed row's line height (CalendarTimedEvent: a list shorter than the row
 * gives the row its whole height at line-height 1.2). One line of the title at
 * this height is the least a row may be drawn at: below it the title is cut.
 */
export const SQUEEZED_ROW_LINE_HEIGHT = 1.2;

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
  if (height < Number(minRow)) return 0;
  return Math.max(1, Math.floor(height / row));
}

/**
 * How many ribbon lanes a month week may draw (calvin-efyr).
 *
 * Each week's day row keeps room for its chrome (padding, header) and one event
 * row; the ribbon bands share what is left. The row is a whole one (`row`) when
 * the month can give every week one with no bands at all, else one readable
 * line (`minRow`: a six-week month on the wall squeezes its rows anyway). Every
 * week gets the same cap, the largest one whose bands fit; past it a day's
 * hidden ribbons count in its "+N more". When even one lane per week does not
 * fit, the cap is 0 and the bands fold into "+N more" whole: a band costs every
 * day of its week, a folded ribbon only its own days. A band of n lanes is
 * `pad + n * lane + (n - 1) * gap`.
 *
 * @param {object} m
 * @param {number} m.height the month's measured height for weeks (px)
 * @param {number[]} m.laneCounts each week's lane count, uncapped
 * @param {number} m.lane one lane's height (px)
 * @param {number} m.gap the gap between lanes (px)
 * @param {number} m.pad the band's padding, top and bottom together (px)
 * @param {number} m.chrome a day row's padding, header, gaps and rule (px)
 * @param {number} m.row a whole event row (px); 0 when the month has no timed
 *   event, so a week keeps only its header
 * @param {number} m.minRow one readable line of a row (px), 0 if unknown
 * @returns {number} Infinity when nothing need be cut (or nothing is measured
 *   yet), else the lanes per week, 0 or more
 */
export function ribbonLaneCap({ height, laneCounts, lane, gap, pad, chrome, row, minRow }) {
  if (!(height > 0) || !laneCounts.length) return Infinity;
  const weeks = laneCounts.length;
  // Until a row has been measured, its line is unknown: keep whole rows.
  const line = minRow > 0 ? Math.min(row, minRow) : row;
  const target = weeks * (chrome + row) <= height ? row : line;
  const band = n => (n > 0 ? pad + n * lane + (n - 1) * gap : 0);
  const fits = n =>
    laneCounts.reduce((sum, count) => sum + band(Math.min(count, n)), 0) +
      weeks * (chrome + target) <=
    height;
  const most = Math.max(...laneCounts);
  if (fits(most)) return Infinity;
  for (let n = most - 1; n > 0; n--) if (fits(n)) return n;
  return 0;
}
