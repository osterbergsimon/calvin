/**
 * The week strip's spacing in a region of any width (calvin-96bx, calvin-zv6c,
 * calvin-p8jt): the view reads its header's measured width, never the viewport,
 * so a half-width region of the wall gets the narrow strip a phone has.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import { setActivePinia, createPinia } from "pinia";

vi.mock("vue-router", () => ({
  useRoute: () => ({ path: "/" }),
  useRouter: () => ({ push: vi.fn() }),
}));

import CalendarView from "@/components/CalendarView.vue";
import { useCalendarStore } from "@/stores/calendar";

describe("CalendarView week strip", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    const cal = useCalendarStore();
    cal.fetchSources = vi.fn().mockResolvedValue({ sources: [] });
    cal.fetchEvents = vi.fn().mockResolvedValue({ events: [] });
    cal.events = [];
    cal.sources = [];
    cal.loading = false;
    // The header is measured only where a ResizeObserver can keep it up to date.
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    );
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  // jsdom has no layout: give the header the width a browser would report.
  const rect = Element.prototype.getBoundingClientRect;
  const mountAt = async (width, view = {}) => {
    vi.restoreAllMocks();
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function () {
      return this.classList?.contains("calendar-header") ? { width, height: 42 } : rect.call(this);
    });
    const wrapper = mount(CalendarView, {
      props: { sourceIds: [], regionId: "r1", view: { mode: "week", days: 7, ...view } },
    });
    await flushPromises();
    return wrapper;
  };
  const steps = wrapper =>
    wrapper
      .find(".calendar-grid")
      .classes()
      .filter(name => name.startsWith("week-"));

  it("takes the narrow strip in a half-width region, whatever the viewport", async () => {
    expect(window.innerWidth).toBeGreaterThan(600);
    expect(steps(await mountAt(368))).toEqual(["week-narrow", "week-dense"]);
  });

  it("halves the spacing on the full-width wall and leaves a wide screen's", async () => {
    expect(steps(await mountAt(784))).toEqual(["week-snug"]);
    expect(steps(await mountAt(1264))).toEqual([]);
  });

  it("marks no other view", async () => {
    expect(steps(await mountAt(368, { mode: "month" }))).toEqual([]);
    expect(steps(await mountAt(368, { mode: "day" }))).toEqual([]);
  });

  it("wraps a long strip into rows of seven, under one row of weekdays", async () => {
    const wrapper = await mountAt(368, { days: 14 });
    expect(wrapper.findAll(".calendar-day")).toHaveLength(14);
    // One header for both rows, so it names no date; each cell has its own.
    const labels = wrapper.findAll(".weekday").map(day => day.text());
    expect(labels).toEqual(["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]);
    expect(wrapper.find(".calendar-days").attributes("style")).toContain("repeat(7,");
    const wide = await mountAt(1264, { days: 14 });
    expect(wide.findAll(".weekday")).toHaveLength(14);
    expect(wide.find(".weekday").text()).toMatch(/^Mon \d+$/);
    expect(wide.find(".calendar-days").attributes("style")).toContain("repeat(14,");
  });
});
