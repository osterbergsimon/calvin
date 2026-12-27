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

function mountCalendar(view) {
  useCalendarStore().setCurrentDate(new Date(2026, 6, 15));
  return mount(CalendarView, { props: { sourceIds: [], regionId: "r1", view } });
}

describe("CalendarView per-region display settings (CLV-49)", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    const cal = useCalendarStore();
    cal.fetchSources = vi.fn().mockResolvedValue({ sources: [] });
    cal.fetchEvents = vi.fn().mockResolvedValue({ events: [] });
    cal.events = [];
    cal.sources = [];
    cal.loading = false;
    useConfigStore().showUI = true;
  });

  it("does not read the old household week-number key", () => {
    useConfigStore().showWeekNumbers = true;
    const w = mountCalendar({ mode: "month", rolling: false, weeks: 4, days: 7 });
    expect(w.vm.showWeekNumbers).toBe(false);
    expect(w.findAll(".week-spine").length).toBe(0);
  });

  it("a weekNumbers=true region value shows week numbers", () => {
    const w = mountCalendar({
      mode: "month",
      rolling: false,
      weeks: 4,
      days: 7,
      weekNumbers: true,
    });
    expect(w.vm.showWeekNumbers).toBe(true);
    expect(w.findAll(".week-spine").length).toBeGreaterThan(0);
  });

  it("a weekNumbers=false region value hides them", () => {
    useConfigStore().showWeekNumbers = true;
    const w = mountCalendar({
      mode: "month",
      rolling: false,
      weeks: 4,
      days: 7,
      weekNumbers: false,
    });
    expect(w.vm.showWeekNumbers).toBe(false);
    expect(w.findAll(".week-number").length).toBe(0);
  });

  it("events per day defaults to Auto instead of the old global key", () => {
    useConfigStore().maxVisibleEvents = 6;
    const w = mountCalendar({ mode: "month", rolling: false, weeks: 4, days: 7 });
    expect(w.vm.eventDensity).toBe("auto");
  });

  it("a fixed events-per-day value is honoured", () => {
    const w = mountCalendar({
      mode: "month",
      rolling: false,
      weeks: 4,
      days: 7,
      maxVisibleEvents: 2,
    });
    expect(w.vm.eventDensity).toBe(2);
  });
});

