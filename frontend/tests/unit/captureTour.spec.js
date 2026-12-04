import { describe, expect, it } from "vitest";
import { buildTourIcs, serveTourIcs, TOUR_RUN_DAY_EVENT } from "../../scripts/capture-tour.mjs";

/** Return {summary, start} for every VEVENT in an iCal document. */
function parseEvents(ics) {
  return ics
    .split("BEGIN:VEVENT")
    .slice(1)
    .map(block => {
      const summary = block.match(/^SUMMARY:(.*)$/m)?.[1]?.trim() ?? "";
      const start = block.match(/^DTSTART(?:;[^:]*)?:(\d{8})/m)?.[1] ?? "";
      return { summary, start };
    });
}

function eventsOn(ics, isoDate) {
  const stamp = isoDate.replaceAll("-", "");
  return parseEvents(ics).filter(event => event.start === stamp);
}

// One full week, including the run date that exposed the bug: the feed used
// to have no event on Friday, Sunday or Tuesday, so the setup GIF ended on a
// day view without the calendar it had just added.
const WEEK = [
  "2026-11-30",
  "2026-12-01",
  "2026-12-02",
  "2026-12-03",
  "2026-12-04",
  "2026-12-05",
  "2026-12-06",
];

describe("capture tour feed", () => {
  it.each(WEEK)("has the run-day event on %s", isoDate => {
    const ics = buildTourIcs(new Date(`${isoDate}T12:00:00Z`));
    expect(eventsOn(ics, isoDate).map(event => event.summary)).toContain(TOUR_RUN_DAY_EVENT);
  });

  it("serves the run-day event through its real endpoint", async () => {
    const { server, port } = await serveTourIcs();
    try {
      const response = await fetch(`http://127.0.0.1:${port}/book-club.ics`);
      expect(response.ok).toBe(true);
      const today = new Date().toISOString().slice(0, 10);
      const ics = await response.text();
      expect(eventsOn(ics, today).map(event => event.summary)).toContain(TOUR_RUN_DAY_EVENT);
    } finally {
      await new Promise(resolve => server.close(resolve));
    }
  });
});
