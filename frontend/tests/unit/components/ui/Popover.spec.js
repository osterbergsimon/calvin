import { describe, it, expect, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { flushPromises, mount } from "@vue/test-utils";
import { h, nextTick } from "vue";
import Popover from "@/components/ui/Popover.vue";

const triggerSlot = ({ attrs }) =>
  h("button", { ...attrs, type: "button", class: "trigger" }, "Open");

const SOURCE = readFileSync(
  resolve(__dirname, "../../../../src/components/ui/Popover.vue"),
  "utf-8"
);
const STYLE = SOURCE.slice(SOURCE.indexOf("<style"), SOURCE.indexOf("</style>"));

const wrappers = [];

describe("Popover panel CSS", () => {
  it("is position: fixed from the first paint so an unplaced panel never sits in page flow", () => {
    const rule = STYLE.slice(
      STYLE.indexOf(".popover__panel {"),
      STYLE.indexOf("}", STYLE.indexOf(".popover__panel {"))
    );
    expect(rule).toMatch(/position:\s*fixed/);
  });

  it("keeps the panel's padding clear around a field scrolled into view", () => {
    expect(STYLE).toMatch(/scroll-padding-block:\s*var\(--gap-3\)/);
  });
});

const mountPopover = (props = {}, attachTo = undefined) => {
  const wrapper = mount(Popover, {
    props: { modelValue: false, label: "More actions", ...props },
    slots: {
      trigger: triggerSlot,
      default:
        '<button type="button" class="first">First</button><button type="button" class="last">Last</button>',
    },
    global: { stubs: { teleport: true } },
    attachTo,
  });
  wrappers.push(wrapper);
  return wrapper;
};

const keydown = key =>
  document.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));

afterEach(() => {
  wrappers.splice(0).forEach(wrapper => wrapper.unmount());
  document.body.innerHTML = "";
});

