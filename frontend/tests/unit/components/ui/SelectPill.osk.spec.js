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

  it("leaves a list the user scrolled alone when something else joins <body>", async () => {
    await openPill({ top: 48, bottom: 96 });
    const scrolled = vi.fn();
    document.querySelector('[role="option"]').scrollIntoView = scrolled;
    const toast = document.body.appendChild(document.createElement("div"));
    await flushPromises();
    toast.remove();
    await flushPromises();
    expect(scrolled).not.toHaveBeenCalled();
  });

  it("stays above its trigger when the keyboard hides and returns", async () => {
    setKeyboard(216);
    await openPill({ top: 190, bottom: 238 });
    expect(panel().style.bottom).not.toBe("");
    setKeyboard(0);
    await flushPromises();
    expect(panel().style.top).toBe("");
    setKeyboard(216);
    await flushPromises();
    expect(panel().style.top).toBe("");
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

describe("SelectPill with the floating Keyboard button up", () => {
  let button;
  afterEach(() => button?.remove());

  // 800x480: the button is 48px tall, 16px off the bottom, so its top is y=416.
  const showButton = () => {
    button = document.createElement("button");
    button.className = "osk-open";
    button.getBoundingClientRect = () => ({ top: 416, bottom: 464, height: 48 });
    document.body.appendChild(button);
  };

  it("keeps the list above the button", async () => {
    showButton();
    await openPill({ top: 48, bottom: 96 });
    expect(lowestEdge()).toBeLessThanOrEqual(416);
  });

  it("makes room when the button appears after the list opened", async () => {
    await openPill({ top: 48, bottom: 96 });
    showButton();
    await flushPromises();
    expect(lowestEdge()).toBeLessThanOrEqual(416);
  });

  it("stays open when the button is tapped", async () => {
    showButton();
    await openPill({ top: 48, bottom: 96 });
    button.click();
    await flushPromises();
    expect(panel()).not.toBeNull();
  });
});

describe("SelectPill when the keyboard's Hide key is tapped", () => {
  // Hide removes the keyboard on the press, so the click that ends the same
  // tap lands on whatever is underneath.
  const tapHide = async landsOn => {
    const keyboard = document.createElement("div");
    keyboard.className = "calvin-osk";
    const key = keyboard.appendChild(document.createElement("button"));
    document.body.appendChild(keyboard);
    key.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    keyboard.remove();
    setKeyboard(0);
    await flushPromises();
    landsOn().click();
    await flushPromises();
  };

  it.each([
    ["the page", () => document.body],
    ["an option", () => document.querySelectorAll('[role="option"]')[1]],
    ["the trigger", () => wrapper.find("button.pill").element],
  ])("stays open with focus in the search field when the click lands on %s", async (_, el) => {
    setKeyboard(216);
    await openPill({ top: 48, bottom: 96 });
    await tapHide(el);
    expect(panel()).not.toBeNull();
    expect(wrapper.emitted("update:modelValue")).toBeUndefined();
    expect(document.activeElement).toBe(document.querySelector(".pill__search-input"));
  });

  // calvin-3geo: WebKit's leftover mousedown would take focus from the field,
  // and the Keyboard button goes with it.
  it("keeps focus from the Hide tap's leftover mousedown, and only that one", async () => {
    setKeyboard(216);
    await openPill({ top: 48, bottom: 96 });
    const keyboard = document.body.appendChild(document.createElement("div"));
    keyboard.className = "calvin-osk";
    keyboard.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    keyboard.remove();
    const mousedown = () => {
      const event = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
      wrapper.find("button.pill").element.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(mousedown()).toBe(true);
    document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    expect(mousedown()).toBe(false);
  });

  it("still closes on the next tap outside", async () => {
    setKeyboard(216);
    await openPill({ top: 48, bottom: 96 });
    await tapHide(() => document.body);
    document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    document.body.click();
    await flushPromises();
    expect(panel()).toBeNull();
  });
});

describe("SelectPill list that opens upward", () => {
  afterEach(() => vi.restoreAllMocks());

  // A 300px panel whose 240px list holds 600px of options.
  const stubSizes = () => {
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(300);
    vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(240);
    vi.spyOn(Element.prototype, "scrollHeight", "get").mockReturnValue(600);
  };

  it("keeps its height, and so the search field's place, while filtering", async () => {
    stubSizes();
    await openPill({ top: 416, bottom: 464 });
    expect(panel().style.height).toBe("660px"); // max-height caps it
    const input = document.querySelector(".pill__search-input");
    input.value = "nor";
    input.dispatchEvent(new Event("input"));
    await flushPromises();
    expect(panel().style.height).toBe("660px");
  });

  it("leaves a list that opens downward to its content", async () => {
    stubSizes();
    await openPill({ top: 48, bottom: 96 });
    expect(panel().style.height).toBe("");
  });
});
