/**
 * CalendarRibbon's accessible name (CLV-532). The gallery audit found that a
 * comma between the title and the duration tag made the name differ from the
 * visible text ("School holiday3 days"), which fails label-in-name (WCAG 2.5.3).
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { mount } from "@vue/test-utils";
import { setActivePinia, createPinia } from "pinia";
import CalendarRibbon from "@/components/CalendarRibbon.vue";
import { useEventHelpers } from "@/composables/useEventHelpers";

vi.mock("@/composables/useEventHelpers", () => ({
  useEventHelpers: vi.fn(),
}));

const ribbon = (over = {}, eventOver = {}) => ({
  event: { id: "r1", title: "School holiday", all_day: true, ...eventOver },
  startCol: 0,
  span: 3,
  lane: 0,
  continuesLeft: false,
  continuesRight: false,
  ...over,
});

const mountRibbon = props =>
  mount(CalendarRibbon, { props: { date: new Date(2026, 10, 22), ...props } });

describe("CalendarRibbon accessible name", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    useEventHelpers.mockReturnValue({
      getEventColor: () => "#26844e",
      getEventTitle: event => event.title,
    });
  });

  it("holds the visible title and duration as they read, with no comma between", () => {
    const wrapper = mountRibbon({ ribbon: ribbon() });
    const label = wrapper.attributes("aria-label");
    // What a label-in-name check reads: the DOM's own text, spaces included.
    const visible = wrapper.element.textContent.trim();

    expect(visible).toBe("School holiday 3 days");
    expect(label).toContain(visible);
  });

  it("adds what the chevrons say after the visible text", () => {
    const wrapper = mountRibbon({ ribbon: ribbon({ continuesLeft: true, continuesRight: true }) });

    expect(wrapper.attributes("aria-label")).toBe(
      "School holiday, continues from earlier, continues"
    );
  });

  it("names a one-day all-day ribbon by its tag too", () => {
    const wrapper = mountRibbon({ ribbon: ribbon({ span: 1 }) });

    expect(wrapper.attributes("aria-label")).toBe("School holiday all day");
  });
});
