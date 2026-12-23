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
  let observers;
  beforeEach(() => {
    setActivePinia(createPinia());
    const cal = useCalendarStore();
    cal.fetchSources = vi.fn().mockResolvedValue({ sources: [] });
    cal.fetchEvents = vi.fn().mockResolvedValue({ events: [] });
    cal.events = [];
    cal.sources = [];
    cal.loading = false;
    // The header is measured only where a ResizeObserver can keep it up to date.
    observers = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback) {
          this.callback = callback;
          this.targets = [];
          observers.push(this);
        }
        observe(el) {
          this.targets.push(el);
        }
        unobserve() {}
        disconnect() {
          this.targets = [];
        }
      }
    );
  });
  afterEach(() => {
    document.body.innerHTML = "";
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  // jsdom has no layout: give the header the width a browser would report.
  const rect = Element.prototype.getBoundingClientRect;
  const mountAt = async (width, view = {}, props = {}) => {
    vi.restoreAllMocks();
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function () {
      return this.classList?.contains("calendar-header") ? { width, height: 42 } : rect.call(this);
    });
    const wrapper = mount(CalendarView, {
      props: { sourceIds: [], regionId: "r1", view: { mode: "week", days: 7, ...view }, ...props },
      attachTo: document.body,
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

  // The header keeps 4rem free for the close button there; the strip does not.
  it("spaces the strip the same in fullscreen, where only the header gets narrower", async () => {
    const real = window.getComputedStyle;
    for (const [box, days] of [
      [480, 7],
      [390, 5],
      [768, 7],
      [390, 9],
    ]) {
      const strips = [];
      for (const isFullscreen of [false, true]) {
        vi.stubGlobal("getComputedStyle", el => {
          const style = real.call(window, el);
          if (!el.classList.contains("calendar-header")) return style;
          return { paddingLeft: "8px", paddingRight: isFullscreen ? "64px" : "8px" };
        });
        const wrapper = await mountAt(box, { days }, { isFullscreen });
        strips.push([steps(wrapper), wrapper.findAll(".weekday").length]);
        wrapper.unmount();
      }
      expect(strips[1], `${days} days in ${box}px`).toEqual(strips[0]);
    }
  });

  it("names the weekday alone over dense columns: the date is in the cell", async () => {
    const labels = async width =>
      (await mountAt(width)).findAll(".weekday").map(header => header.text());
    expect(await labels(368)).toEqual(["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]);
    expect((await labels(488))[0]).toMatch(/^Mon \d+$/);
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

  /*
   * A busy day in the wrapped strip. The fake lays a day out from its DOM: a
   * list of `room` px under a 12px count, more without one, and chips as tall as
   * their titles' lines.
   */
  describe("wrapped into rows of seven", () => {
    const DAY = new Date(2026, 11, 23);
    let room;
    const timed = (id, hour, title = id) => ({
      id,
      title,
      start: new Date(2026, 11, 23, hour).toISOString(),
      end: new Date(2026, 11, 23, hour + 1).toISOString(),
      all_day: false,
    });
    const TRIP = {
      id: "trip",
      title: "Ski trip with cousins",
      start: "2026-12-22T00:00:00Z",
      end: "2026-12-24T23:59:59.999999Z",
      all_day: true,
    };
    const setEvents = events => {
      const cal = useCalendarStore();
      cal.events = events;
      cal.eventsBySourceKey["__all__"] = events;
    };

    beforeEach(() => {
      room = 58;
      useCalendarStore().setCurrentDate(new Date(DAY));
      const real = window.getComputedStyle;
      vi.stubGlobal("getComputedStyle", el => {
        const style = real.call(window, el);
        const has = name => el.classList.contains(name);
        const fake = {};
        if (has("calendar-days")) Object.assign(fake, { height: `${room * 3}px`, width: "368px" });
        if (has("month-more-count")) fake.height = "12px";
        // The second row is empty: 30px of its own, and no list.
        const second = cell => [...cell.parentElement.children].indexOf(cell) >= 7;
        if (has("calendar-day")) fake.height = second(el) ? "30px" : `${room + 42}px`;
        if (has("day-events")) {
          const counted = el.parentElement.querySelector(".month-more-count");
          const list = second(el.parentElement) ? 0 : room + (counted ? 0 : 12);
          Object.assign(fake, { height: `${list}px`, rowGap: "4px" });
          fake.paddingBottom = "0px";
        }
        if (has("event-item")) {
          const lines = el.textContent.includes("Long") ? 6 : 1;
          Object.assign(fake, { height: `${8 + lines * 12}px`, lineHeight: "12px" });
          Object.assign(fake, { paddingTop: "2px", paddingBottom: "2px" });
          Object.assign(fake, { borderTopWidth: "2px", borderBottomWidth: "2px" });
        }
        return new Proxy(style, {
          get: (target, key) => (key in fake ? fake[key] : Reflect.get(target, key, target)),
        });
      });
    });

    const cellOf = (wrapper, date) =>
      wrapper
        .findAll(".calendar-days .calendar-day")
        .find(cell => cell.find(".day-number").text() === String(date));
    const shown = cell => ({
      chips: cell.findAll(".event-item").length,
      count: cell.find(".day-header .month-more-count").exists()
        ? cell.find(".month-more-count").text()
        : "",
    });

    it("counts what a busy day cannot show, with the month's own count", async () => {
      setEvents([TRIP, timed("choir", 9), timed("school", 13), timed("dinner", 18)]);
      const wrapper = await mountAt(368, { days: 14 });
      expect(shown(cellOf(wrapper, 23))).toEqual({ chips: 2, count: "+2 more" });
      expect(cellOf(wrapper, 23).find(".month-more-count").attributes("aria-label")).toBe(
        "2 more events on 23 December"
      );
      // The trip's other days hide nothing, and an empty day says nothing.
      expect(shown(cellOf(wrapper, 24))).toEqual({ chips: 1, count: "" });
      expect(shown(cellOf(wrapper, 30))).toEqual({ chips: 0, count: "" });
    });

    it("draws whole lines of a first title too tall for its day", async () => {
      setEvents([timed("a", 9, "Long title"), timed("b", 13)]);
      const wrapper = await mountAt(368, { days: 14 });
      const cell = cellOf(wrapper, 23);
      expect(shown(cell)).toEqual({ chips: 1, count: "+1 more" });
      expect(cell.find(".event-item.is-clamped").attributes("style")).toContain("--title-lines: 4");
    });

    it("opens the day's list from the count, and names the way back", async () => {
      setEvents([TRIP, timed("choir", 9), timed("school", 13), timed("dinner", 18)]);
      const wrapper = await mountAt(368, { days: 14 });
      await cellOf(wrapper, 23).find(".month-more-count").trigger("click");
      await flushPromises();
      const dialog = document.querySelector('[role="dialog"]');
      expect(dialog.querySelectorAll(".day-sheet__event")).toHaveLength(4);
      expect(dialog.querySelector('[aria-label="Back to the week"]')).not.toBeNull();
    });

    it("walks the drawn events only with the arrow keys", async () => {
      setEvents([TRIP, timed("choir", 9), timed("school", 13), timed("dinner", 18)]);
      const wrapper = await mountAt(368, { days: 14 });
      const seen = [];
      for (let i = 0; i < 4; i++) {
        await wrapper.trigger("keydown", { key: "ArrowRight" });
        await flushPromises();
        const cell = document.activeElement.closest(".calendar-day");
        seen.push(cell.querySelector(".day-number").textContent.trim());
      }
      expect(seen).toEqual(["22", "23", "23", "24"]);
    });

    it("fits again for another size or other events, and only then", async () => {
      setEvents([TRIP, timed("choir", 9), timed("school", 13), timed("dinner", 18)]);
      const wrapper = await mountAt(368, { days: 14 });
      const deliver = async () => {
        observers
          .filter(o => o.targets.some(el => el.classList.contains("calendar-days")))
          .forEach(o => o.callback([]));
        await new Promise(resolve => requestAnimationFrame(resolve));
        await flushPromises();
      };
      const patched = vi.fn();
      new MutationObserver(patched).observe(wrapper.element, { childList: true, subtree: true });
      await deliver();
      expect(patched).not.toHaveBeenCalled();
      room = 90;
      await deliver();
      expect(shown(cellOf(wrapper, 23))).toEqual({ chips: 4, count: "" });
      room = 58;
      await deliver();
      setEvents([TRIP, timed("choir", 9), timed("school", 13)]);
      await flushPromises();
      expect(shown(cellOf(wrapper, 23))).toEqual({ chips: 3, count: "" });
    });

    it("keeps the focus on a count through a resize", async () => {
      setEvents([TRIP, timed("choir", 9), timed("school", 13), timed("dinner", 18)]);
      const wrapper = await mountAt(368, { days: 14 });
      const count = cellOf(wrapper, 23).find(".month-more-count").element;
      count.focus();
      room = 40;
      observers
        .filter(o => o.targets.some(el => el.classList.contains("calendar-days")))
        .forEach(o => o.callback([]));
      await new Promise(resolve => requestAnimationFrame(resolve));
      await flushPromises();
      expect(shown(cellOf(wrapper, 23)).count).toBe("+3 more");
      expect(document.activeElement).toBe(count);
    });

    it("leaves a strip in one row as it is", async () => {
      setEvents([TRIP, timed("choir", 9), timed("school", 13), timed("dinner", 18)]);
      const wrapper = await mountAt(368, { days: 7 });
      expect(shown(cellOf(wrapper, 23))).toEqual({ chips: 4, count: "" });
    });
  });
});
