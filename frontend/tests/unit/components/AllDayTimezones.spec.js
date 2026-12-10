/**
 * calvin-w3v5: an all-day event is a run of calendar dates, not an instant.
 *
 * The API sends an all-day day as UTC midnights (backend/app/utils/ical_parser.py):
 * the first day at 00:00Z, the end inside the last day at 23:59:59.999999Z.
 * Read with local getters, that start is the previous evening west of UTC, and
 * that end is the next day east of it, so every all-day surface drew a day off
 * in one direction or the other. Each case runs in a UTC-negative zone, UTC, a
 * UTC-positive zone and a zone whose clocks change inside the event (Stockholm,
 * 25 Oct 2026). Node re-reads `process.env.TZ` on assignment.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import { setActivePinia, createPinia } from "pinia";
vi.mock("vue-router", () => ({
  useRoute: () => ({ path: "/" }),
  useRouter: () => ({ push: vi.fn() }),
}));
import CalendarView from "@/components/CalendarView.vue";
import EventDetailPanel from "@/components/EventDetailPanel.vue";
import { useCalendarStore } from "@/stores/calendar";
import { useConfigStore } from "@/stores/config";
import { applyFormat } from "@/utils/formatters";

// The wire shape of an all-day event.
const allDay = (id, title, first, last) => ({
  id,
  title,
  start: `${first}T00:00:00Z`,
  end: `${last}T23:59:59.999999Z`,
  all_day: true,
  source: "s1",
});
const BIRTHDAY = allDay("bday", "Birthday", "2026-10-01", "2026-10-01");
const INSET = allDay("inset", "Training day", "2026-10-09", "2026-10-09");
// Fri 23 to Mon 26: crosses a week row and Stockholm's clock change.
const BREAK = allDay("break", "Autumn break", "2026-10-23", "2026-10-26");
const HALLOWEEN = allDay("hall", "Halloween", "2026-10-31", "2026-10-31");
const EVENTS = [BIRTHDAY, INSET, BREAK, HALLOWEEN];

const ZONES = ["Pacific/Honolulu", "UTC", "Pacific/Auckland", "Europe/Stockholm"];

describe.each(ZONES)("all-day events in %s", zone => {
  let savedTz;
  beforeAll(() => {
    savedTz = process.env.TZ;
    process.env.TZ = zone;
  });
  afterAll(() => {
    if (savedTz === undefined) delete process.env.TZ;
    else process.env.TZ = savedTz;
  });

  let calendar;
  beforeEach(() => {
    setActivePinia(createPinia());
    calendar = useCalendarStore();
    calendar.fetchSources = vi.fn().mockResolvedValue({ sources: [] });
    calendar.fetchEvents = vi.fn().mockResolvedValue({ events: [] });
    calendar.events = EVENTS;
    calendar.eventsBySourceKey["__all__"] = EVENTS;
    calendar.sources = [{ id: "s1", name: "Family", color: "#275f86" }];
    calendar.loading = false;
    calendar.setCurrentDate(new Date(2026, 9, 15));
  });

  const mountView = async mode => {
    const w = mount(CalendarView, {
      props: { sourceIds: [], regionId: "r1", view: { mode, rolling: false } },
    });
    await flushPromises();
    return w;
  };

  // The days of this month each ribbon covers, read off the grid it sits on.
  const ribbonDays = w => {
    const covered = {};
    for (const strip of w.findAll(".calendar-weeks .mv-strip")) {
      const row = strip.element.nextElementSibling;
      const numbers = [...row.querySelectorAll(".calendar-day")].map(d => ({
        n: Number(d.querySelector(".day-number").textContent),
        other: d.classList.contains("other-month"),
      }));
      for (const ribbon of strip.element.querySelectorAll(".ribbon")) {
        const [, from, span] = /(\d+) \/ span (\d+)/.exec(ribbon.style.gridColumn);
        const key = ribbon.querySelector(".ribbon-title").textContent;
        covered[key] ??= [];
        for (let c = Number(from) - 1; c < Number(from) - 1 + Number(span); c++) {
          covered[key].push(numbers[c].other ? `x${numbers[c].n}` : numbers[c].n);
        }
      }
    }
    return covered;
  };

  it("month view: each all-day ribbon sits on its own dates", async () => {
    const w = await mountView("month");
    const days = ribbonDays(w);
    expect(days["Birthday"]).toEqual([1]);
    expect(days["Training day"]).toEqual([9]);
    expect(days["Autumn break"]).toEqual([23, 24, 25, 26]);
    expect(days["Halloween"]).toEqual([31]);
  });

  it("week view: the event is in its own day's column and no other", async () => {
    calendar.setCurrentDate(new Date(2026, 9, 9));
    const w = await mountView("week");
    const byDay = Object.fromEntries(
      w
        .findAll(".calendar-days .calendar-day")
        .map(d => [Number(d.find(".day-number").text()), d.find(".day-events").text()])
    );
    expect(byDay[9]).toContain("Training day");
    expect(byDay[8]).not.toContain("Training day");
    expect(byDay[10]).not.toContain("Training day");
  });

  it("the detail panel names the event's own day, as one day", async () => {
    const config = useConfigStore();
    config.timeFormat = "24h";
    const w = mount(EventDetailPanel, { props: { event: INSET } });
    expect(w.find(".event-detail__range").exists()).toBe(false);
    expect(w.find(".event-detail__subwhen").text()).toBe("Fri, Oct 9, 2026");
  });

  it("the detail panel gives a multi-day event its first and last day", async () => {
    const w = mount(EventDetailPanel, { props: { event: BREAK } });
    const dates = w.findAll(".event-detail__range-date").map(d => d.text());
    expect(dates).toEqual(["Fri, Oct 23", "Mon, Oct 26"]);
    expect(w.find(".event-detail__subwhen").text()).toContain("4 days");
  });

  it("selecting an event with no day falls back to its own date and lists it there", () => {
    calendar.selectEvent(INSET);
    const d = calendar.selectedDate;
    expect([d.getFullYear(), d.getMonth(), d.getDate()]).toEqual([2026, 9, 9]);
    expect(calendar.dayEvents.map(e => e.id)).toEqual(["inset"]);
  });

  it("selecting a day lists exactly the all-day events of that day", () => {
    calendar.selectEvent(BREAK, new Date(2026, 9, 26));
    expect(calendar.dayEvents.map(e => e.id)).toEqual(["break"]);
    calendar.selectEvent(BREAK, new Date(2026, 9, 22));
    expect(calendar.dayEvents.map(e => e.id)).toEqual([]);
  });

  it("a plugin's bare YYYY-MM-DD formats as that date (card-grid date_format)", () => {
    const opts = { weekday: "short", month: "short", day: "numeric" };
    expect(applyFormat("2026-10-09", "weekday-short")).toBe(
      new Date(2026, 9, 9).toLocaleDateString(undefined, opts)
    );
    expect(applyFormat("2026-10-09", "date")).toBe(
      new Date(2026, 9, 9).toLocaleDateString(undefined, {
        year: "numeric",
        month: "short",
        day: "numeric",
      })
    );
  });
});
