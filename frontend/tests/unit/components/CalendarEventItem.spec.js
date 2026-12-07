/**
 * Unit tests for CalendarEventItem component
 * Tests functionality: event display, multi-day events, focus/selection, click handling
 */

import { describe, it, expect, beforeEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { mount } from "@vue/test-utils";
import { setActivePinia, createPinia } from "pinia";
import CalendarEventItem from "@/components/CalendarEventItem.vue";
import { useEventHelpers } from "@/composables/useEventHelpers";

// Mock useEventHelpers
vi.mock("@/composables/useEventHelpers", () => ({
  useEventHelpers: vi.fn(),
}));

describe("CalendarEventItem", () => {
  let mockEventHelpers;

  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();

    mockEventHelpers = {
      getEventColor: vi.fn(() => "#2196F3"),
      getEventTitle: vi.fn(event => event.title || "Event"),
      getEventDisplayText: vi.fn(event => {
        if (event.start && event.end) {
          return `${event.title || "Event"} ${event.start} - ${event.end}`;
        }
        return event.title || "Event";
      }),
      truncateEventTitle: vi.fn((title, length) => {
        if (title.length <= length) return title;
        return title.substring(0, length) + "...";
      }),
    };

    useEventHelpers.mockReturnValue(mockEventHelpers);
  });

  const createEvent = (overrides = {}) => ({
    id: "1",
    title: "Test Event",
    start: "2024-01-15T10:00:00",
    end: "2024-01-15T12:00:00",
    color: "#2196F3",
    _isMultiDay: false,
    _isStart: false,
    _isEnd: false,
    _isMiddle: false,
    ...overrides,
  });

  const createWrapper = (props = {}) => {
    const defaultProps = {
      event: createEvent(),
      dayIndex: 0,
      eventIndex: 0,
      dayDate: new Date("2024-01-15"),
      isFocused: false,
      isSelected: false,
      ...props,
    };

    return mount(CalendarEventItem, {
      props: defaultProps,
    });
  };

  describe("Event Display", () => {
    it("should display event title", () => {
      const event = createEvent({ title: "Meeting with Team" });
      const wrapper = createWrapper({ event });

      expect(wrapper.text()).toContain("Meeting with Team");
      expect(mockEventHelpers.getEventDisplayText).toHaveBeenCalledWith(event);
    });

    it("should display full text for single-day events", () => {
      const event = createEvent({ _isMultiDay: false, _isStart: false });
      const wrapper = createWrapper({ event });

      expect(wrapper.find(".event-text").exists()).toBe(true);
      expect(wrapper.find(".event-continuation").exists()).toBe(false);
    });

    it("should display full text for start of multi-day events", () => {
      const event = createEvent({
        _isMultiDay: true,
        _isStart: true,
        _isEnd: false,
        _isMiddle: false,
      });
      const wrapper = createWrapper({ event });

      expect(wrapper.find(".event-text").exists()).toBe(true);
      expect(wrapper.find(".event-continuation").exists()).toBe(false);
    });

    it("should display continuation for middle/end of multi-day events", () => {
      const event = createEvent({
        _isMultiDay: true,
        _isStart: false,
        _isEnd: false,
        _isMiddle: true,
        title: "Long Multi-Day Event Name",
      });
      mockEventHelpers.truncateEventTitle.mockReturnValue("Long Multi-Day...");
      const wrapper = createWrapper({ event });

      expect(wrapper.find(".event-continuation").exists()).toBe(true);
      expect(wrapper.find(".continuation-arrow").text()).toBe("←");
      expect(wrapper.find(".continuation-text").text()).toBe("Long Multi-Day...");
    });
  });

  describe("Multi-Day Event Segments", () => {
    it("should apply start class for start segment", () => {
      const event = createEvent({
        _isMultiDay: true,
        _isStart: true,
        _isEnd: false,
        _isMiddle: false,
      });
      const wrapper = createWrapper({ event });

      expect(wrapper.find(".event-item").classes()).toContain("event-start");
      expect(wrapper.find(".event-item").classes()).toContain("event-multi-day");
    });

    it("should apply end class for end segment", () => {
      const event = createEvent({
        _isMultiDay: true,
        _isStart: false,
        _isEnd: true,
        _isMiddle: false,
      });
      const wrapper = createWrapper({ event });

      expect(wrapper.find(".event-item").classes()).toContain("event-end");
      expect(wrapper.find(".event-item").classes()).toContain("event-multi-day");
    });

    it("should apply middle class for middle segment", () => {
      const event = createEvent({
        _isMultiDay: true,
        _isStart: false,
        _isEnd: false,
        _isMiddle: true,
      });
      const wrapper = createWrapper({ event });

      expect(wrapper.find(".event-item").classes()).toContain("event-middle");
      expect(wrapper.find(".event-item").classes()).toContain("event-multi-day");
    });
  });

  describe("Focus and Selection States", () => {
    it("should apply focused class when isFocused is true", () => {
      const wrapper = createWrapper({ isFocused: true });

      expect(wrapper.find(".event-item").classes()).toContain("focused");
    });

    it("should apply selected class when isSelected is true", () => {
      const wrapper = createWrapper({ isSelected: true });

      expect(wrapper.find(".event-item").classes()).toContain("selected");
    });

    it("should apply both focused and selected classes", () => {
      const wrapper = createWrapper({ isFocused: true, isSelected: true });

      expect(wrapper.find(".event-item").classes()).toContain("focused");
      expect(wrapper.find(".event-item").classes()).toContain("selected");
    });
  });

  describe("Event Color", () => {
    it("should use event color from useEventHelpers", () => {
      const event = createEvent({ color: "#FF5722" });
      mockEventHelpers.getEventColor.mockReturnValue("#FF5722");
      const wrapper = createWrapper({ event });

      const style = wrapper.find(".event-item").attributes("style");
      // Browser may convert hex to rgb, so check for either
      expect(
        style.includes("background-color: #FF5722") ||
          style.includes("background-color: rgb(255, 87, 34)")
      ).toBe(true);
      expect(mockEventHelpers.getEventColor).toHaveBeenCalledWith(event);
    });
  });

  describe("User Interactions", () => {
    it("should emit click event when clicked", async () => {
      const event = createEvent();
      const dayDate = new Date("2024-01-15");
      const wrapper = createWrapper({ event, dayDate });

      await wrapper.find(".event-item").trigger("click");

      expect(wrapper.emitted("click")).toBeTruthy();
      expect(wrapper.emitted("click")[0]).toEqual([event, dayDate]);
    });

    it("should emit click event on Enter key", async () => {
      const event = createEvent();
      const dayDate = new Date("2024-01-15");
      const wrapper = createWrapper({ event, dayDate });

      await wrapper.find(".event-item").trigger("keydown.enter");

      expect(wrapper.emitted("click")).toBeTruthy();
      expect(wrapper.emitted("click")[0]).toEqual([event, dayDate]);
    });

    it("should emit click event on Space key", async () => {
      const event = createEvent();
      const dayDate = new Date("2024-01-15");
      const wrapper = createWrapper({ event, dayDate });

      await wrapper.find(".event-item").trigger("keydown.space");

      expect(wrapper.emitted("click")).toBeTruthy();
      expect(wrapper.emitted("click")[0]).toEqual([event, dayDate]);
    });

    it("should emit focus event when focused", async () => {
      const wrapper = createWrapper({
        dayIndex: 2,
        eventIndex: 3,
      });

      await wrapper.find(".event-item").trigger("focus");

      expect(wrapper.emitted("focus")).toBeTruthy();
      expect(wrapper.emitted("focus")[0]).toEqual([2, 3]);
    });
  });

  describe("Exposed Methods", () => {
    it("should expose focus method", () => {
      const wrapper = createWrapper();
      const focusSpy = vi.spyOn(wrapper.find(".event-item").element, "focus");

      wrapper.vm.focus();

      expect(focusSpy).toHaveBeenCalled();
    });
  });

  describe("Title and Accessibility", () => {
    it("is a button, with no title tooltip (M15)", () => {
      const event = createEvent({ title: "Important Meeting" });
      mockEventHelpers.getEventTitle.mockReturnValue("Important Meeting (10:00)");
      const wrapper = createWrapper({ event });

      const chip = wrapper.find(".event-item");
      expect(chip.attributes("role")).toBe("button");
      expect(chip.attributes("title")).toBeUndefined();
      expect(chip.attributes("aria-label")).toBeUndefined();
    });

    it("names the clipped continuation chip with the full event title", () => {
      const event = createEvent({
        _isMultiDay: true,
        _isStart: false,
        _isEnd: false,
        _isMiddle: true,
        title: "Long Multi-Day Event Name",
      });
      mockEventHelpers.getEventTitle.mockReturnValue("Long Multi-Day Event Name (10:00)");
      const wrapper = createWrapper({ event });

      expect(wrapper.find(".event-continuation").exists()).toBe(true);
      expect(wrapper.find(".event-item").attributes("aria-label")).toBe(
        "Long Multi-Day Event Name (10:00)"
      );
    });

    it("should be keyboard accessible with tabindex", () => {
      const wrapper = createWrapper();

      expect(wrapper.find(".event-item").attributes("tabindex")).toBe("0");
    });
  });

  describe("Focus ring (CLV-512)", () => {
    // jsdom cannot paint, so pin the CSS contract: the ring is drawn inside
    // the chip because the day cell clips anything that bleeds past its edge.
    const source = readFileSync(
      resolve(__dirname, "../../../src/components/CalendarEventItem.vue"),
      "utf-8"
    );
    const focusRules = [...source.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
      .filter(([, selector]) => /\.event-item\s*:\s*focus|\.event-item\.focused/.test(selector))
      .map(([, selector, body]) => ({ selector: selector.trim(), body }));

    it("draws the --focus-ring outline inside the chip over a --on-event separator", () => {
      const ring = focusRules.find(({ body }) => body.includes("--focus-ring"));

      expect(ring, "no focus rule uses the --focus-ring token").toBeTruthy();
      expect(ring.body).toMatch(/outline:\s*2px solid var\(--focus-ring\)/);
      expect(ring.body).toMatch(/outline-offset:\s*-2px/);
      // The outline covers the border, so a second inset --on-event band is
      // what keeps the ring from sitting directly on the event fill.
      expect(ring.body).toMatch(/box-shadow:\s*inset 0 0 0 2px var\(--on-event/);
    });

    it("keeps the separator when a focused chip is also selected", () => {
      const combined = focusRules.find(({ selector }) =>
        /\.focused\.selected|:focus\.selected/.test(selector)
      );

      expect(combined, "no focused + selected rule").toBeTruthy();
      expect(combined.body).toMatch(/inset 0 0 0 2px var\(--on-event/);
    });

    it("pulls the focused chip back inside the cell, without the hover lift", () => {
      const box = focusRules.find(({ body }) => body.includes("margin-inline"));

      expect(box, "no focus rule clears the endcap margins").toBeTruthy();
      expect(box.body).toMatch(/margin-inline:\s*0/);
      expect(box.body).toMatch(/transform:\s*none/);

      const hover = focusRules.find(({ selector }) =>
        /:focus:hover|\.focused:hover/.test(selector)
      );
      expect(hover, "no focused + hover rule").toBeTruthy();
      expect(hover.body).toMatch(/transform:\s*none/);
    });

    it("does not draw the focus ring outside the chip, where the cell clips it", () => {
      for (const { selector, body } of focusRules) {
        expect(body, selector).not.toMatch(/box-shadow:\s*0\s+0\s+0\s+2px\s+var\(--focus-ring\)/);
      }
    });

    it("thickens the forced-colors outline as well as recolouring it", () => {
      const forced = focusRules.find(({ body }) => body.includes("Highlight"));

      expect(forced, "no forced-colors focus rule").toBeTruthy();
      expect(forced.body).toMatch(/outline:\s*4px solid Highlight/);
      expect(forced.body).toMatch(/outline-offset:\s*-4px/);
    });
  });

  describe("Selection ring (CLV-531)", () => {
    const read = path => readFileSync(resolve(__dirname, "../../../", path), "utf-8");
    const source = read("src/components/CalendarEventItem.vue");
    const rules = [...source.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => ({
      selector: selector.replace(/\/\*[\s\S]*?\*\//g, "").trim(),
      body: body.replace(/\/\*[\s\S]*?\*\//g, ""),
    }));
    const selected = rules.filter(({ selector }) => selector.includes(".selected"));

    it("paints every selection shadow inside the chip, where the cell cannot clip it", () => {
      // Split between layers only: var() fallbacks nest commas in parentheses.
      const layers = value => {
        let depth = 0;
        let flat = "";
        for (const char of value) {
          depth += char === "(" ? 1 : char === ")" ? -1 : 0;
          flat += char === "," && depth === 0 ? ";" : char;
        }
        return flat.split(";");
      };
      const shadows = selected.flatMap(({ body }) => {
        const value = body.match(/box-shadow:([^;]+);/)?.[1];
        return value ? layers(value) : [];
      });

      expect(shadows.length).toBeGreaterThan(0);
      for (const layer of shadows) expect(layer.trim()).toMatch(/^inset /);
    });

    it("keeps the selection ring colour at 3:1 against either chip ink", () => {
      // The ring sits inside the 2px --on-event band, which is white or black.
      const mix = source.match(
        /--select-ring:\s*color-mix\(in srgb, var\(--focus\) (\d+)%, var\(--on-event-ink-dark\)\)/
      );
      expect(mix, "no --select-ring mixed from --focus").toBeTruthy();
      const share = Number(mix[1]) / 100;

      const themes = JSON.parse(read("../backend/data/themes/builtin.json"));
      const focus = [
        ...[...read("src/styles/theme.css").matchAll(/^\s*--focus:\s*(#[0-9a-f]{6});/gim)].map(
          match => match[1]
        ),
        ...Object.values(themes).flatMap(theme =>
          [theme.variables?.focus, theme.dark_mode?.focus].filter(Boolean)
        ),
      ];
      expect(focus.length).toBeGreaterThanOrEqual(8);

      const luminance = channels => {
        const [r, g, b] = channels.map(c => {
          const v = c / 255;
          return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      for (const hex of focus) {
        const ring = luminance([1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) * share));
        expect(1.05 / (ring + 0.05), `${hex} on white`).toBeGreaterThanOrEqual(3);
        expect((ring + 0.05) / 0.05, `${hex} on black`).toBeGreaterThanOrEqual(3);
      }
    });
  });
});