describe("CalendarView Auto events per day", () => {
  let observers;

  beforeEach(() => {
    setActivePinia(createPinia());
    const cal = useCalendarStore();
    cal.fetchSources = vi.fn().mockResolvedValue({ sources: [] });
    cal.fetchEvents = vi.fn().mockResolvedValue({ events: [] });
    cal.sources = [];
    cal.loading = false;
    useConfigStore().showUI = true;

    const at = (hour, minute = 0) => new Date(2026, 6, 15, hour, minute).toISOString();
    cal.events = [
      { id: "e1", title: "One", start: at(9), end: at(10), all_day: false },
      { id: "e2", title: "Two", start: at(10), end: at(11), all_day: false },
      { id: "e3", title: "Three", start: at(11), end: at(12), all_day: false },
      { id: "e4", title: "Four", start: at(12), end: at(13), all_day: false },
      { id: "e5", title: "Five", start: at(13), end: at(14), all_day: false },
    ];
    cal.eventsBySourceKey["__all__"] = cal.events;

    observers = [];
    globalThis.ResizeObserver = class {
      constructor(callback) {
        this.callback = callback;
        this.observe = vi.fn();
        this.disconnect = vi.fn();
        observers.push(this);
      }
    };
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    delete globalThis.ResizeObserver;
  });

  // Give each day's list a height (jsdom has no layout) and report a resize.
  // (Other components in the tree also observe sizes; only the month's hears.)
  const reportLists = async heightOf => {
    const real = globalThis.getComputedStyle;
    vi.stubGlobal("getComputedStyle", el => {
      const style = real(el);
      const list = el.classList.contains("mv-timed");
      if (!list && !el.classList.contains("calendar-weeks")) return style;
      const date = list && Number(el.parentElement.querySelector(".day-number").textContent);
      const height = list ? heightOf(date) : 600;
      return new Proxy(style, {
        get: (target, key) => (key === "height" ? `${height}px` : Reflect.get(target, key, target)),
      });
    });
    observers
      .filter(o => o.observe.mock.calls.some(([el]) => el.classList?.contains("mv-timed")))
      .forEach(o => o.callback([]));
    await new Promise(resolve => requestAnimationFrame(resolve));
    await flushPromises();
  };
  const dayOf = (w, date) =>
    w.vm.monthWeeks
      .flatMap(week => week.days)
      .find(d => d.date.getDate() === date && !d.otherMonth);

  it("fits the rows to the measured day cell and shows +N more", async () => {
    const w = mountCalendar({ mode: "month", rolling: false, weeks: 4, days: 7 });
    await flushPromises();
    await w.vm.$nextTick();

    expect(observers.length).toBeGreaterThan(0);
    // A 75px list fits three of the default 24px rows.
    await reportLists(() => 75);

    expect(w.vm.eventDensity).toBe("auto");
    const day = dayOf(w, 15);
    expect(day.timed.length).toBe(3);
    expect(day.hiddenCount).toBe(2);
    expect(w.text()).toContain("+2 more");
  });

  it("shows at least one row even in a tiny cell", async () => {
    const w = mountCalendar({ mode: "month", rolling: false, weeks: 4, days: 7 });
    await flushPromises();
    await w.vm.$nextTick();

    // Nothing says how tall a readable line is here (no layout in jsdom).
    await reportLists(() => 6);

    expect(dayOf(w, 15).timed).toHaveLength(1);
  });

  it("one short day folds its own rows, not the month's (calvin-dvj6)", async () => {
    const w = mountCalendar({ mode: "month", rolling: false, weeks: 4, days: 7 });
    await flushPromises();
    await w.vm.$nextTick();

    // The 14th's list is short, as today's was when its "+N more" wrapped.
    await reportLists(date => (date === 14 ? 11 : 75));

    expect(dayOf(w, 15).timed).toHaveLength(3);
    expect(dayOf(w, 15).hiddenCount).toBe(2);
  });
});

/*
 * CLV-597 design review M1: the month's rows are decided against the plan that
 * is on the page, whatever the browser delivers and when. The fake below lays
 * the month out from its DOM (jsdom has no layout), so every read is true at
 * the moment it is made; only the ResizeObserver's deliveries are the test's.
 */
