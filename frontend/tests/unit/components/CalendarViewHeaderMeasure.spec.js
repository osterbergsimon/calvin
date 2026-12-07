/**
 * CalendarView header width: measured once at mount so the first paint already
 * has the right view selector (calvin-4cwc), then taken from the
 * ResizeObserver's contentRect. Never a forced `clientWidth` read
 * (calvin-ex6w, kiosk performance fix 6).
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import { setActivePinia, createPinia } from "pinia";

vi.mock("vue-router", () => ({
  useRoute: () => ({ path: "/" }),
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock("@/composables/useKeyboardActions", () => ({
  useKeyboardActions: () => ({ handleAction: vi.fn() }),
}));
const touch = { isTouch: { value: false }, hasPointer: { value: true } };
vi.mock("@/composables/useTouchCapability", () => ({
  useTouchCapability: () => touch,
}));

import CalendarView from "@/components/CalendarView.vue";
import { useCalendarStore } from "@/stores/calendar";
import { useConfigStore } from "@/stores/config";

const stubs = {
  DashboardPanel: {
    name: "DashboardPanel",
    props: ["title", "focused", "dim", "headerVisible", "showTitle"],
    template: "<section><slot name='actions' /><slot /></section>",
  },
  EventDetailPanel: true,
  DialogScrim: true,
  CalendarEventItem: true,
  CalendarViewOptions: {
    name: "CalendarViewOptions",
    template: "<button class='region-view-options__trigger' aria-label='Calendar view options' />",
  },
};

const VIEW = { mode: "month", rolling: false, weeks: 4, days: 7 };

describe("CalendarView header measurement", () => {
  let observers;
  let clientWidthTargets;
  let frameCallbacks;
  let nextFrameId;

  beforeEach(() => {
    setActivePinia(createPinia());
    const cal = useCalendarStore();
    cal.fetchSources = vi.fn().mockResolvedValue({ sources: [] });
    cal.fetchEvents = vi.fn().mockResolvedValue({ events: [] });
    cal.events = [];
    cal.sources = [];
    cal.loading = false;
    cal.setCurrentDate(new Date(2027, 0, 15));
    useConfigStore();

    observers = [];
    globalThis.ResizeObserver = class {
      constructor(callback) {
        this.callback = callback;
        this.observe = vi.fn();
        this.disconnect = vi.fn();
        observers.push(this);
      }
    };
    clientWidthTargets = [];
    vi.spyOn(Element.prototype, "clientWidth", "get").mockImplementation(function () {
      clientWidthTargets.push(this);
      return 0;
    });

    // The header applies a measured width on the next animation frame (CLV-524);
    // drive the frames by hand so the deferral itself is observable.
    frameCallbacks = new Map();
    nextFrameId = 0;
    vi.stubGlobal("requestAnimationFrame", callback => {
      const id = ++nextFrameId;
      frameCallbacks.set(id, callback);
      return id;
    });
    vi.stubGlobal("cancelAnimationFrame", id => frameCallbacks.delete(id));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    delete globalThis.ResizeObserver;
    vi.unstubAllGlobals();
  });

  const runAnimationFrame = () => {
    const callbacks = [...frameCallbacks.values()];
    frameCallbacks.clear();
    callbacks.forEach(callback => callback());
  };

  const headerObserverOf = () =>
    observers.find(observer =>
      observer.observe.mock.calls.some(([element]) =>
        element?.classList?.contains("calendar-header")
      )
    );

  // jsdom has no layout: give the header the box a browser would report.
  const layOutHeader = ({ width, padding }) => {
    const isHeader = element => element.classList?.contains("calendar-header");
    const rect = Element.prototype.getBoundingClientRect;
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function () {
      return isHeader(this) ? { width, height: 42 } : rect.call(this);
    });
    const computed = window.getComputedStyle.bind(window);
    vi.spyOn(window, "getComputedStyle").mockImplementation((element, pseudo) =>
      isHeader(element)
        ? { paddingLeft: `${padding}px`, paddingRight: `${padding}px` }
        : computed(element, pseudo)
    );
  };

  it.each([
    // A 610px border box with 8px padding is 594px of content: narrow.
    { region: "narrow", width: 610, shown: ".pill", absent: ".seg__btn" },
    { region: "wide", width: 800, shown: ".seg__btn", absent: ".pill" },
  ])(
    "shows the $region selector at mount, before any delivery or frame (calvin-4cwc)",
    async ({ width, shown, absent }) => {
      layOutHeader({ width, padding: 8 });
      const wrapper = mount(CalendarView, {
        props: { sourceIds: [], regionId: "r1", view: VIEW, focused: true },
        global: { stubs: { ...stubs, teleport: true } },
      });
      // Only Vue's own flush: no observer callback and no animation frame.
      await wrapper.vm.$nextTick();

      expect(wrapper.find(`.calendar-header__view-switch ${shown}`).exists()).toBe(true);
      expect(wrapper.find(`.calendar-header__view-switch ${absent}`).exists()).toBe(false);
      wrapper.unmount();
    }
  );

  it("caches the header width from the ResizeObserver and never reads clientWidth", async () => {
    const wrapper = mount(CalendarView, {
      props: { sourceIds: [], regionId: "r1", view: VIEW, focused: true },
      global: { stubs: { ...stubs, teleport: true } },
    });
    await flushPromises();

    const headerObserver = headerObserverOf();
    expect(headerObserver).toBeDefined();
    expect(
      clientWidthTargets.some(element => element?.classList?.contains("calendar-header"))
    ).toBe(false);

    headerObserver.callback([{ contentRect: { width: 390, height: 80 } }]);
    await wrapper.vm.$nextTick();
    runAnimationFrame();
    await wrapper.vm.$nextTick();

    expect(wrapper.find(".calendar-header__view-switch .pill").exists()).toBe(true);
    wrapper.unmount();
  });

  it("applies a measured width outside the observer's own delivery (CLV-524)", async () => {
    // The selector swaps when the measured width crosses the phone breakpoint,
    // which can change the header's height. Resizing the observed element
    // inside its own callback is what makes the browser report "ResizeObserver
    // loop completed with undelivered notifications", so the width has to land
    // on the next frame, after that delivery has ended.
    const wrapper = mount(CalendarView, {
      props: { sourceIds: [], regionId: "r1", view: VIEW, focused: true },
      global: { stubs: { ...stubs, teleport: true } },
    });
    await flushPromises();

    const headerObserver = headerObserverOf();
    expect(headerObserver).toBeDefined();

    headerObserver.callback([{ contentRect: { width: 390, height: 80 } }]);
    await wrapper.vm.$nextTick();

    // Still unmeasured: the delivery itself did not change the header.
    expect(wrapper.find(".calendar-header__view-switch").exists()).toBe(false);

    runAnimationFrame();
    await wrapper.vm.$nextTick();

    // The next frame is free to take the new width and paint the narrow pill.
    expect(wrapper.find(".calendar-header__view-switch .pill").exists()).toBe(true);
    wrapper.unmount();
  });

  it("holds the view selector until the first measurement (CLV-524)", async () => {
    // jsdom's viewport is wide, but the region is narrow. The viewport guess
    // must not paint the segmented control before the real width lands.
    const wrapper = mount(CalendarView, {
      props: { sourceIds: [], regionId: "r1", view: VIEW, focused: true },
      global: { stubs: { ...stubs, teleport: true } },
    });
    await flushPromises();

    expect(wrapper.find(".calendar-header__view-switch").exists()).toBe(false);

    headerObserverOf().callback([{ contentRect: { width: 390, height: 80 } }]);
    runAnimationFrame();
    await wrapper.vm.$nextTick();

    expect(wrapper.find(".calendar-header__view-switch .pill").exists()).toBe(true);
    expect(wrapper.find(".calendar-header__view-switch .seg__btn").exists()).toBe(false);
    wrapper.unmount();
  });

  it("keeps the newest measurement when it returns to the committed width (CLV-524)", async () => {
    const wrapper = mount(CalendarView, {
      props: { sourceIds: [], regionId: "r1", view: VIEW, focused: true },
      global: { stubs: { ...stubs, teleport: true } },
    });
    await flushPromises();

    const headerObserver = headerObserverOf();
    // A wide region settles on the segmented control.
    headerObserver.callback([{ contentRect: { width: 800, height: 80 } }]);
    runAnimationFrame();
    await wrapper.vm.$nextTick();
    expect(wrapper.find(".calendar-header__view-switch .seg__btn").exists()).toBe(true);

    // A narrow delivery queues a frame, then the width returns to the committed
    // 800 before that frame runs: the stale 390 must not win.
    headerObserver.callback([{ contentRect: { width: 390, height: 80 } }]);
    headerObserver.callback([{ contentRect: { width: 800, height: 80 } }]);
    runAnimationFrame();
    await wrapper.vm.$nextTick();

    expect(wrapper.find(".calendar-header__view-switch .seg__btn").exists()).toBe(true);
    expect(wrapper.find(".calendar-header__view-switch .pill").exists()).toBe(false);
    wrapper.unmount();
  });
});
