import { describe, it, expect, beforeEach } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import { setActivePinia, createPinia } from "pinia";
import { vi } from "vitest";
vi.mock("vue-router", () => ({
  useRoute: () => ({ path: "/" }),
  useRouter: () => ({ push: vi.fn() }),
}));
import CalendarView from "@/components/CalendarView.vue";
import MonthMoreCount from "@/components/MonthMoreCount.vue";
import { useCalendarStore } from "@/stores/calendar";

// calvin-jua6: a month day's "+N more" is part of the day's header line, next to
// the number. Under the list it was clipped on a wall cell, which has room for
// one event row.
const timed = (id, hour) => ({
  id,
  title: `Event ${id}`,
  start: new Date(2026, 6, 15, hour).toISOString(),
  end: new Date(2026, 6, 15, hour + 1).toISOString(),
  all_day: false,
});

describe("CalendarView month '+N more'", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    const cal = useCalendarStore();
    cal.fetchSources = vi.fn().mockResolvedValue({ sources: [] });
    cal.fetchEvents = vi.fn().mockResolvedValue({ events: [] });
    cal.events = [timed("a", 9), timed("b", 12), timed("c", 15)];
    cal.eventsBySourceKey["__all__"] = cal.events;
    cal.sources = [];
    cal.loading = false;
    cal.setCurrentDate(new Date(2026, 6, 15));
  });

  it("sits in the day's header and counts what the list leaves out", async () => {
    const w = mount(CalendarView, {
      props: {
        sourceIds: [],
        regionId: "r1",
        view: { mode: "month", rolling: false, maxVisibleEvents: 1 },
      },
    });
    await flushPromises();
    const day = w.findAll(".calendar-weeks .calendar-day").find(d => d.text().startsWith("15"));
    expect(day.findAll(".mv-timed .timed-event")).toHaveLength(1);
    const more = day.find(".day-header .month-more-count");
    expect(more.exists()).toBe(true);
    expect(more.text()).toBe("+2 more");
    expect(more.attributes("title")).toBe("2 more events");
    expect(day.find(".mv-timed .month-more-count").exists()).toBe(false);
  });

  it("shows no count when every event is listed", async () => {
    const w = mount(CalendarView, {
      props: {
        sourceIds: [],
        regionId: "r1",
        view: { mode: "month", rolling: false, maxVisibleEvents: 3 },
      },
    });
    await flushPromises();
    expect(w.find(".month-more-count").exists()).toBe(false);
  });
});

describe("MonthMoreCount", () => {
  it("says one event in the singular and marks a two-digit count", () => {
    const one = mount(MonthMoreCount, { props: { count: 1 } });
    expect(one.attributes("title")).toBe("1 more event");
    expect(one.classes()).not.toContain("is-long");
    const many = mount(MonthMoreCount, { props: { count: 12 } });
    expect(many.classes()).toContain("is-long");
    expect(many.text()).toBe("+12 more");
  });
});
