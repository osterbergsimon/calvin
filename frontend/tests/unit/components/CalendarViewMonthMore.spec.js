import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import { nextTick } from "vue";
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
  const date = new Date(2026, 11, 26);

  it("says one event in the singular and marks a two-digit count", () => {
    const one = mount(MonthMoreCount, { props: { count: 1, date } });
    expect(one.attributes("title")).toBe("1 more event");
    expect(one.classes()).not.toContain("is-long");
    const many = mount(MonthMoreCount, { props: { count: 12, date } });
    expect(many.classes()).toContain("is-long");
    expect(many.text()).toBe("+12 more");
  });

  // calvin-5f30: on the touch wall the count is the only way to a busy day's other events.
  it("is a real button named for the count and the day, and opens on a click", async () => {
    const w = mount(MonthMoreCount, { props: { count: 4, date } });
    expect(w.element.tagName).toBe("BUTTON");
    expect(w.attributes("type")).toBe("button");
    expect(w.attributes("aria-label")).toBe("4 more events on 26 December");
    expect(w.attributes("data-native-activation")).toBeDefined();
    await w.trigger("click");
    expect(w.emitted("open")).toHaveLength(1);
    const one = mount(MonthMoreCount, { props: { count: 1, date } });
    expect(one.attributes("aria-label")).toBe("1 more event on 26 December");
  });
});

describe("CalendarView month '+N more' opens the day", () => {
  let w;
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
  afterEach(() => w?.unmount());

  const mountMonth = async () => {
    w = mount(CalendarView, {
      attachTo: document.body,
      props: {
        sourceIds: [],
        regionId: "r1",
        view: { mode: "month", rolling: false, maxVisibleEvents: 1 },
      },
    });
    await flushPromises();
    return w.findAll(".calendar-weeks .calendar-day").find(d => d.text().startsWith("15"));
  };

  it("lists every event of that day in a dialog, and Escape returns to the month", async () => {
    const day = await mountMonth();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    await day.find(".month-more-count").trigger("click");
    await flushPromises();
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog.textContent).toContain("15 July");
    for (const id of ["a", "b", "c"]) expect(dialog.textContent).toContain(`Event ${id}`);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await flushPromises();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it("leaves Enter and Space to the button (the calendar's key handler must not swallow them)", async () => {
    const day = await mountMonth();
    const button = day.find(".month-more-count").element;
    for (const key of ["Enter", " "]) {
      const ev = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
      button.dispatchEvent(ev);
      expect(ev.defaultPrevented).toBe(false);
    }
  });

  it("opens an event from the list in the detail panel and comes back to the list", async () => {
    const day = await mountMonth();
    await day.find(".month-more-count").trigger("click");
    await flushPromises();
    const rows = document.querySelectorAll(".day-sheet__event");
    expect(rows).toHaveLength(3);
    rows[1].click();
    await flushPromises();
    expect(useCalendarStore().selectedEvent?.id).toBe("b");
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    w.vm.$el.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await flushPromises();
    expect(useCalendarStore().selectedEvent).toBeNull();
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  });

  const openRow = async (day, index) => {
    await day.find(".month-more-count").trigger("click");
    await flushPromises();
    document.querySelectorAll(".day-sheet__event")[index].click();
    await flushPromises();
  };
  const escapePanel = async () => {
    w.vm.$el.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await flushPromises();
  };

  // The mapped calendar_collapse key clears the store directly, not through the panel.
  it("forgets the return to the list when something else closes the panel", async () => {
    const day = await mountMonth();
    await openRow(day, 1);
    const cal = useCalendarStore();
    cal.clearSelectedEvent();
    await flushPromises();
    cal.selectEvent(cal.events[0], new Date(2026, 6, 15));
    await flushPromises();
    await escapePanel();
    expect(cal.selectedEvent).toBeNull();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it("puts focus back on the row that was opened, and on the first row for a new open", async () => {
    const day = await mountMonth();
    await openRow(day, 1);
    await escapePanel();
    const rows = () => document.querySelectorAll(".day-sheet__event");
    expect(document.activeElement).toBe(rows()[1]);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await flushPromises();
    await day.find(".month-more-count").trigger("click");
    await flushPromises();
    expect(document.activeElement).toBe(rows()[0]);
  });

  // calvin-kt49: the list reopened after an event has no opener of its own.
  const closeByEscape = () =>
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  const closeByControl = () =>
    document.querySelector('[role="dialog"] [aria-label="Back to the month"]').click();

  it.each([
    ["Escape", closeByEscape],
    ["Back to the month", closeByControl],
  ])("returns focus to the count after visiting an event (%s)", async (_, closeList) => {
    const day = await mountMonth();
    const count = day.find(".month-more-count").element;
    await openRow(day, 1);
    await escapePanel();
    await vi.waitFor(() => expect(document.querySelector('[role="dialog"]')).not.toBeNull());
    closeList();
    await vi.waitFor(() => expect(document.activeElement).toBe(count));
  });

  it("returns focus to the calendar view when the count is gone", async () => {
    const day = await mountMonth();
    await openRow(day, 1);
    // The panel's own Close button goes away with focus on it, so the list that
    // reopens was opened from <body>.
    const close = document.querySelector('button[aria-label="Close"]');
    close.focus();
    close.click();
    await flushPromises();
    await vi.waitFor(() => expect(document.querySelector('[role="dialog"]')).not.toBeNull());
    const cal = useCalendarStore();
    cal.events = [cal.events[0]];
    cal.eventsBySourceKey["__all__"] = cal.events;
    await flushPromises();
    expect(w.find(".month-more-count").exists()).toBe(false);
    closeByEscape();
    await vi.waitFor(() => expect(document.activeElement).toBe(w.find(".calendar-view").element));
  });

  it("leaves focus in a list opened again before the last close has placed it", async () => {
    const day = await mountMonth();
    const count = day.find(".month-more-count").element;
    await day.find(".month-more-count").trigger("click");
    await flushPromises();
    closeByEscape();
    await nextTick();
    count.click();
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(document.activeElement).toBe(document.querySelectorAll(".day-sheet__event")[0]);
  });

  it("tells the store while the list is open, so the mapped month keys can stand down", async () => {
    const day = await mountMonth();
    const cal = useCalendarStore();
    await day.find(".month-more-count").trigger("click");
    await flushPromises();
    expect(cal.dayListOpen).toBe(true);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await flushPromises();
    expect(cal.dayListOpen).toBe(false);
    await day.find(".month-more-count").trigger("click");
    await flushPromises();
    w.unmount();
    expect(cal.dayListOpen).toBe(false);
  });
});
