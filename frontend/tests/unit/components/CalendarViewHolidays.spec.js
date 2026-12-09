import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import { setActivePinia, createPinia } from "pinia";
vi.mock("vue-router", () => ({
  useRoute: () => ({ path: "/" }),
  useRouter: () => ({ push: vi.fn() }),
}));
import CalendarView from "@/components/CalendarView.vue";
import { useConfigStore } from "@/stores/config";
import { useCalendarStore } from "@/stores/calendar";
import { useHolidaysStore } from "@/stores/holidays";

const HOLIDAYS = {
  "2026-12-24": ["Christmas Eve"],
  "2026-12-25": ["Christmas Day", "Second name"],
  // Shown only as an other-month day in December's grid.
  "2027-01-01": ["New Year's Day"],
};

// A bare date read as UTC midnight lands a day early west of Greenwich, so the
// whole suite runs in both a negative and a positive zone.
describe.each(["America/Los_Angeles", "Europe/Stockholm"])("CalendarView holidays (%s)", zone => {
  const originalZone = process.env.TZ;
  let fetchRange;

  beforeEach(() => {
    process.env.TZ = zone;
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 24, 12));
    localStorage.clear();
    setActivePinia(createPinia());
    const cal = useCalendarStore();
    cal.fetchSources = vi.fn().mockResolvedValue({ sources: [] });
    cal.fetchEvents = vi.fn().mockResolvedValue({ events: [] });
    cal.setCurrentDate(new Date(2026, 11, 15));
    fetchRange = vi.fn().mockResolvedValue(HOLIDAYS);
    useHolidaysStore().fetchRange = fetchRange;
    useConfigStore().holidaysCountry = "SE";
  });

  afterEach(() => {
    vi.useRealTimers();
    if (originalZone === undefined) delete process.env.TZ;
    else process.env.TZ = originalZone;
  });

  const mountView = async (view = { mode: "month", rolling: false }) => {
    const wrapper = mount(CalendarView, { props: { sourceIds: [], regionId: "r1", view } });
    await flushPromises();
    return wrapper;
  };
  const marked = wrapper =>
    wrapper.findAll(".calendar-day.red-day").map(d => d.find(".day-number").text());

  it("marks the household's dates, with the name in the header", async () => {
    const wrapper = await mountView();
    expect(marked(wrapper)).toEqual(["24", "25"]);
    const day = wrapper.findAll(".calendar-day.red-day")[1];
    const header = day.find(".day-header");
    expect(header.attributes("title")).toBe("Christmas Day · Second name");
    expect(day.find(".holiday-name").text()).toBe("Christmas Day · Second name");
    expect(day.find(".holiday-name").attributes("aria-hidden")).toBe("true");
    expect(day.find(".holiday-name-sr").text()).toBe(", Christmas Day · Second name");
    expect(day.classes()).toContain("weekend");
  });

  // A holiday's name takes height from its cell, so it can't stand for the rest.
  it("fits event rows to a cell without a holiday name", async () => {
    const observed = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe(el) {
          observed.push(el);
        }
        unobserve() {}
        disconnect() {}
      }
    );
    // June 2026 starts on a Monday, so the grid's first cell is the 1st.
    useCalendarStore().setCurrentDate(new Date(2026, 5, 15));
    fetchRange.mockResolvedValue({ "2026-06-01": ["A holiday"] });
    const wrapper = mount(CalendarView, {
      props: { sourceIds: [], regionId: "r1", view: { mode: "month", rolling: false } },
      attachTo: document.body,
    });
    await flushPromises();
    const cell = observed.filter(el => el.classList.contains("mv-timed")).at(-1);
    expect(cell.closest(".calendar-day").classList.contains("red-day")).toBe(false);
    wrapper.unmount();
    vi.unstubAllGlobals();
  });

  it("asks for exactly the dates on screen", async () => {
    await mountView();
    expect(fetchRange).toHaveBeenCalledWith({
      country: "SE",
      region: null,
      start: "2026-11-30",
      end: "2027-01-03",
    });
  });

  it("keeps today's look and still names the holiday", async () => {
    const wrapper = await mountView();
    const today = wrapper.find(".calendar-day.today");
    expect(today.classes()).toContain("red-day");
    expect(today.find(".holiday-name").text()).toBe("Christmas Eve");
  });

  it("asks nothing and marks nothing while off", async () => {
    useConfigStore().holidaysCountry = null;
    const wrapper = await mountView();
    expect(fetchRange).not.toHaveBeenCalled();
    expect(marked(wrapper)).toEqual([]);
  });

  it("asks again when the country, region or dates change", async () => {
    const wrapper = await mountView();
    fetchRange.mockResolvedValue({});
    useConfigStore().holidaysCountry = "DE";
    useConfigStore().holidaysRegion = "BY";
    await flushPromises();
    expect(fetchRange).toHaveBeenLastCalledWith(
      expect.objectContaining({ country: "DE", region: "BY" })
    );
    expect(marked(wrapper)).toEqual([]);
    useCalendarStore().setCurrentDate(new Date(2027, 0, 15));
    await flushPromises();
    expect(fetchRange).toHaveBeenLastCalledWith(expect.objectContaining({ start: "2026-12-28" }));
  });

  it("names the day under the number in the week strip", async () => {
    useCalendarStore().setCurrentDate(new Date(2026, 11, 24));
    const wrapper = await mountView({ mode: "week", rolling: false, days: 7 });
    expect(marked(wrapper)).toEqual(["24", "25"]);
    expect(wrapper.find(".holiday-name--week").text()).toBe("Christmas Eve");
  });

  it("names the day in the day view's column header, not the date header", async () => {
    useCalendarStore().setCurrentDate(new Date(2026, 11, 25));
    const wrapper = await mountView({ mode: "day" });
    expect(wrapper.find(".calendar-header").text()).not.toContain("Christmas Day");
    expect(wrapper.find(".day-header .holiday-name--day").text()).toBe(
      "Christmas Day · Second name"
    );
    expect(marked(wrapper)).toEqual(["25"]);
  });
});
