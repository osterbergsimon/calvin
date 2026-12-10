/**
 * calvin-ao9m: while the day list is open, the boxes around it carry
 * data-day-sheet-open (which raises them over the clock bar), and nothing else
 * does. It replaces an app-wide :has() rule.
 */
import { describe, it, expect, afterEach, beforeEach } from "vitest";
import { mount, enableAutoUnmount } from "@vue/test-utils";
import { defineComponent, h, nextTick } from "vue";
import { setActivePinia, createPinia } from "pinia";
import DayEventsSheet from "@/components/DayEventsSheet.vue";

enableAutoUnmount(afterEach);

const Host = defineComponent({
  props: { open: { type: Boolean } },
  setup: props => () =>
    h("div", { class: "region" }, [
      h("div", { class: "sibling" }),
      h("div", { class: "view" }, [
        h(DayEventsSheet, {
          modelValue: props.open,
          date: new Date(2026, 11, 23),
          events: [{ id: "a", title: "One", start: "2026-12-23T08:00:00Z", color: "#275f86" }],
        }),
      ]),
    ]),
});

const marked = () => [...document.querySelectorAll("[data-day-sheet-open]")].map(e => e.className);

describe("DayEventsSheet raising its region", () => {
  let app;
  beforeEach(() => {
    setActivePinia(createPinia());
    app = document.createElement("div");
    app.id = "app";
    document.body.append(app);
  });
  afterEach(() => app.remove());

  const mountHost = open => {
    const el = document.createElement("div");
    app.append(el);
    return mount(Host, { props: { open }, attachTo: el });
  };

  it("marks the boxes around the open list, up to #app, and clears them on close", async () => {
    const wrapper = mountHost(false);
    expect(marked()).toEqual([]);
    await wrapper.setProps({ open: true });
    await nextTick();
    expect(marked()).toContain("view");
    expect(marked()).toContain("region");
    expect(marked()).not.toContain("sibling");
    expect(app.hasAttribute("data-day-sheet-open")).toBe(false);
    expect(document.querySelector(".dialog-overlay[data-day-sheet-open]")).toBeNull();
    await wrapper.setProps({ open: false });
    expect(marked()).toEqual([]);
  });

  it("clears them when it is removed while open", async () => {
    const wrapper = mountHost(true);
    await nextTick();
    const region = wrapper.element;
    expect(region.hasAttribute("data-day-sheet-open")).toBe(true);
    wrapper.unmount();
    expect(region.hasAttribute("data-day-sheet-open")).toBe(false);
  });
});