describe("Popover", () => {
  it("exposes the trigger semantics and opens on click", async () => {
    const w = mountPopover();
    const trigger = w.find(".trigger");
    expect(trigger.attributes("aria-expanded")).toBe("false");
    expect(trigger.attributes("aria-haspopup")).toBe("dialog");
    expect(trigger.attributes("aria-controls")).toBeUndefined();

    await trigger.trigger("click");
    expect(w.emitted("update:modelValue")).toEqual([[true]]);
  });

  it("opens from ArrowDown on the trigger", async () => {
    const w = mountPopover();
    await w.find(".trigger").trigger("keydown", { key: "ArrowDown" });
    expect(w.emitted("update:modelValue")).toEqual([[true]]);
  });

  it("renders the panel with the raised-surface tokens and fixed placement", async () => {
    const w = mountPopover({ modelValue: true });
    await nextTick();
    const panel = w.find(".popover__panel");
    expect(panel.exists()).toBe(true);
    expect(panel.attributes("style")).toContain("position: fixed");
    expect(panel.attributes("style")).toContain("top:");

    expect(STYLE).toMatch(/z-index:\s*var\(--z-popover\)/);
    expect(STYLE).toMatch(/border-radius:\s*var\(--radius-card\)/);
    expect(STYLE).toMatch(/box-shadow:\s*var\(--elev-1\)/);
    expect(STYLE).not.toMatch(/z-index:\s*[0-9]/);
    expect(STYLE).not.toMatch(/box-shadow:\s*0/);
  });

  it("flips above the trigger when there is more room there", async () => {
    const w = mountPopover({ modelValue: false });
    w.find(".popover").element.getBoundingClientRect = () => ({
      top: 700,
      bottom: 730,
      left: 100,
      right: 220,
      width: 120,
      height: 30,
    });
    await w.setProps({ modelValue: true });
    await nextTick();
    await nextTick();
    expect(w.find(".popover__panel").attributes("style")).toContain("bottom:");
  });

  it("closes on Escape and returns focus to the opener", async () => {
    const w = mountPopover({ modelValue: false }, document.body);
    const trigger = w.find(".trigger");
    trigger.element.focus();
    await w.setProps({ modelValue: true });
    await nextTick();
    await nextTick();
    // Opening moves focus into the panel.
    expect(document.activeElement).toBe(w.find(".first").element);

    keydown("Escape");
    await nextTick();
    expect(w.emitted("update:modelValue")).toContainEqual([false]);
    expect(w.emitted("close")).toContainEqual(["escape"]);
    // The parent applies v-model, which is when focus returns.
    await w.setProps({ modelValue: false });
    await nextTick();
    await nextTick();
    expect(document.activeElement).toBe(trigger.element);
  });

  it("closes on an outside poke without stealing focus", async () => {
    const w = mountPopover({ modelValue: true }, document.body);
    await nextTick();
    const outside = document.createElement("button");
    document.body.appendChild(outside);
    outside.focus();
    outside.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    await nextTick();
    expect(w.emitted("update:modelValue")).toContainEqual([false]);
    expect(w.emitted("close")).toContainEqual(["outside"]);
    await w.setProps({ modelValue: false });
    await nextTick();
    await nextTick();
    expect(document.activeElement).toBe(outside);
  });

  it("stays open when a floating layer opened from its panel is poked", async () => {
    // A select inside the panel teleports its menu to <body>, so the menu is
    // outside the panel in the DOM but still part of the same interaction.
    const w = mountPopover({ modelValue: true }, document.body);
    await nextTick();
    const layer = document.createElement("div");
    layer.setAttribute("data-floating-layer", "");
    const option = document.createElement("li");
    layer.appendChild(option);
    document.body.appendChild(layer);
    option.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    await nextTick();
    expect(w.emitted("update:modelValue")).toBeUndefined();
    expect(w.emitted("close")).toBeUndefined();
  });

  it("Escape inside a nested select does not also close the popover", async () => {
    // The select closes its own menu on Escape and stops the key there.
    const { default: SelectPill } = await import("@/components/ui/SelectPill.vue");
    const w = mount(
      {
        components: { Popover, SelectPill },
        data: () => ({ open: true, size: "medium" }),
        template:
          "<Popover v-model=\"open\"><SelectPill v-model=\"size\" :options=\"[{value:'small',label:'Small'},{value:'medium',label:'Medium'}]\" aria-label=\"Size\" /></Popover>",
      },
      { attachTo: document.body }
    );
    wrappers.push(w);
    await nextTick();
    document.querySelector("button.pill").click();
    await nextTick();
    const list = document.querySelector('[role="listbox"]');
    expect(list).not.toBeNull();
    list.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })
    );
    await nextTick();
    expect(w.vm.open).toBe(true);
    expect(document.querySelector('[role="listbox"]')).toBeNull();
  });

  it("does not close when the panel itself is poked", async () => {
    const w = mountPopover({ modelValue: true }, document.body);
    await nextTick();
    w.find(".first").element.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    await nextTick();
    expect(w.emitted("update:modelValue")).toBeUndefined();
  });

  it("keeps the panel out of the on-screen keyboard's area", async () => {
    document.documentElement.style.setProperty("--osk-height", "300px");
    const w = mountPopover({ modelValue: false });
    w.find(".popover").element.getBoundingClientRect = () => ({
      top: 400,
      bottom: 430,
      left: 100,
      right: 220,
      width: 120,
      height: 30,
    });
    await w.setProps({ modelValue: true });
    await nextTick();
    await nextTick();
    // 768 - 300 leaves 468px: only 26px below the trigger, so flip above.
    expect(w.find(".popover__panel").attributes("style")).toContain("bottom:");
    document.documentElement.style.removeProperty("--osk-height");
  });

  // calvin-qzki: the keyboard appears after the field took focus, the panel
  // shrinks, and the field would be left below its edge.
  it("scrolls the focused field back into view when the panel shrinks", async () => {
    // A real teleport: the stub re-renders the panel and drops its focus.
    const w = mount(Popover, {
      props: { modelValue: false, label: "More actions" },
      slots: { trigger: triggerSlot, default: '<input class="field" />' },
      attachTo: document.body,
    });
    wrappers.push(w);
    w.find(".popover").element.getBoundingClientRect = () => ({
      top: 400,
      bottom: 430,
      left: 100,
      right: 220,
      width: 120,
      height: 30,
    });
    await w.setProps({ modelValue: true });
    await nextTick();
    await nextTick();
    await nextTick();
    const field = document.querySelector(".field");
    expect(document.activeElement).toBe(field);
    const scrolled = vi.fn();
    field.scrollIntoView = scrolled;

    document.documentElement.style.setProperty("--osk-height", "300px");
    await new Promise(resolve => setTimeout(resolve, 0));
    await nextTick();

    expect(scrolled).toHaveBeenCalledWith({ block: "nearest" });
    document.documentElement.style.removeProperty("--osk-height");
  });
});

describe("Popover with the floating Keyboard button up", () => {
  // 800x480: the button is 48px tall, 16px off the bottom, so its top is y=416.
  const originalHeight = window.innerHeight;
  const showButton = () => {
    const button = document.body.appendChild(document.createElement("button"));
    button.className = "osk-open";
    button.getBoundingClientRect = () => ({ top: 416, bottom: 464, height: 48 });
    return button;
  };
  const open = async () => {
    Object.defineProperty(window, "innerHeight", { value: 480, configurable: true });
    const w = mountPopover({}, document.body);
    w.find(".popover").element.getBoundingClientRect = () => ({
      top: 48,
      bottom: 96,
      left: 500,
      right: 700,
      width: 200,
    });
    await w.setProps({ modelValue: true });
    await flushPromises();
    return w;
  };
  const lowestEdge = w => {
    const { top, maxHeight } = w.find(".popover__panel").element.style;
    return parseFloat(top) + parseFloat(maxHeight);
  };
  afterEach(() => {
    Object.defineProperty(window, "innerHeight", { value: originalHeight, configurable: true });
  });

  it("keeps the panel above the button", async () => {
    showButton();
    const w = await open();
    expect(lowestEdge(w)).toBeLessThanOrEqual(416);
  });

  it("makes room when the button appears, and takes it back when it goes", async () => {
    const w = await open();
    const before = lowestEdge(w);
    expect(before).toBeGreaterThan(416);
    const button = showButton();
    await flushPromises();
    expect(lowestEdge(w)).toBeLessThanOrEqual(416);
    button.remove();
    await flushPromises();
    expect(lowestEdge(w)).toBe(before);
  });
});
