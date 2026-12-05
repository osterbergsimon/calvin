import { afterEach, describe, expect, it } from "vitest";
import {
  buildTourIcs,
  chooseTourMonth,
  serveTourIcs,
  TOUR_MIN_MONTH_BARS,
  TOUR_RUN_DAY_EVENT,
} from "../../scripts/capture-tour.mjs";

const ORIGINAL_TZ = process.env.TZ;

afterEach(() => {
  if (ORIGINAL_TZ === undefined) delete process.env.TZ;
  else process.env.TZ = ORIGINAL_TZ;
});

// The capture runs wherever the owner's machine is, so the feed has to mean
// the same local wall-clock days in every zone.
const ZONES = ["UTC", "Pacific/Honolulu", "Europe/Stockholm", "Asia/Tokyo", "Pacific/Kiritimati"];

const pad = value => String(value).padStart(2, "0");

/** Return {summary, start} for every VEVENT in an iCal document. */
function parseEvents(ics) {
  return ics
    .split("BEGIN:VEVENT")
    .slice(1)
    .map(block => {
      const summary = block.match(/^SUMMARY:(.*)$/m)?.[1]?.trim() ?? "";
      const parts = block.match(/^DTSTART:(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z/m);
      const start = parts
        ? new Date(
            Date.UTC(
              Number(parts[1]),
              Number(parts[2]) - 1,
              Number(parts[3]),
              Number(parts[4]),
              Number(parts[5]),
              Number(parts[6])
            )
          )
        : null;
      return { summary, start };
    });
}

function localDay(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function eventsNamed(ics, summary) {
  return parseEvents(ics).filter(event => event.summary === summary);
}

// One full week, including the run date that exposed the bug: the feed used
// to have no event on Friday, Sunday or Tuesday, so the setup GIF ended on a
// day view without the calendar it had just added.
const RUN_DATES = [
  "2026-11-30T12:00:00Z",
  "2026-12-01T12:00:00Z",
  "2026-12-02T12:00:00Z",
  "2026-12-03T12:00:00Z",
  "2026-12-04T12:00:00Z",
  "2026-12-05T12:00:00Z",
  "2026-12-06T12:00:00Z",
  // A UTC/local date boundary: the browser's local day is not the UTC day.
  "2026-12-05T09:30:00Z",
  "2026-12-04T23:30:00Z",
];

describe("capture tour feed", () => {
  it.each(ZONES)("puts the run-day event on the local run day in %s", zone => {
    process.env.TZ = zone;
    for (const iso of RUN_DATES) {
      const runDay = new Date(iso);
      const ics = buildTourIcs(runDay);
      const [event] = eventsNamed(ics, TOUR_RUN_DAY_EVENT);
      expect(event, `${TOUR_RUN_DAY_EVENT} missing for ${iso}`).toBeDefined();
      expect(localDay(event.start), `${zone} ${iso}`).toBe(localDay(runDay));
      expect(event.start.getHours(), `${zone} ${iso}`).toBe(8);
    }
  });

  it.each(ZONES)("keeps recurring events on their local weekdays in %s", zone => {
    process.env.TZ = zone;
    const ics = buildTourIcs(new Date("2026-12-04T12:00:00Z"));
    const weekdays = name => [
      ...new Set(eventsNamed(ics, name).map(event => event.start.getDay())),
    ];
    expect(weekdays("Book club")).toEqual([3]);
    expect(weekdays("Farmers market")).toEqual([6]);
    expect(weekdays("Piano practice").sort()).toEqual([1, 4]);
  });

  it("serves the run-day event for a given local run day through its real endpoint", async () => {
    process.env.TZ = "Pacific/Honolulu";
    const runDay = new Date("2026-12-04T12:00:00Z");
    const { server, port } = await serveTourIcs(runDay);
    try {
      const response = await fetch(`http://127.0.0.1:${port}/book-club.ics`);
      expect(response.ok).toBe(true);
      const [event] = eventsNamed(await response.text(), TOUR_RUN_DAY_EVENT);
      expect(event).toBeDefined();
      expect(localDay(event.start)).toBe(localDay(runDay));
    } finally {
      await new Promise(resolve => server.close(resolve));
    }
  });
});

describe("capture tour month choice", () => {
  const CASES = [
    // Early in the month the seeded bars are still in the current month.
    { zone: "Pacific/Honolulu", instant: "2026-12-04T12:00:00Z", offset: 0 },
    // Late in the month they have moved into the next one.
    { zone: "Pacific/Honolulu", instant: "2026-12-31T20:00:00Z", offset: 1 },
    { zone: "Europe/Stockholm", instant: "2026-12-30T12:00:00Z", offset: 1 },
    // Mid-month enough bars are still in the current month.
    { zone: "Europe/Stockholm", instant: "2026-12-18T12:00:00Z", offset: 0 },
    // Local date boundary: neither instant is the UTC calendar date it starts on.
    { zone: "Pacific/Honolulu", instant: "2026-12-05T09:30:00Z", offset: 0 },
    { zone: "Asia/Tokyo", instant: "2026-12-04T23:30:00Z", offset: 0 },
    { zone: "Asia/Tokyo", instant: "2026-12-31T23:30:00Z", offset: 0 },
  ];

  it.each(CASES)(
    "chooses the month with the seeded bars in $zone at $instant",
    ({ zone, instant, offset }) => {
      process.env.TZ = zone;
      const choice = chooseTourMonth(new Date(instant));
      expect(choice.offset).toBe(offset);
      expect(choice.count).toBe(Math.max(choice.current, choice.next));
      expect(choice.count).toBeGreaterThanOrEqual(TOUR_MIN_MONTH_BARS);
    }
  );
});
