/**
 * The calendar days an event covers, as local-midnight Dates the grid can
 * compare with its own cells (calvin-w3v5).
 *
 * An all-day event is a run of calendar dates, not an instant. The API sends
 * it as UTC midnights (backend/app/utils/ical_parser.py): `start` is 00:00Z of
 * the first day and `end` lies inside the last day (23:59:59.999999Z). Read
 * with local getters, that start is the previous evening west of UTC and that
 * end is the next morning east of it, so the date is read in UTC and then
 * re-stamped as the same date at local midnight. The day count is taken from
 * the UTC span, which no local clock change can stretch.
 *
 * A timed event is an instant: its days are the local dates of its start and
 * end.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const BARE_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

const localMidnight = date => new Date(date.getFullYear(), date.getMonth(), date.getDate());

/** The UTC calendar date of an instant, as that date's local midnight. */
export function utcDateAsLocal(value) {
  const d = new Date(value);
  return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

/** The first and last calendar day of an event, both local midnights. */
export function eventDayRange(event) {
  if (!event.all_day) {
    return {
      first: localMidnight(new Date(event.start)),
      last: localMidnight(new Date(event.end)),
    };
  }
  const first = utcDateAsLocal(event.start);
  const span = new Date(event.end).getTime() - new Date(event.start).getTime();
  const extraDays = Math.max(0, Math.floor(span / DAY_MS));
  const last = new Date(first.getFullYear(), first.getMonth(), first.getDate() + extraDays);
  return { first, last };
}

/** The event's first calendar day as a local midnight. */
export const eventFirstDay = event => eventDayRange(event).first;

/** Whether the event covers more than one calendar day. */
export function isMultiDayEvent(event) {
  const { first, last } = eventDayRange(event);
  return first.getTime() !== last.getTime();
}

/** Whether the event covers the local calendar day of `date`. */
export function eventCoversDay(event, date) {
  const { first, last } = eventDayRange(event);
  const day = localMidnight(new Date(date)).getTime();
  return first.getTime() <= day && day <= last.getTime();
}

/**
 * The wire start and end of an all-day event on the local calendar day of
 * `date`: that date at 00:00Z, and the last moment of it in UTC.
 */
export function allDayBoundsFor(date) {
  const d = new Date(date);
  const start = Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  return {
    start: new Date(start).toISOString(),
    end: new Date(start + DAY_MS - 1).toISOString(),
  };
}

/**
 * A date value as a Date. A bare `YYYY-MM-DD` is a calendar date, so it is that
 * date's local midnight; `new Date("YYYY-MM-DD")` would read it as UTC
 * midnight, the previous day west of UTC. Anything else parses as usual.
 */
export function parseDateValue(value) {
  if (value instanceof Date) return value;
  const bare = typeof value === "string" ? BARE_DATE.exec(value) : null;
  if (bare) return new Date(Number(bare[1]), Number(bare[2]) - 1, Number(bare[3]));
  return new Date(value);
}
