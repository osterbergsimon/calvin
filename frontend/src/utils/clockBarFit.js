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