describe("CalendarView month rows converge (CLV-597)", () => {
  const PAD = 0.5 * 16;
  const HEADER = 16;
  const GAP = 2.4;
  let observers;
  let box;
  // How far a holiday's name reaches under its header; null: it is not shown.
  let nameHang = null;
  let reads;
  let realStyle;

  const stripHeight = strip => {
    const lanes = Number(strip.style.gridTemplateRows.match(/repeat\((\d+)/)?.[1] ?? 0);
    return lanes > 0 ? lanes * 15.2 + (lanes - 1) * 2 + 5.2 : 0;
  };
  const listHeight = list => {
    const row = list.closest(".week-days");
    const weeks = row.closest(".calendar-weeks");
    const rows = [...weeks.querySelectorAll(".week-days")];
    const bands = [...weeks.querySelectorAll(".mv-strip")].reduce((h, s) => h + stripHeight(s), 0);
    const bases = rows.map(r => parseFloat(r.style.flexBasis) || 0);
    const spare = box - bands - bases.reduce((a, b) => a + b, 0);
    const height = Math.max(0, bases[rows.indexOf(row)] + spare / rows.length);
    const pads = row.classList.contains("is-tight") ? 1 : PAD;
    return Math.max(0, height - 1 - pads - HEADER - GAP);
  };
  const heightOf = el => {
    if (el.classList.contains("calendar-weeks")) return box;
    if (el.classList.contains("mv-timed")) return listHeight(el);
    if (el.classList.contains("day-header")) return HEADER;
    if (el.classList.contains("timed-event"))
      return Math.min(24, listHeight(el.closest(".mv-timed")));
    return 0;
  };

  beforeEach(() => {
    setActivePinia(createPinia());
    const cal = useCalendarStore();
    cal.fetchSources = vi.fn().mockResolvedValue({ sources: [] });
    cal.fetchEvents = vi.fn().mockResolvedValue({ events: [] });
    cal.sources = [];
    cal.loading = false;
    useConfigStore().showUI = true;
    const timed = (id, day) => ({
      id,
      title: id,
      start: new Date(2026, 6, day, 10).toISOString(),
      end: new Date(2026, 6, day, 11).toISOString(),
      all_day: false,
    });
    cal.events = [
      // Bins out in every week, and timed events in two of them.
      ...[1, 8, 15, 22, 29].map(day => ({
        id: `bins-${day}`,
        title: "Bins out",
        start: `2026-07-${String(day).padStart(2, "0")}T00:00:00Z`,
        end: `2026-07-${String(day).padStart(2, "0")}T23:59:59.999999Z`,
        all_day: true,
      })),
      timed("dentist", 14),
      timed("piano", 21),
      timed("school", 16),
      timed("swim", 16),
    ];
    cal.eventsBySourceKey["__all__"] = cal.events;

    // Too low for a row in every week, high enough for one in the two that
    // have timed events: the month is tight.
    box = 250;
    reads = 0;
    realStyle = globalThis.getComputedStyle;
    vi.stubGlobal("getComputedStyle", el => {
      // The real style is slow in jsdom: ask for it only for what is not faked.
      let real = null;
      const style = () => (real ??= realStyle.call(window, el));
      reads += 1;
      const own = {
        height: () => `${heightOf(el)}px`,
        width: () => "500px",
        rowGap: () => (el.classList.contains("calendar-day") ? `${GAP}px` : "1.6px"),
        fontSize: () => (el.classList.contains("timed-title") ? "11.52px" : "16px"),
        minHeight: () => (heightOf(el) < 24 ? "0px" : "24px"),
        borderBottomWidth: () => "0px",
        getPropertyValue: () => name =>
          ({ "--day-pad-top": "0.2rem", "--day-pad-bottom": "0.3rem" })[name] ??
          style().getPropertyValue(name),
      };
      return new Proxy(
        {},
        { get: (_, key) => (key in own ? own[key]() : Reflect.get(style(), key, style())) }
      );
    });
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function () {
      if (this.classList.contains("holiday-name")) {
        const shown = nameHang !== null;
        return { height: shown ? 11 : 0, top: 0, bottom: shown ? HEADER + nameHang : 0 };
      }
      const height = heightOf(this);
      return { height, width: 500, top: 0, left: 0, right: 500, bottom: height };
    });
    vi.spyOn(Element.prototype, "clientHeight", "get").mockImplementation(() => 20);

    observers = [];
    globalThis.ResizeObserver = class {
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
    };
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    delete globalThis.ResizeObserver;
  });

  // One delivery: what each live observer watches, at its true size now.
  const deliver = (pick = targets => targets) =>
    [...observers].forEach(observer => {
      const targets = pick(observer.targets).filter(el => el.closest(".calendar-weeks"));
      if (!targets.length) return;
      observer.callback(
        targets.map(target => ({ target, contentRect: { height: heightOf(target), width: 500 } })),
        observer
      );
    });
  const frame = async () => {
    await new Promise(resolve => requestAnimationFrame(resolve));
    await flushPromises();
  };
  const settle = async () => {
    for (let i = 0; i < 2; i++) {
      deliver();
      await flushPromises();
      await frame();
    }
  };
  const drawn = w => ({
    rows: w.findAll(".calendar-weeks .timed-event").length,
    counts: w.findAll(".calendar-weeks .month-more-count").map(c => c.text()),
  });
  const RIGHT = { rows: 3, counts: ["+1 more"] };
  const mountMonth = async () => {
    const w = mountCalendar({ mode: "month", rolling: false });
    await flushPromises();
    return w;
  };

  it("draws its rows in the frame that applies the plan, not a delivery later", async () => {
    const w = await mountMonth();
    deliver();
    await flushPromises();
    await frame();
    expect(drawn(w)).toEqual(RIGHT);
  });

  it.each([
    ["the lists alone", els => els.filter(el => el.classList.contains("mv-timed"))],
    ["the lists last to first", els => [...els].reverse()],
    ["one list", els => els.filter(el => el.classList.contains("mv-timed")).slice(0, 1)],
  ])("gives the same month when the browser delivers %s", async (_, pick) => {
    const w = await mountMonth();
    deliver(pick);
    await flushPromises();
    await frame();
    expect(drawn(w)).toEqual(RIGHT);
  });

  // calvin-tcml: only where the week's share of the spare height would cut it.
  it.each([
    ["gives a tight week the part of a holiday's name under its header", 2.4, 230, 2.4],
    ["gives it nothing for a name that ends inside its header", -1, 230, 0],
    ["gives it nothing in a month high enough to hold the name", 2.4, 250, 0],
  ])("%s", async (_, hang, height, more) => {
    // Wednesday 8 July is a holiday, in a week with no timed event.
    useConfigStore().holidaysCountry = "SE";
    useHolidaysStore().fetchRange = vi.fn().mockResolvedValue({ "2026-07-08": ["A holiday"] });
    const basisWith = async (reach, high) => {
      nameHang = reach;
      box = high;
      const w = mountCalendar({ mode: "month", rolling: false });
      await flushPromises();
      await settle();
      const weeks = w.findAll(".week-days");
      const holiday = weeks.findIndex(week => week.find(".holiday-name").exists());
      expect(weeks[holiday].classes()).toContain("is-tight");
      const basis = parseFloat(weeks[holiday].element.style.flexBasis);
      w.unmount();
      return basis;
    };
    const hidden = await basisWith(null, height);
    expect(await basisWith(hang, height)).toBeCloseTo(hidden + more, 5);
    nameHang = null;
  });

  it("draws no holiday name where rows and ribbons leave it no room", async () => {
    useConfigStore().holidaysCountry = "SE";
    useHolidaysStore().fetchRange = vi.fn().mockResolvedValue({ "2026-07-08": ["A holiday"] });
    nameHang = 2.4;
    // Numbers, ribbons and two rows take 224.4px of it.
    box = 226;
    const w = await mountMonth();
    await settle();
    expect(drawn(w)).toEqual(RIGHT);
    const marked = w.findAll(".week-days.is-nameless");
    expect(marked).toHaveLength(1);
    expect(marked[0].find(".holiday-name").text()).toBe("A holiday");
    nameHang = null;
  });

  it("gives the same month after a roomy size and a low one", async () => {
    const w = await mountMonth();
    for (const height of [900, 120, 250]) {
      box = height;
      await settle();
    }
    expect(drawn(w)).toEqual(RIGHT);
  });

  it("gives the same month on a refresh", async () => {
    const w = await mountMonth();
    await settle();
    const cal = useCalendarStore();
    cal.events = cal.events.map(event => ({ ...event }));
    cal.eventsBySourceKey["__all__"] = cal.events;
    await flushPromises();
    expect(drawn(w)).toEqual(RIGHT);
    await settle();
    expect(drawn(w)).toEqual(RIGHT);
  });

  it("does nothing more once fitted: a delivery is one look at the page", async () => {
    const w = await mountMonth();
    await settle();
    const patched = vi.fn();
    new MutationObserver(patched).observe(w.element, { childList: true, subtree: true });
    reads = 0;
    deliver();
    await frame();
    const look = reads;
    await frame();
    expect(reads).toBe(look);
    expect(patched).not.toHaveBeenCalled();
  });

  it("keeps the focus on a +N more through a resize", async () => {
    const w = mount(CalendarView, {
      props: { sourceIds: [], regionId: "r1", view: { mode: "month", rolling: false } },
      attachTo: document.body,
    });
    useCalendarStore().setCurrentDate(new Date(2026, 6, 15));
    await flushPromises();
    await settle();
    w.find(".month-more-count").element.focus();
    const day = document.activeElement.dataset.dayMore;
    box = 252;
    await settle();
    expect(document.activeElement.dataset.dayMore).toBe(day);
    w.unmount();
  });
});
