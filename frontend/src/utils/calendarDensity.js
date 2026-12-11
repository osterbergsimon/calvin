/**
 * Auto events per day (CLV-49).
 *
 * The region no longer inherits a household-wide row count: Auto fits as many
 * event rows as the measured day cell allows, using the rendered chip's height.
 */

/** Fallback when no chip has rendered yet (the CSS chip is ~20px tall). */
export const DEFAULT_EVENT_ROW_HEIGHT = 20;

/**
 * @param {number} cellHeight measured height available for event rows
 * @param {number} [rowHeight] measured height of one rendered chip
 * @returns {number} at least 1
 */
export function autoVisibleEventCount(cellHeight, rowHeight = DEFAULT_EVENT_ROW_HEIGHT) {
  const height = Number(cellHeight);
  const row = Number(rowHeight) > 0 ? Number(rowHeight) : DEFAULT_EVENT_ROW_HEIGHT;
  if (!(height > 0)) return 1;
  return Math.max(1, Math.floor(height / row));
}

/**
 * How many ribbon lanes a month week may draw (calvin-efyr).
 *
 * Each week's day row keeps room for its header and one event row (`dayMin`);
 * the ribbon bands share what is left. Every week gets the same cap, the
 * largest one whose bands fit; past it a day's hidden ribbons count in its
 * "+N more". A band of n lanes is `pad + n * lane + (n - 1) * gap`.
 *
 * @param {object} m
 * @param {number} m.height the month's measured height for weeks (px)
 * @param {number[]} m.laneCounts each week's lane count, uncapped
 * @param {number} m.lane one lane's height (px)
 * @param {number} m.gap the gap between lanes (px)
 * @param {number} m.pad the band's padding, top and bottom together (px)
 * @param {number} m.dayMin a day row's header and one event row (px)
 * @returns {number} Infinity when nothing need be cut (or nothing is measured
 *   yet), else at least 1
 */
export function ribbonLaneCap({ height, laneCounts, lane, gap, pad, dayMin }) {
  if (!(height > 0) || !laneCounts.length) return Infinity;
  const band = n => (n > 0 ? pad + n * lane + (n - 1) * gap : 0);
  const fits = n =>
    laneCounts.reduce((sum, count) => sum + band(Math.min(count, n)), 0) +
      laneCounts.length * dayMin <=
    height;
  const most = Math.max(...laneCounts);
  if (fits(most)) return Infinity;
  for (let n = most - 1; n > 1; n--) if (fits(n)) return n;
  return 1;
}
