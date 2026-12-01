// The clock bar's readability floor (CLV-514).
//
// A crowded bar shrinks plugin tiles before anything else gives way. Past a
// point a value is only an ellipsis, or a fragment of a word, which reads as
// noise rather than data. A value that is cut may keep its cell only while it
// still shows about four characters; below that the whole cell is dropped and
// its divider goes with it. A value that fits whole is always kept, however
// short: the Yr tile's "2°" stays.

export const CLOCK_BAR_MIN_VALUE_CHARS = 4;

/**
 * The width of the readable part of a value: its first
 * `CLOCK_BAR_MIN_VALUE_CHARS` characters, or the whole value when shorter.
 *
 * `naturalWidth` is the value's unclipped width, so the floor tracks the real
 * font and the value's own characters instead of a guessed character width.
 */
export function clockBarValueFloorWidth(
  naturalWidth,
  charCount,
  floorChars = CLOCK_BAR_MIN_VALUE_CHARS
) {
  if (!(naturalWidth > 0) || !(charCount > 0)) return 0;
  return naturalWidth * (Math.min(floorChars, charCount) / charCount);
}

/**
 * Whether a value is below the readability floor.
 *
 * A value that fits whole is never unreadable, even when it is shorter than
 * the floor; only a cut value is measured against the floor. `visibleWidth`
 * is what the bar actually paints, after every clipping ancestor.
 */
export function isClockBarValueUnreadable({
  naturalWidth,
  visibleWidth,
  charCount,
  floorChars = CLOCK_BAR_MIN_VALUE_CHARS,
}) {
  if (!(naturalWidth > 0) || !(charCount > 0)) return false;
  if (visibleWidth + 0.5 >= naturalWidth) return false;
  return visibleWidth + 0.5 < clockBarValueFloorWidth(naturalWidth, charCount, floorChars);
}

/**
 * Which cells a crowded bar leaves out. Cells are given in bar order, each
 * flagged short (its value is no longer than the floor, so it is only readable
 * whole). `fits(dropped)` says whether the bar with those cells left out draws
 * no value under the floor.
 *
 * The order is fixed: long values go first, from the end of the bar, and short
 * ones only when no long one is left. Then every dropped cell gets one chance
 * to come back, the last to be given up first (short ones from the start of
 * the bar, then long ones), so a cell is not lost to a squeeze that a later
 * drop already solved. The answer depends on the arguments alone.
 */
export function planClockBarDrops(shortCells, fits) {
  const dropped = new Set();
  if (fits(dropped)) return dropped;
  const indices = shortCells.map((_, index) => index);
  const short = indices.filter(index => shortCells[index]);
  const long = indices.filter(index => !shortCells[index]);
  for (const index of [...long.reverse(), ...short.slice().reverse()]) {
    dropped.add(index);
    if (fits(dropped)) break;
  }
  for (const index of [...short, ...long.slice().reverse()]) {
    if (!dropped.delete(index)) continue;
    if (!fits(dropped)) dropped.add(index);
  }
  return dropped;
}
