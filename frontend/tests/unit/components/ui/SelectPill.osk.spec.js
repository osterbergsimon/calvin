// calvin-9gjp: a searchable SelectPill with the on-screen keyboard up.
import { describe, it, expect, afterEach, vi } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import SelectPill from "@/components/ui/SelectPill.vue";

const OPTS = [
  { value: "se", label: "Sweden" },
  { value: "no", label: "Norway" },
];

const originalHeight = window.innerHeight;
let wrapper;

const setKeyboard = px => document.documentElement.style.setProperty("--osk-height", `${px}px`);
const panel = () => document.querySelector(".pill__panel");

// 800x480 kiosk: the keyboard takes the bottom 216px, so y=264 is its top edge.
const openPill = async ({ top, bottom }) => {
  Object.defineProperty(window, "innerHeight", { value: 480, configurable: true });
  wrapper = mount(SelectPill, {
    props: { modelValue: "se", options: OPTS, searchable: true },
    attachTo: document.body,
  });
  wrapper.find("button.pill").element.getBoundingClientRect = () => ({
    top,
    bottom,
    left: 500,
    right: 700,
    width: 200,
  });
  await wrapper.find("button.pill").trigger("click");
  await flushPromises();
};

// Where the panel's lower edge can reach, in viewport pixels from the top.
const lowestEdge = () => {
  const { top, bottom, maxHeight } = panel().style;
  return top ? parseFloat(top) + parseFloat(maxHeight) : 480 - parseFloat(bottom);
};

afterEach(() => {
  wrapper?.unmount();
  document.documentElement.style.removeProperty("--osk-height");
  Object.defineProperty(window, "innerHeight", { value: originalHeight, configurable: true });
});

describe("SelectPill with the on-screen keyboard", () => {
  it.each([
    ["near the top", { top: 48, bottom: 96 }],
    ["just above the keyboard", { top: 200, bottom: 248 }],
    ["behind the keyboard", { top: 416, bottom: 464 }],
  ])("keeps the list above the keyboard with the trigger %s", async (_, rect) => {
    setKeyboard(216);
    await openPill(rect);
    expect(lowestEdge()).toBeLessThanOrEqual(264);
  });

  it("moves the list when the keyboard appears after it opened", async () => {
    await openPill({ top: 200, bottom: 248 });
    expect(panel().style.top).toBe("254px");
    setKeyboard(216);
    await flushPromises();
    expect(lowestEdge()).toBeLessThanOrEqual(264);
  });

  it("scrolls the highlighted option back into view in the shrunken list", async () => {
    await openPill({ top: 200, bottom: 248 });
    const scrolled = vi.fn();
    document.querySelector('[role="option"]').scrollIntoView = scrolled;
    setKeyboard(216);
    await flushPromises();
    expect(scrolled).toHaveBeenCalledWith({ block: "nearest" });
  });

  it("stays open when a key on the on-screen keyboard is tapped", async () => {
    await openPill({ top: 48, bottom: 96 });
    const keyboard = document.createElement("div");
    keyboard.className = "calvin-osk";
    const key = keyboard.appendChild(document.createElement("button"));
    document.body.appendChild(keyboard);
    key.click();
    await flushPromises();
    expect(panel()).not.toBeNull();
    keyboard.remove();
  });
});
