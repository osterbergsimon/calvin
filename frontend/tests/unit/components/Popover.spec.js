import { describe, it, expect, afterEach } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import { h, ref } from "vue";
import Popover from "@/components/ui/Popover.vue";

let wrapper;

const mountOpen = async () => {
  const open = ref(true);
  wrapper = mount(
    {
      setup: () => () =>
        h(
          Popover,
          { modelValue: open.value, "onUpdate:modelValue": value => (open.value = value) },
          { default: () => h("input") }
        ),
    },
    { attachTo: document.body }
  );
  await flushPromises();
  return open;
};

const add = className => {
  const el = document.createElement("div");
  el.className = className;
  el.appendChild(document.createElement("button"));
  document.body.appendChild(el);
  return el.firstChild;
};

const press = el => el.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));

describe("Popover and the on-screen keyboard", () => {
  afterEach(() => {
    wrapper?.unmount();
    document.body.innerHTML = "";
  });

  it.each(["osk calvin-osk", "osk-open"])("stays open for a press on .%s", async className => {
    const open = await mountOpen();
    press(add(className));
    expect(open.value).toBe(true);
  });

  it("closes on a press outside", async () => {
    const open = await mountOpen();
    press(add("elsewhere"));
    expect(open.value).toBe(false);
  });

  it("swallows the click that lands elsewhere after a key press removed the keyboard", async () => {
    const open = await mountOpen();
    const outside = add("elsewhere");
    let clicks = 0;
    outside.addEventListener("click", () => clicks++);
    press(add("calvin-osk"));
    outside.click();
    expect(clicks).toBe(0);
    expect(open.value).toBe(true);
    outside.click();
    expect(clicks).toBe(1);
  });
});
