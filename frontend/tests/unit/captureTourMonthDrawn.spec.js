/**
 * The capture:tour month chooser must pick the month by what the dashboard
 * actually draws (CLV-536). This mounts the real CalendarView on the events the
 * demo seed produces (backend/app/demo/ics.py through the iCal parser) and
 * compares the ribbons it draws for the current and next month with what
 * chooseTourMonth predicted, in the zones and on the run dates where the
 * prediction used to disagree with the drawing.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";

vi.mock("vue-router", () => ({
  useRoute: () => ({ path: "/" }),
  useRouter: () => ({ push: vi.fn() }),
}));

import CalendarView from "@/components/CalendarView.vue";
import { useCalendarStore } from "@/stores/calendar";
import { useConfigStore } from "@/stores/config";
import { chooseTourMonth, TOUR_MIN_MONTH_BARS } from "../../scripts/capture-tour.mjs";

const ORIGINAL_TZ = process.env.TZ;
const HOUR_MS = 3_600_000;

/**
 * The seed's spanning events as the API serves them: all-day events start at
 * UTC midnight and end at 23:59:59.999 UTC of the last day (ical_parser.py);
 * timed events are the UTC instants ics.py writes. `today` is the backend's
 * date.today(), the local calendar date of the run.
 */
function seededEvents(today) {
  const utcDay = offset =>
    Date.UTC(today.getFullYear(), today.getMonth(), today.getDate() + offset);
  const allDay = (id, title, offset, days) => ({
    id,
    title,
    all_day: true,
    start: new Date(utcDay(offset)).toISOString(),
    end: new Date(utcDay(offset + days) - 1).toISOString(),
    source: "google",
  });
  const flightStart = utcDay(7) + 22 * HOUR_MS;
  return [
    allDay("conf", "Conference (Berlin)", 3, 3),
    allDay("holiday", "Public holiday", 10, 1),
    allDay("launch", "Product launch day", 14, 1),
    allDay("vacation", "Vacation", 20, 8),
    {
      id: "flight",
      title: "Overnight flight to NYC",
      all_day: false,
      start: new Date(flightStart).toISOString(),
      end: new Date(flightStart + 8 * HOUR_MS).toISOString(),
      source: "google",
    },
  ];
}

function drawnRibbons(wrapper) {
  const titles = wrapper
    .findAll(".calendar-grid .mv-strip .ribbon-title")
    .map(node => node.text().trim())
    .filter(Boolean);
  return new Set(titles).size;
}

/** What the month grid draws for the run day's month and for the one after it. */
async function drawnCurrentAndNext(today) {
  setActivePinia(createPinia());
  const calendar = useCalendarStore();
  calendar.fetchSources = vi.fn().mockResolvedValue({ sources: [] });
  calendar.fetchEvents = vi.fn().mockResolvedValue({ events: [] });
  calendar.sources = [];
  calendar.loading = false;
  const events = seededEvents(today);
  calendar.events = events;
  calendar.eventsBySourceKey["__all__"] = events;
  useConfigStore().showUI = true;
  calendar.setCurrentDate(new Date());

  const wrapper = mount(CalendarView, {
    props: {
      sourceIds: [],
      regionId: "r1",
      view: { mode: "month", rolling: false, weeks: 6, days: 7 },
      focused: true,
    },
  });
  await wrapper.vm.$nextTick();
  const current = drawnRibbons(wrapper);
  await wrapper.find('[aria-label="Next"]').trigger("click");
  await wrapper.vm.$nextTick();
  const next = drawnRibbons(wrapper);
  wrapper.unmount();
  return { current, next };
}

describe("capture tour month choice matches the drawn ribbons (CLV-536)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
  });

  afterEach(() => {
    vi.useRealTimers();
    if (ORIGINAL_TZ === undefined) delete process.env.TZ;
    else process.env.TZ = ORIGINAL_TZ;
  });

  // [zone, year, month (1-12), day]: the dates the two review findings name,
  // plus the committed assets' run date in each zone.
  const CASES = [
    ["Pacific/Auckland", 2026, 1, 21], // flight is a timed chip on 29 Jan
    ["Europe/Stockholm", 2026, 5, 18], // flight is 00:00-08:00 on one day
    ["Europe/Stockholm", 2027, 4, 19], // first failing Stockholm date of the year
    ["Pacific/Honolulu", 2026, 12, 21], // first failing Honolulu date
    ["Pacific/Honolulu", 2026, 12, 4],
    ["Pacific/Auckland", 2026, 12, 4],
    ["Europe/Stockholm", 2026, 12, 4],
    ["UTC", 2026, 12, 4],
  ];

  it.each(CASES)("%s on %i-%i-%i", async (zone, year, month, day) => {
    process.env.TZ = zone;
    vi.setSystemTime(new Date(year, month - 1, day, 12));
    const drawn = await drawnCurrentAndNext(new Date());
    const choice = chooseTourMonth(new Date());

    expect({ current: choice.current, next: choice.next }).toEqual(drawn);
    expect(choice.offset).toBe(drawn.next > drawn.current ? 1 : 0);
    expect(choice.count).toBe(Math.max(drawn.current, drawn.next));
    expect(choice.count).toBeGreaterThanOrEqual(TOUR_MIN_MONTH_BARS);
  });
});
