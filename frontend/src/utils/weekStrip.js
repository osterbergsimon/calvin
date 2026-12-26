/**
 * How a week strip is spaced, from its width and its number of days: one
 * decision for the gap between the days, the day cells' side padding and the
 * chips' (calvin-zv6c), on a phone, a wall and a region of either (calvin-96bx).
 *
 * Each step gives more of the column to the text, and is taken when the one
 * before it no longer holds the words it should. Widths in rem are of text, at
 * the chip's 0.75rem.
 */

/** A day's gap, two cell paddings and two chip paddings, each in rem. */
const SPACE = { wide: 0.5, snug: 0.25 };
const SPACES_PER_DAY = 5;
/** The cell's 1px and the chip's 2px border, on both sides. */
const BORDERS_PX = 6;
/** A narrow column: those borders and 1px on each side of the text. */
const NARROW_PX = 8;

/** "Föräldraledig", "appointment": the long words of an ordinary week. */
const LONG_WORD_REM = 4.6;
/** "Football", and "Swimming" in a narrow enough font: under this the chip takes the phone's `--text-dense`. */
const COMMON_WORD_REM = 3.6;
/** "School" at `--text-dense`: under this a column holds no word at all. */
const LEAST_WORD_REM = 1.875;

const DAYS_PER_ROW = 7;

/**
 * @param {object} s
 * @param {number} s.width the strip's width inside the calendar's padding (px)
 * @param {number} s.days the days it shows
 * @param {number} [s.rem] the root font size (px)
 * @returns {{columns: number, spacing: "wide"|"snug"|"narrow", dense: boolean}}
 *   the days in a row (all, or seven when that leaves no column a word), the
 *   spacing step, and whether the chips take the phone's smaller type
 */
export function weekStripLayout({ width, days, rem = 16 }) {
  if (!(width > 0)) return { columns: days, spacing: "wide", dense: false };
  const holds = (columns, word, lost) => width / columns - lost >= word * rem;
  const columns =
    days > DAYS_PER_ROW && !holds(days, LEAST_WORD_REM, NARROW_PX) ? DAYS_PER_ROW : days;
  const spacing =
    ["wide", "snug"].find(step =>
      holds(columns, LONG_WORD_REM, SPACES_PER_DAY * SPACE[step] * rem + BORDERS_PX)
    ) ?? "narrow";
  return {
    columns,
    spacing,
    dense: spacing === "narrow" && !holds(columns, COMMON_WORD_REM, NARROW_PX),
  };
}

// Layout works in fractions of a pixel; an event this much too tall still fits.
const TOLERANCE_PX = 0.05;

/**
 * What one day of a wrapped strip shows: the events that fit whole, in order; the
 * rest count in its "+N more". A first title too tall for the day is cut to whole
 * lines, so a day with events shows one wherever a line of it fits within the day's
 * equal share of the height (in a low strip a day may show only its count, calvin-p2nd).
 *
 * @param {object} d
 * @param {number[]} d.heights each event's chip, uncut (px)
 * @param {number} d.room the day's list under a "+N more" (px)
 * @param {number} d.countLine what the count takes from the list when it has a
 *   line of its own (px); a day that shows everything has that too
 * @param {number} d.gap the gap between chips (px)
 * @param {number} d.line a line of a chip's title (px)
 * @param {number} d.chrome a chip's padding and borders, top and bottom (px)
 * @returns {{shown: number, lines: number|null}} the events to draw, and the lines
 *   to cut the first one's title to (null: all of it)
 */
export function fitWeekDay({ heights, room, countLine, gap, line, chrome }) {
  const fits = (n, list) =>
    heights.slice(0, n).reduce((sum, height) => sum + height + gap, -gap) <= list + TOLERANCE_PX;
  const all = heights.length;
  if (!all || fits(all, room + countLine)) return { shown: all, lines: null };
  let shown = all - 1;
  while (shown > 0 && !fits(shown, room)) shown -= 1;
  if (shown) return { shown, lines: null };
  const list = all === 1 ? room + countLine : room;
  const lines = Math.floor((list - chrome + TOLERANCE_PX) / line);
  return lines >= 1 ? { shown: 1, lines } : { shown: 0, lines: null };
}

/**
 * What the days of a wrapped strip show. Each day first gets what fits its cell
 * while the rows have equal shares (`fitWeekDay`). A row that cuts its events may
 * then need less than its share: what is left goes to the events that fit in it, one
 * a day at a time, today's row first.
 *
 * @param {object} s
 * @param {object[]} s.days each day, in order, as `fitWeekDay` takes it, and its
 *   cell's height (`cell`, px), measured with every event and a count in place
 * @param {number} s.columns the days in a row
 * @param {number} [s.first] the row that gets the first choice
 * @returns {{shown: number, lines: number|null}[]} each day's, as `fitWeekDay` gives it
 */
export function fitWeekRows({ days, columns, first = 0 }) {
  const cuts = days.map(fitWeekDay);
  const need = (day, { shown, lines }) => {
    const drawn = lines ? [day.chrome + lines * day.line] : day.heights.slice(0, shown);
    const list = drawn.reduce((sum, height) => sum + height + day.gap, drawn.length ? -day.gap : 0);
    const count = shown < day.heights.length ? day.countLine : 0;
    return day.cell - day.room - day.countLine + count + list;
  };
  const rowOf = i => Math.floor(i / columns);
  const rows = Array.from({ length: Math.ceil(days.length / columns) }, (_, row) => row);
  const total = of => rows.reduce((sum, row) => sum + Math.max(...days.map(of(row))), 0);
  const height = total(row => (day, i) => (rowOf(i) === row ? day.cell : 0));
  const needed = () => total(row => (day, i) => (rowOf(i) === row ? need(day, cuts[i]) : 0));

  const order = days.map((_, i) => i).sort((a, b) => (rowOf(b) === first) - (rowOf(a) === first));
  for (let grew = true; grew; ) {
    grew = false;
    for (const i of order) {
      const cut = cuts[i];
      if (!cut.lines && cut.shown >= days[i].heights.length) continue;
      cuts[i] = { shown: cut.lines ? 1 : cut.shown + 1, lines: null };
      if (needed() <= height + TOLERANCE_PX) grew = true;
      else cuts[i] = cut;
    }
  }
  return cuts;
}
