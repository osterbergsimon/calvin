/**
 * Unit tests for the touch-kiosk on-screen keyboard
 * (docs/design/2026-10-29-on-screen-keyboard.md §9).
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mount } from "@vue/test-utils";
import { nextTick, ref } from "vue";
import { setActivePinia, createPinia } from "pinia";
import OnScreenKeyboard from "@/components/ui/OnScreenKeyboard.vue";
import { isTrustedKeyInTarget } from "@/composables/useOnScreenKeyboard";
import { useConfigStore } from "@/stores/config";
import { KIOSK_ROOT_CLASS } from "@/styles/breakpoints.js";

let wrapper;
let config;
let nodes = [];

const mountOsk = () => {
  wrapper = mount(OnScreenKeyboard, { attachTo: document.body });
  return wrapper;
};

const addInput = (attributes = {}) => {
  const input = document.createElement("input");
  Object.entries(attributes).forEach(([name, value]) => input.setAttribute(name, value));
  document.body.appendChild(input);
  nodes.push(input);
  return input;
};

const addContainer = (attributes = {}) => {
  const container = document.createElement("div");
  Object.entries(attributes).forEach(([name, value]) => container.setAttribute(name, value));
  document.body.appendChild(container);
  nodes.push(container);
  return container;
};

const setWidth = width =>
  Object.defineProperty(window, "innerWidth", { configurable: true, value: width });

const setHeight = height =>
  Object.defineProperty(window, "innerHeight", { configurable: true, value: height });

const setTouchPoints = count =>
  Object.defineProperty(navigator, "maxTouchPoints", { configurable: true, value: count });

const oskRoot = () => document.body.querySelector(".osk");
const isShown = () => oskRoot()?.classList.contains("osk--shown") === true;
const vmValue = name => {
  const value = wrapper.vm[name];
  if (value?.__v_isRef) return value.value;
  return value;
};

const key = token => {
  wrapper.vm.handleKeyPress(token);
  return nextTick();
};

const focus = async element => {
  element.focus();
  await nextTick();
  await nextTick();
};

const waitForFrame = () => new Promise(resolve => setTimeout(resolve, 30));

// jsdom has no TouchEvent; the composable only reads clientX/clientY.
const touchTap = (element, from = { clientX: 10, clientY: 10 }, to = from) => {
  const fire = (type, point, list) => {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, "touches", { value: list === "touches" ? [point] : [] });
    Object.defineProperty(event, "changedTouches", { value: list === "changed" ? [point] : [] });
    element.dispatchEvent(event);
  };
  fire("touchstart", from, "touches");
  fire("touchend", to, "changed");
};

const waitForOutsideHide = () => new Promise(resolve => setTimeout(resolve, 160));

// Longer than the gesture origin lives (350 ms). A compatibility click can
// arrive after that on WebKit with a tap delay, so only drags/scrolls need it.
const waitForGestureReset = () => new Promise(resolve => setTimeout(resolve, 380));

const dispatchPointer = (element, type, { pointerType, pointerId }) => {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, "pointerType", { value: pointerType });
  Object.defineProperty(event, "pointerId", { value: pointerId });
  element.dispatchEvent(event);
};

const setNavigatorLanguage = tag =>
  Object.defineProperty(navigator, "language", { configurable: true, value: tag });

// The layout key is a regular function key; the renderer rebuilds its buttons,
// so query again after the extra tick the layout watcher needs.
const pressLayoutKey = async () => {
  await key("{layout}");
  await nextTick();
};

const layoutKeyLabel = () => oskRoot().querySelector(".hg-button-layout")?.textContent.trim();
const spaceLabel = () => oskRoot().querySelector(".hg-button-space")?.textContent.trim();
const keyLabels = () =>
  [...oskRoot().querySelectorAll(".hg-button")].map(button => button.textContent.trim());
// Letter keys only: the layout key and the space-bar label are always present
// now (CLV-21) and are compared separately.
const letterLabels = () =>
  [...oskRoot().querySelectorAll(".hg-button:not(.hg-button-layout):not(.hg-button-space)")].map(
    button => button.textContent.trim()
  );
const spaceLabelButton = () => oskRoot().querySelector(".hg-button-space .osk-space-label");
const picker = () => oskRoot().querySelector(".osk-picker");
const pickerOptions = () => [...(picker()?.querySelectorAll(".osk-picker__option") ?? [])];
const pickerLabels = () =>
  pickerOptions().map(button => button.textContent.trim().replace(/\s+/g, " "));

const tapLayoutKey = async () => {
  const button = oskRoot().querySelector(".hg-button-layout");
  button.dispatchEvent(new Event("pointerdown", { bubbles: true, cancelable: true }));
  window.dispatchEvent(new Event("pointerup", { bubbles: true }));
  await nextTick();
  await nextTick();
};

describe("OnScreenKeyboard", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    config = useConfigStore();
    config.onScreenKeyboard = "on";
    config.oskLayout = null;
    config.oskExtraLayouts = [];
    window.localStorage.clear();
    document.documentElement.removeAttribute("lang");
    setNavigatorLanguage("en-US");
    setWidth(1024);
    setHeight(768);
    setTouchPoints(0);
  });

  afterEach(() => {
    wrapper?.unmount();
    wrapper = null;
    nodes.forEach(node => node.remove());
    nodes = [];
    setWidth(1024);
    setHeight(768);
    setTouchPoints(0);
    document.documentElement.removeAttribute("lang");
    window.localStorage.clear();
    document.body.innerHTML = "";
  });

  describe("show rules", () => {
    it("shows for a focused text input when enabled", async () => {
      mountOsk();
      const input = addInput();
      await focus(input);

      expect(isShown()).toBe(true);
      expect(vmValue("target")).toBe(input);
    });

    // CLV-114: on touch the browser focuses the field with the mouse events it
    // sends after touchend, hit-tested at that moment. Opening on pointerdown
    // re-laid out the lock screen first, so the tap focused whatever slid
    // under the finger and the field never got focus.
    it("does not open on pointerdown of an unfocused field, only once it has focus", async () => {
      mountOsk();
      const input = addInput();

      input.dispatchEvent(new Event("pointerdown", { bubbles: true, cancelable: true }));
      await nextTick();
      expect(isShown()).toBe(false);

      await focus(input);
      expect(isShown()).toBe(true);
      expect(vmValue("target")).toBe(input);
    });

    it("reopens on a tap of the already-focused field, once the tap has finished", async () => {
      mountOsk();
      const input = addInput();
      await focus(input);
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      await nextTick();
      expect(isShown()).toBe(false);
      expect(document.activeElement).toBe(input);

      input.dispatchEvent(new Event("pointerdown", { bubbles: true, cancelable: true }));
      await nextTick();
      expect(isShown()).toBe(false);

      input.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      await nextTick();
      expect(isShown()).toBe(true);
      expect(vmValue("target")).toBe(input);
    });

    // calvin-q9m7: WebKit leaves a focused input focused when a non-focusable
    // element is tapped, so "tap elsewhere" must hide the keyboard itself.
    it("hides and blurs the field when a click lands outside the keyboard and the field", async () => {
      mountOsk();
      const input = addInput();
      await focus(input);
      expect(isShown()).toBe(true);

      const outside = addContainer({ "data-test": "outside" });
      outside.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      await waitForFrame();

      expect(isShown()).toBe(false);
      expect(document.activeElement).not.toBe(input);
      expect(vmValue("target")).toBeNull();
    });

    // WebKit does not always send a click for a tap on non-focusable content.
    it("hides after a touch tap outside even when the browser sends no click", async () => {
      mountOsk();
      const input = addInput();
      await focus(input);
      expect(isShown()).toBe(true);

      const outside = addContainer({ "data-test": "outside-touch" });
      touchTap(outside);
      await waitForOutsideHide();

      expect(isShown()).toBe(false);
      expect(document.activeElement).not.toBe(input);
    });

    it("keeps the keyboard on a drag that starts outside", async () => {
      mountOsk();
      const input = addInput();
      await focus(input);
      expect(isShown()).toBe(true);

      const outside = addContainer({ "data-test": "outside-drag" });
      touchTap(outside, { clientX: 10, clientY: 10 }, { clientX: 10, clientY: 90 });
      await waitForOutsideHide();

      expect(isShown()).toBe(true);
    });

    it("does not steal the click from a real control outside the keyboard", async () => {
      mountOsk();
      const input = addInput();
      await focus(input);

      const button = document.createElement("button");
      button.type = "button";
      const clicked = vi.fn();
      button.addEventListener("click", clicked);
      document.body.appendChild(button);
      nodes.push(button);

      button.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      await waitForFrame();

      expect(clicked).toHaveBeenCalledTimes(1);
      expect(isShown()).toBe(false);
    });

    // calvin-q9m7: the Hide key blurs the field and records the dismissal, so
    // the rest of the same tap and focus churn cannot reopen the keyboard.
    it("keeps the keyboard hidden after the Hide key until a fresh tap on a field", async () => {
      mountOsk();
      const input = addInput();
      await focus(input);
      expect(isShown()).toBe(true);

      await key("{hide}");
      expect(isShown()).toBe(false);
      // Focus stays for the Keyboard button, but it is not a reason to reopen.
      expect(document.activeElement).toBe(input);

      // The click of the same tap lands on the still-focused field.
      input.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      await waitForFrame();
      expect(isShown()).toBe(false);

      // A fresh tap (pointerdown, then the click) is the way back.
      input.dispatchEvent(new Event("pointerdown", { bubbles: true, cancelable: true }));
      input.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      await nextTick();
      expect(isShown()).toBe(true);
      expect(vmValue("target")).toBe(input);
    });

    it("ignores the Keyboard button click left over from the Hide tap", async () => {
      mountOsk();
      const input = addInput();
      await focus(input);

      await key("{hide}");
      wrapper.vm.showKeyboard();
      await nextTick();

      expect(isShown()).toBe(false);
    });

    // CLV-27: the ⌨ Keyboard button is the way back from Hide. The guard
    // against the tap's own trailing click is the gesture, not a time window,
    // so a deliberate press works immediately.
    it("reopens a dismissed field from the Keyboard button after a fresh press", async () => {
      setTouchPoints(5);
      mountOsk();
      const input = addInput();
      await focus(input);
      await key("{hide}");
      expect(isShown()).toBe(false);

      const button = document.querySelector(".osk-open");
      expect(button).not.toBeNull();

      // The leftover click of the Hide tap lands on the button that replaced
      // the panel, and must not press it.
      button.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      await nextTick();
      expect(isShown()).toBe(false);

      // A real press is a new gesture, so no waiting is needed.
      button.dispatchEvent(new Event("pointerdown", { bubbles: true, cancelable: true }));
      button.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      await nextTick();
      expect(isShown()).toBe(true);
      expect(vmValue("target")).toBe(input);
    });

    // calvin-qzki: a closing popover removes its field, and WebKit sends no
    // focus event for that.
    it("drops the Keyboard button when the dismissed field leaves the page", async () => {
      setTouchPoints(5);
      mountOsk();
      const input = addInput();
      await focus(input);
      await key("{hide}");
      expect(document.querySelector(".osk-open")).not.toBeNull();

      input.remove();
      await waitForFrame();

      expect(document.querySelector(".osk-open")).toBeNull();
    });

    // calvin-3geo: the button must not sit on the row of an open list's trigger.
    it.each([
      ["lifts above the row of an open list's trigger", { top: 420, bottom: 464 }, "52px"],
      [
        "lifts above the whole settings row, not just its trigger",
        { top: 420, bottom: 464, row: { top: 400, bottom: 470 } },
        "72px",
      ],
      ["stays down when the row is clear of it", { top: 100, bottom: 144 }, ""],
      ["stays down when lifting would leave the list no room", { top: 100, bottom: 464 }, ""],
    ])("%s", async (_, { top, bottom, row }, lift) => {
      setTouchPoints(5);
      const rects = vi
        .spyOn(HTMLElement.prototype, "getBoundingClientRect")
        .mockImplementation(function () {
          if (this.classList.contains("osk-open")) {
            return { top: 416, bottom: 464, width: 124, height: 48 };
          }
          if (this.classList.contains("setting-row")) return { ...row, height: 70 };
          if (this.hasAttribute("aria-haspopup")) return { top, bottom, height: bottom - top };
          return { top: 0, bottom: 0, width: 0, height: 0 };
        });
      mountOsk();
      const trigger = addContainer({ "aria-haspopup": "listbox", "aria-expanded": "true" });
      if (row) {
        const wrap = addContainer({ class: "setting-row" });
        wrap.appendChild(trigger);
      }
      const input = addInput();
      await focus(input);
      await key("{hide}");
      await waitForFrame();

      expect(document.documentElement.style.getPropertyValue("--osk-button-lift")).toBe(lift);
      rects.mockRestore();
    });

    // calvin-osbe: nor on another row's control, without lifting higher than the
    // open trigger's row needs. The screen is 800 wide; the button is 124x48 at
    // y 416, bottom right (660-784) or bottom left (16-140).
    const rect = (top, bottom, left, right) => ({
      top,
      bottom,
      left,
      right,
      width: right - left,
      height: bottom - top,
    });
    const RIGHT = [660, 784];
    const LEFT = [16, 140];
    const place = async (row, controls) => {
      setTouchPoints(5);
      setWidth(800);
      const rects = vi
        .spyOn(HTMLElement.prototype, "getBoundingClientRect")
        .mockImplementation(function () {
          if (this.classList.contains("osk-open")) {
            const [left, right] = this.classList.contains("osk-open--left") ? LEFT : RIGHT;
            return rect(416, 464, left, right);
          }
          if (this.dataset.box) return rect(...this.dataset.box.split(",").map(Number));
          if (this.hasAttribute("aria-haspopup")) return rect(row[0], row[1], 660, 780);
          return rect(0, 0, 0, 0);
        });
      mountOsk();
      if (row) addContainer({ "aria-haspopup": "listbox", "aria-expanded": "true" });
      for (const box of controls) addContainer({ "data-box": box.join(","), role: "button" });
      const input = addInput();
      await focus(input);
      await key("{hide}");
      await waitForFrame();
      const result = {
        lift: document.documentElement.style.getPropertyValue("--osk-button-lift"),
        left: document.querySelector(".osk-open").classList.contains("osk-open--left"),
      };
      return { ...result, rects };
    };

    // Controls are [top, bottom, left, right].
    const homeControl = [430, 464, 700, 760];
    const cornerControl = [430, 464, 60, 120];
    it.each([
      ["moves left off a control while the row is clear", [100, 144], [homeControl], "", true],
      [
        "stays at home when both corners hold a control and the row is clear",
        [100, 144],
        [homeControl, cornerControl],
        "",
        false,
      ],
      ["lifts by the row alone where that spot is clear", [420, 464], [homeControl], "52px", false],
      [
        "takes the left corner rather than lift past the row",
        [420, 464],
        [[360, 396, 700, 760]],
        "",
        true,
      ],
      [
        "keeps the row's lift when no spot is clear",
        [420, 464],
        [[360, 396, 700, 760], cornerControl],
        "52px",
        false,
      ],
      ["ignores a control beside it", [420, 464], [[360, 396, 300, 360]], "52px", false],
      ["stays at home over controls when no list is open", null, [homeControl], "", false],
    ])("%s", async (_, row, controls, lift, left) => {
      const result = await place(row, controls);

      expect(result).toMatchObject({ lift, left });
      result.rects.mockRestore();
    });

    it("places the button once a frame, and not for the open list's own scroll", async () => {
      const { rects } = await place([420, 464], []);
      const list = addContainer({ class: "pill__panel" });
      const queries = vi.spyOn(document, "querySelectorAll");

      list.dispatchEvent(new Event("scroll"));
      await waitForFrame();
      expect(queries).not.toHaveBeenCalled();

      document.dispatchEvent(new Event("scroll"));
      document.dispatchEvent(new Event("scroll"));
      document.dispatchEvent(new Event("scroll"));
      await waitForFrame();
      // One run asks for the open triggers and then for the controls.
      expect(queries).toHaveBeenCalledTimes(2);
      queries.mockRestore();
      rects.mockRestore();
    });

    it("hides when the field it types into leaves the page", async () => {
      setTouchPoints(5);
      mountOsk();
      const input = addInput();
      await focus(input);

      input.remove();
      await waitForFrame();

      expect(isShown()).toBe(false);
      expect(document.querySelector(".osk-open")).toBeNull();
    });

    // The outside tap that closes a popover removes the field on pointerdown;
    // the click's hide() cancels the focus check queued in between.
    it("leaves no Keyboard button when the tap that removed the field hides it", async () => {
      setTouchPoints(5);
      mountOsk();
      const input = addInput();
      const outside = addContainer();
      await focus(input);

      input.blur();
      input.remove();
      outside.dispatchEvent(new Event("pointerdown", { bubbles: true }));
      outside.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await waitForFrame();

      expect(isShown()).toBe(false);
      expect(document.querySelector(".osk-open")).toBeNull();
    });

    it("moves to the field that replaces a removed one", async () => {
      setTouchPoints(5);
      mountOsk();
      const input = addInput();
      await focus(input);

      input.remove();
      const next = addInput();
      await focus(next);
      await waitForFrame();

      expect(isShown()).toBe(true);
      expect(vmValue("target")).toBe(next);
    });

    it("ignores the Hide tap even when the Keyboard button moves under the finger", async () => {
      setTouchPoints(5);
      mountOsk();
      await focus(addInput());

      // simple-keyboard hides on pointerdown, so the button replaces the panel
      // before the same tap's compatibility touchstart is dispatched.
      const hideKey = oskRoot().querySelector('.hg-button[data-skbtn="{hide}"]');
      const down = new Event("pointerdown", { bubbles: true, cancelable: true });
      Object.defineProperty(down, "pointerType", { value: "touch" });
      Object.defineProperty(down, "pointerId", { value: 7 });
      hideKey.dispatchEvent(down);
      await key("{hide}");
      expect(isShown()).toBe(false);

      const button = document.querySelector(".osk-open");
      const touchstart = new Event("touchstart", { bubbles: true, cancelable: true });
      Object.defineProperty(touchstart, "touches", { value: [{ clientX: 10, clientY: 10 }] });
      button.dispatchEvent(touchstart);
      button.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      await nextTick();

      expect(isShown()).toBe(false);
    });

    // calvin-6zkk: a tap that begins while the previous tap's 350 ms gesture
    // reset is still pending must not inherit that reset. It used to fire in the
    // middle of the new tap, wipe the tap's origin, and the tap's own click was
    // then read as a tap outside: the keyboard hid and the field blurred.
    it("keeps the keyboard for a tap that starts just after an outside tap", async () => {
      setTouchPoints(5);
      mountOsk();
      const input = addInput();
      const title = addContainer({ "data-test": "title" });
      await focus(input);
      expect(isShown()).toBe(true);

      // Tap 1, outside: pointer + touch events, no click (WebKit does not
      // always send one), so the keyboard hides from its touchend timer.
      dispatchPointer(title, "pointerdown", { pointerType: "touch", pointerId: 1 });
      touchTap(title);
      dispatchPointer(title, "pointerup", { pointerType: "touch", pointerId: 1 });
      await waitForOutsideHide();
      expect(isShown()).toBe(false);
      input.blur();
      await waitForFrame();

      // Tap 2 on the field starts 300 ms after tap 1 ended: tap 1's reset is
      // due about 50 ms into it.
      await new Promise(resolve => setTimeout(resolve, 300 - 160 - 30));
      dispatchPointer(input, "pointerdown", { pointerType: "touch", pointerId: 2 });
      const start = new Event("touchstart", { bubbles: true, cancelable: true });
      Object.defineProperty(start, "touches", { value: [{ clientX: 10, clientY: 10 }] });
      input.dispatchEvent(start);
      await new Promise(resolve => setTimeout(resolve, 90)); // tap 1's reset fires here
      dispatchPointer(input, "pointerup", { pointerType: "touch", pointerId: 2 });
      const end = new Event("touchend", { bubbles: true, cancelable: true });
      Object.defineProperty(end, "changedTouches", { value: [{ clientX: 10, clientY: 10 }] });
      input.dispatchEvent(end);
      // The compatibility mouse events: focus, then a click on whatever slid
      // under the finger once the keyboard appeared.
      await focus(input);
      expect(isShown()).toBe(true);
      const moved = addContainer({ "data-test": "moved-under-finger" });
      moved.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      await waitForOutsideHide();

      expect(isShown()).toBe(true);
      expect(document.activeElement).toBe(input);
    });

    it("ignores a second finger: it does not overwrite the tap origin", async () => {
      setTouchPoints(5);
      mountOsk();
      const input = addInput();
      const other = addContainer({ "data-test": "other" });
      await focus(input);

      // Finger 1 goes down on the field; finger 2 lands elsewhere meanwhile.
      dispatchPointer(input, "pointerdown", { pointerType: "touch", pointerId: 1 });
      dispatchPointer(other, "pointerdown", { pointerType: "touch", pointerId: 2 });
      dispatchPointer(other, "pointerup", { pointerType: "touch", pointerId: 2 });
      dispatchPointer(input, "pointerup", { pointerType: "touch", pointerId: 1 });
      // The click that ends finger 1's tap lands on a moved element: the tap
      // began on the field, so it is not a tap outside.
      const moved = addContainer({ "data-test": "moved" });
      moved.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      await waitForFrame();

      expect(isShown()).toBe(true);
    });

    it("keeps the keyboard when the compatibility click arrives late after a tap", async () => {
      mountOsk();
      const input = addInput();
      await focus(input);
      expect(isShown()).toBe(true);

      // WebKit's tap delay (cog/WPE) can hold the compatibility click back;
      // by then the card has moved under the finger. The tap started on the
      // field, so the late click must not count as an outside tap.
      touchTap(input);
      await new Promise(resolve => setTimeout(resolve, 60));

      const moved = addContainer({ "data-test": "moved-under-finger" });
      moved.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      await waitForFrame();

      expect(isShown()).toBe(true);
    });

    it("counts a mouse press as a new gesture even if its pointer id is stale", async () => {
      setTouchPoints(5);
      mountOsk();
      const input = addInput();
      await focus(input);

      // A mouse released outside the window never sends pointerup.
      dispatchPointer(document.body, "pointerdown", { pointerType: "mouse", pointerId: 1 });
      await key("{hide}");
      expect(isShown()).toBe(false);

      // The next mouse press reuses the id but is still a new gesture, so the
      // ⌨ Keyboard button opens at once.
      dispatchPointer(document.body, "pointerdown", { pointerType: "mouse", pointerId: 1 });
      const button = document.querySelector(".osk-open");
      button.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      await nextTick();

      expect(isShown()).toBe(true);
      expect(vmValue("target")).toBe(input);
    });

    it("forgets stale pointers when the window loses focus", async () => {
      setTouchPoints(5);
      mountOsk();
      const input = addInput();
      await focus(input);

      dispatchPointer(document.body, "pointerdown", { pointerType: "pen", pointerId: 5 });
      await key("{hide}");
      expect(isShown()).toBe(false);

      window.dispatchEvent(new Event("blur"));
      dispatchPointer(document.body, "pointerdown", { pointerType: "pen", pointerId: 5 });
      const button = document.querySelector(".osk-open");
      button.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      await nextTick();

      expect(isShown()).toBe(true);
      expect(vmValue("target")).toBe(input);
    });

    it("lets Enter or Space on the Keyboard button work after a pointer Hide", async () => {
      setTouchPoints(5);
      mountOsk();
      await focus(addInput());
      await key("{hide}");
      expect(isShown()).toBe(false);

      // A keyboard activation of the button has no pointer gesture to bump the
      // serial; the keydown itself clears the dismissal guard.
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      const button = document.querySelector(".osk-open");
      button.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      await nextTick();

      expect(isShown()).toBe(true);
    });

    it("reopens a dismissed field after it actually loses focus and is refocused", async () => {
      mountOsk();
      const input = addInput();
      await focus(input);
      await key("{hide}");
      expect(isShown()).toBe(false);

      input.blur();
      await waitForFrame();
      await focus(input);

      expect(isShown()).toBe(true);
      expect(vmValue("target")).toBe(input);
    });

    it("does not judge a later click by a drag that started on the field", async () => {
      mountOsk();
      const input = addInput();
      await focus(input);
      expect(isShown()).toBe(true);

      // A drag that starts on the field and ends elsewhere produces no click.
      touchTap(input, { clientX: 10, clientY: 10 }, { clientX: 10, clientY: 200 });
      await waitForGestureReset();
      expect(isShown()).toBe(true);

      const outside = addContainer({ "data-test": "after-drag" });
      outside.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      await waitForFrame();

      expect(isShown()).toBe(false);
    });

    it("keeps the keyboard on a tap of the label of the focused field", async () => {
      mountOsk();
      const input = addInput({ id: "osk-labeled-field" });
      const label = document.createElement("label");
      label.setAttribute("for", "osk-labeled-field");
      label.textContent = "Name";
      document.body.appendChild(label);
      nodes.push(label);
      await focus(input);
      expect(isShown()).toBe(true);

      touchTap(label);
      await waitForOutsideHide();
      expect(isShown()).toBe(true);
      expect(document.activeElement).toBe(input);

      label.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      await waitForFrame();
      expect(isShown()).toBe(true);
      expect(document.activeElement).toBe(input);
    });

    it("drives an OSK field inside a dialog and hides on a tap of the dialog surface", async () => {
      mountOsk();
      const dialog = document.createElement("dialog");
      dialog.setAttribute("open", "");
      const input = document.createElement("input");
      const surface = document.createElement("p");
      surface.textContent = "Dialog body";
      dialog.append(input, surface);
      document.body.appendChild(dialog);
      nodes.push(dialog, input, surface);

      await focus(input);
      expect(isShown()).toBe(true);

      await key("a");
      expect(input.value).toBe("a");

      touchTap(surface);
      await waitForOutsideHide();

      expect(isShown()).toBe(false);
      expect(document.activeElement).not.toBe(input);
    });

    it("removes its listeners on stop()", async () => {
      const removeListener = vi.spyOn(document, "removeEventListener");
      mountOsk();
      const input = addInput();
      await focus(input);
      expect(isShown()).toBe(true);

      wrapper.vm.stop();
      await nextTick();
      expect(isShown()).toBe(false);

      const removed = removeListener.mock.calls.map(([type]) => type);
      removeListener.mockRestore();
      expect(removed).toEqual(
        expect.arrayContaining([
          "focusin",
          "focusout",
          "click",
          "pointerdown",
          "pointerup",
          "pointercancel",
          "touchstart",
          "touchend",
          "touchcancel",
          "keydown",
        ])
      );

      input.blur();
      await waitForFrame();
      await focus(input);
      expect(isShown()).toBe(false);

      input.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      await nextTick();
      expect(isShown()).toBe(false);
    });

    // CLV-114: WebKit sends the compatibility mousedown of a touch tap even
    // though the panel prevented pointerdown. Its default action moves focus
    // to the key button (tabindex=-1 is still focusable), the field blurs and
    // the keyboard hides after the first key.
    describe("compatibility mousedown of a tap", () => {
      // jsdom has no PointerEvent, so simple-keyboard would fall back to mouse
      // handlers that prevent mousedown themselves. Every target browser has
      // one, and then simple-keyboard only binds pointerdown.
      const hadPointerEvent = "PointerEvent" in window;
      beforeEach(() => {
        if (!hadPointerEvent) window.PointerEvent = class PointerEvent extends MouseEvent {};
      });
      afterEach(() => {
        if (!hadPointerEvent) delete window.PointerEvent;
      });

      it("default-prevents a key's mousedown so focus stays on the field", async () => {
        mountOsk();
        const input = addInput();
        await focus(input);
        expect(isShown()).toBe(true);

        const button = oskRoot().querySelector('.hg-button[data-skbtn="a"]');
        expect(button.onmousedown).toBeNull();
        const mousedown = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
        button.dispatchEvent(mousedown);
        expect(mousedown.defaultPrevented).toBe(true);

        // jsdom has no default action for mousedown: play the browser's part.
        if (!mousedown.defaultPrevented) button.focus();
        await waitForFrame();

        expect(document.activeElement).toBe(input);
        expect(isShown()).toBe(true);
      });

      it("default-prevents mousedown anywhere on the panel, the layout picker included", async () => {
        mountOsk();
        const input = addInput();
        await focus(input);
        wrapper.vm.openLayoutPicker();
        await nextTick();
        expect(pickerOptions().length).toBeGreaterThan(0);

        for (const node of [oskRoot(), ...pickerOptions()]) {
          const mousedown = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
          node.dispatchEvent(mousedown);
          expect(mousedown.defaultPrevented).toBe(true);
        }
      });
    });

    it("does not open on a click of a field that is not focused", async () => {
      mountOsk();
      const input = addInput();

      input.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      await nextTick();

      expect(isShown()).toBe(false);
    });

    it("ignores time inputs, readonly inputs and data-osk=off areas", async () => {
      mountOsk();
      const time = addInput({ type: "time" });
      const readonly = addInput({ readonly: "" });
      const area = addContainer({ "data-osk": "off" });
      const insideOff = document.createElement("input");
      area.appendChild(insideOff);
      nodes.push(insideOff);

      for (const element of [time, readonly, insideOff]) {
        await focus(element);
        expect(isShown()).toBe(false);
      }
    });

    it("never shows in auto mode without a touch screen", async () => {
      config.onScreenKeyboard = "auto";
      setTouchPoints(0);
      mountOsk();
      const input = addInput();

      await focus(input);

      expect(isShown()).toBe(false);
    });

    it("never shows in auto mode on a phone-width viewport (<= 600px)", async () => {
      config.onScreenKeyboard = "auto";
      setTouchPoints(5);
      setWidth(600);
      mountOsk();
      const input = addInput();

      await focus(input);

      expect(isShown()).toBe(false);
    });

    it("shows in auto mode for a touch screen wider than the phone breakpoint", async () => {
      config.onScreenKeyboard = "auto";
      setTouchPoints(5);
      setWidth(800);
      mountOsk();
      const input = addInput();

      await focus(input);

      expect(isShown()).toBe(true);
    });

    it("uses the shared phone breakpoint: 601px is not a phone", async () => {
      config.onScreenKeyboard = "auto";
      setTouchPoints(5);
      setWidth(601);
      mountOsk();
      const input = addInput();

      await focus(input);

      expect(isShown()).toBe(true);
    });

    it("hides an auto-mode keyboard if the viewport shrinks to phone width", async () => {
      config.onScreenKeyboard = "auto";
      setTouchPoints(5);
      setWidth(800);
      mountOsk();
      const input = addInput();
      await focus(input);
      expect(isShown()).toBe(true);

      setWidth(600);
      window.dispatchEvent(new Event("resize"));
      await nextTick();
      await nextTick();

      expect(isShown()).toBe(false);
    });

    it("never shows in auto mode on a landscape phone (667x375 touch)", async () => {
      config.onScreenKeyboard = "auto";
      setTouchPoints(5);
      setWidth(667);
      setHeight(375);
      mountOsk();
      const input = addInput();

      await focus(input);

      expect(isShown()).toBe(false);
    });

    it("never shows in auto mode on a 640x360 landscape Android", async () => {
      config.onScreenKeyboard = "auto";
      setTouchPoints(5);
      setWidth(640);
      setHeight(360);
      mountOsk();

      await focus(addInput());

      expect(isShown()).toBe(false);
    });

    it("still shows in auto mode on the 800x480 touch kiosk", async () => {
      document.documentElement.classList.add(KIOSK_ROOT_CLASS);
      try {
        config.onScreenKeyboard = "auto";
        setTouchPoints(5);
        setWidth(800);
        setHeight(480);
        mountOsk();

        await focus(addInput());

        expect(isShown()).toBe(true);
      } finally {
        document.documentElement.classList.remove(KIOSK_ROOT_CLASS);
      }
    });

    it("never shows when the setting is off", async () => {
      config.onScreenKeyboard = "off";
      setTouchPoints(5);
      mountOsk();
      const input = addInput();

      await focus(input);

      expect(isShown()).toBe(false);
    });

    it("shows on a desktop in always mode", async () => {
      config.onScreenKeyboard = "on";
      setTouchPoints(0);
      mountOsk();
      const input = addInput();

      await focus(input);

      expect(isShown()).toBe(true);
    });
  });

  describe("layouts", () => {
    it("gives URL fields the URL layout and number fields the numeric pad", async () => {
      mountOsk();
      const url = addInput({ type: "url" });
      await focus(url);
      expect(vmValue("layout")).toBe("url");
      expect(oskRoot().querySelector(".hg-layout-url")).not.toBeNull();

      const number = addInput({ type: "number" });
      await focus(number);
      expect(vmValue("layout")).toBe("numeric");
      expect(oskRoot().classList.contains("osk--numeric")).toBe(true);
      expect(oskRoot().querySelector(".hg-layout-numeric")).not.toBeNull();
      expect(oskRoot().querySelector(".hg-button-enter").textContent.trim()).toBe("Done");
    });

    it("switches to symbols and back to the field's base layout", async () => {
      mountOsk();
      const url = addInput({ type: "url" });
      await focus(url);

      await key("{numbers}");
      expect(vmValue("layout")).toBe("symbols");
      await key("{abc}");
      expect(vmValue("layout")).toBe("url");
    });
  });

  describe("letter layouts", () => {
    it("puts å ö ä on the letter layer for sv, and Shift capitalises them", async () => {
      config.oskLayout = "sv";
      mountOsk();
      const input = addInput();
      await focus(input);

      const labels = keyLabels();
      expect(labels).toEqual(expect.arrayContaining(["å", "ö", "ä"]));

      await key("{shift}");
      await key("å");

      expect(input.value).toBe("Å");
    });

    it("gives sv and fi the same letters, and de a QWERTZ layer", async () => {
      config.oskLayout = "sv";
      mountOsk();
      await focus(addInput());
      const sv = letterLabels();

      wrapper.unmount();
      wrapper = null;
      document.body.innerHTML = "";
      config.oskLayout = "fi";
      mountOsk();
      await focus(addInput());
      expect(letterLabels()).toEqual(sv);

      wrapper.unmount();
      wrapper = null;
      document.body.innerHTML = "";
      config.oskLayout = "de";
      mountOsk();
      await focus(addInput());
      const de = keyLabels();
      expect(de.indexOf("z")).toBe(de.indexOf("t") + 1);
      expect(de).toEqual(expect.arrayContaining(["ü", "ö", "ä", "ß"]));
    });

    it("always shows the layout key and the space-bar label, even without extras", async () => {
      config.oskLayout = "sv";
      mountOsk();
      await focus(addInput());

      expect(layoutKeyLabel()).toBe("SV");
      expect(spaceLabel()).toBe("Svenska");
      const layoutKey = oskRoot().querySelector(".hg-button-layout");
      expect(layoutKey.getAttribute("aria-label")).toBe(
        "Keyboard layout: Svenska. Opens the list."
      );
      expect(layoutKey.getAttribute("aria-haspopup")).toBe("true");
    });

    it("puts the layout key on url and email fields too", async () => {
      config.oskLayout = "de";
      mountOsk();
      await focus(addInput({ type: "url" }));
      expect(layoutKeyLabel()).toBe("DE");

      await focus(addInput({ type: "email" }));
      expect(layoutKeyLabel()).toBe("DE");
    });

    it("cycles main → extras → main and labels the key with the layout code", async () => {
      config.oskLayout = "sv";
      config.oskExtraLayouts = ["en", "fi"];
      mountOsk();
      await focus(addInput());

      expect(layoutKeyLabel()).toBe("SV");
      expect(keyLabels()).toContain("å");

      await pressLayoutKey();
      expect(layoutKeyLabel()).toBe("EN");
      expect(keyLabels()).not.toContain("å");

      await pressLayoutKey();
      expect(layoutKeyLabel()).toBe("FI");
      expect(keyLabels()).toContain("å");

      await pressLayoutKey();
      expect(layoutKeyLabel()).toBe("SV");
      expect(vmValue("activeLetterLayout")).toBe("sv");
    });

    it("names the active layout on the space bar and in the layout key's aria-label", async () => {
      config.oskLayout = "sv";
      config.oskExtraLayouts = ["en"];
      mountOsk();
      await focus(addInput());

      expect(spaceLabel()).toBe("Svenska");
      expect(oskRoot().querySelector(".hg-button-space .osk-space-name")).not.toBeNull();
      expect(oskRoot().querySelector(".hg-button-layout").getAttribute("aria-label")).toBe(
        "Switch keyboard layout, now Svenska"
      );

      await pressLayoutKey();

      expect(spaceLabel()).toBe("English");
      expect(oskRoot().querySelector(".hg-button-layout").getAttribute("aria-label")).toBe(
        "Switch keyboard layout, now English"
      );
    });

    it("keeps the active layout across hide and show, and remembers it on the device", async () => {
      config.oskLayout = "sv";
      config.oskExtraLayouts = ["en"];
      mountOsk();
      const first = addInput();
      await focus(first);

      await pressLayoutKey();
      expect(layoutKeyLabel()).toBe("EN");
      expect(window.localStorage.getItem("calvin-osk-device-layout")).toBe("en");

      await key("{hide}");
      expect(isShown()).toBe(false);

      const second = addInput();
      await focus(second);

      expect(isShown()).toBe(true);
      expect(layoutKeyLabel()).toBe("EN");
      expect(keyLabels()).not.toContain("å");
    });

    it("keeps a device choice even when it leaves Settings (CLV-21 §5)", async () => {
      config.oskLayout = "sv";
      config.oskExtraLayouts = ["en"];
      mountOsk();
      await focus(addInput());

      await pressLayoutKey();
      expect(vmValue("activeLetterLayout")).toBe("en");

      config.oskExtraLayouts = [];
      await nextTick();
      await nextTick();

      expect(vmValue("activeLetterLayout")).toBe("en");
      expect(layoutKeyLabel()).toBe("EN");
      expect(keyLabels()).not.toContain("å");
    });

    it("cycles from an off-list device choice to the main layout", async () => {
      window.localStorage.setItem("calvin-osk-device-layout", "de");
      config.oskLayout = "sv";
      config.oskExtraLayouts = ["en"];
      mountOsk();
      await focus(addInput());

      expect(vmValue("activeLetterLayout")).toBe("de");
      expect(layoutKeyLabel()).toBe("DE");

      await tapLayoutKey();

      expect(vmValue("activeLetterLayout")).toBe("sv");
      expect(layoutKeyLabel()).toBe("SV");
    });

    it("ignores a stored layout that is no longer valid", async () => {
      window.localStorage.setItem("calvin-osk-device-layout", "xx");
      config.oskLayout = "da";
      mountOsk();
      await focus(addInput());

      expect(vmValue("activeLetterLayout")).toBe("da");
      expect(keyLabels()).toEqual(expect.arrayContaining(["æ", "ø", "å"]));
    });

    it("ignores and removes the legacy auto-written key, so upgrades follow Settings", async () => {
      // r132's immediate watcher wrote this on every device.
      window.localStorage.setItem("calvin-osk-layout", "de");
      config.oskLayout = "sv";
      mountOsk();
      await focus(addInput());

      expect(vmValue("activeLetterLayout")).toBe("sv");
      expect(keyLabels()).toContain("å");
      expect(vmValue("deviceLayout")).toBeNull();
      expect(window.localStorage.getItem("calvin-osk-layout")).toBeNull();

      await tapLayoutKey();
      expect(pickerOptions()[0].getAttribute("aria-pressed")).toBe("true");
    });

    it("resolves an unset layout once from navigator.language and caches it", async () => {
      setNavigatorLanguage("sv-SE");
      config.oskLayout = null;
      mountOsk();
      await focus(addInput());

      expect(vmValue("activeLetterLayout")).toBe("sv");
      expect(keyLabels()).toContain("å");
      expect(window.localStorage.getItem("calvin-osk-layout-hint")).toBe("sv");
    });

    it("never follows the UI language or <html lang>", async () => {
      // Owner requirement: an English UI with a Swedish keyboard.
      setNavigatorLanguage("en-US");
      document.documentElement.lang = "en";
      config.oskLayout = "sv";
      config.oskExtraLayouts = ["en"];
      mountOsk();
      await focus(addInput());

      expect(vmValue("activeLetterLayout")).toBe("sv");
      expect(keyLabels()).toContain("å");

      document.documentElement.lang = "de";
      await nextTick();
      expect(vmValue("activeLetterLayout")).toBe("sv");
      expect(layoutKeyLabel()).toBe("SV");

      await pressLayoutKey();
      expect(vmValue("activeLetterLayout")).toBe("en");

      document.documentElement.setAttribute("lang", "fr");
      await nextTick();
      expect(vmValue("activeLetterLayout")).toBe("en");
      expect(layoutKeyLabel()).toBe("EN");
    });

    it("keeps url and email fields on the active letter layer", async () => {
      config.oskLayout = "de";
      mountOsk();
      await focus(addInput({ type: "url" }));

      expect(vmValue("layout")).toBe("url");
      const labels = keyLabels();
      expect(labels).toEqual(expect.arrayContaining(["z", "ü", "ö", "ä"]));
      expect(oskRoot().querySelector(".hg-button-space").getAttribute("aria-label")).toBe("Space");
    });
  });

  describe("text insertion", () => {
    it("inserts at the caret in the middle of a string and dispatches input", async () => {
      mountOsk();
      const input = addInput();
      input.value = "abcd";
      input.setSelectionRange(2, 2);
      const inputEvent = vi.fn();
      input.addEventListener("input", inputEvent);
      await focus(input);

      await key("X");

      expect(input.value).toBe("abXcd");
      expect(input.selectionStart).toBe(3);
      expect(inputEvent).toHaveBeenCalledTimes(1);
    });

    it("deletes a selected range with Backspace", async () => {
      mountOsk();
      const input = addInput();
      input.value = "hello";
      input.setSelectionRange(1, 4);
      await focus(input);

      await key("{bksp}");

      expect(input.value).toBe("ho");
      expect(input.selectionStart).toBe(1);
    });

    it("deletes a multi-byte code point as one unit", async () => {
      mountOsk();
      const input = addInput();
      input.value = "xå";
      input.setSelectionRange(2, 2);
      await focus(input);

      await key("{bksp}");

      expect(input.value).toBe("x");
    });

    it("respects maxlength", async () => {
      mountOsk();
      const input = addInput({ maxlength: "3" });
      input.value = "ab";
      input.setSelectionRange(2, 2);
      await focus(input);

      await key("c");
      await key("d");

      expect(input.value).toBe("abc");
    });

    it("updates a v-model through the dispatched input event", async () => {
      const Harness = {
        template: '<input v-model="value" />',
        setup() {
          return { value: ref("") };
        },
      };
      const harness = mount(Harness, { attachTo: document.body });
      mountOsk();
      const input = harness.find("input").element;
      await focus(input);

      await key("a");

      expect(harness.vm.value).toBe("a");
      harness.unmount();
    });
  });

  describe("shift", () => {
    it("resets after one capital", async () => {
      mountOsk();
      const input = addInput();
      await focus(input);

      await key("{shift}");
      await key("a");
      await key("b");

      expect(input.value).toBe("Ab");
    });

    it("does not upper-case multi-character buttons such as .com", async () => {
      mountOsk();
      const input = addInput();
      await focus(input);

      await key("{shift}");
      await key(".com");

      expect(input.value).toBe(".com");
    });

    it("locks caps when Shift is tapped twice within 400ms", async () => {
      mountOsk();
      const input = addInput();
      await focus(input);

      await key("{shift}");
      await key("{shift}");
      await key("a");
      await key("b");
      await key("{shift}");
      await key("c");

      expect(input.value).toBe("ABc");
    });
  });

  describe("enter", () => {
    it("submits the form and takes the primary button's label", async () => {
      mountOsk();
      const form = document.createElement("form");
      const input = document.createElement("input");
      const submit = document.createElement("button");
      submit.type = "submit";
      submit.textContent = "Sign in";
      form.append(input, submit);
      document.body.appendChild(form);
      nodes.push(form);
      form.requestSubmit = vi.fn();

      await focus(input);

      expect(oskRoot().querySelector(".hg-button-enter").textContent.trim()).toBe("Sign in");
      await key("{enter}");
      expect(form.requestSubmit).toHaveBeenCalledTimes(1);
    });

    it("runs an existing keyup.enter handler", async () => {
      mountOsk();
      const input = addInput();
      const handler = vi.fn();
      input.addEventListener("keyup", event => {
        if (event.key === "Enter") handler();
      });
      await focus(input);

      await key("{enter}");

      expect(handler).toHaveBeenCalledTimes(1);
    });

    it("does not submit when the Enter keydown was prevented", async () => {
      mountOsk();
      const form = document.createElement("form");
      const input = document.createElement("input");
      form.appendChild(input);
      document.body.appendChild(form);
      nodes.push(form);
      form.requestSubmit = vi.fn();
      input.addEventListener("keydown", event => {
        if (event.key === "Enter") event.preventDefault();
      });
      await focus(input);

      await key("{enter}");

      expect(form.requestSubmit).not.toHaveBeenCalled();
    });
  });

  describe("hiding", () => {
    it("only treats trusted key presses in the target as hardware input", () => {
      const input = addInput();
      const other = addInput();

      expect(isTrustedKeyInTarget({ isTrusted: true, target: input }, input)).toBe(true);
      expect(isTrustedKeyInTarget({ isTrusted: false, target: input }, input)).toBe(false);
      expect(isTrustedKeyInTarget({ isTrusted: true, target: other }, input)).toBe(false);
      expect(isTrustedKeyInTarget(null, input)).toBe(false);
    });

    it("ignores a synthetic (untrusted) keydown", async () => {
      mountOsk();
      const input = addInput();
      await focus(input);

      input.dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true }));
      await nextTick();

      expect(isShown()).toBe(true);
    });

    it("hides on Escape", async () => {
      mountOsk();
      const input = addInput();
      await focus(input);

      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      await nextTick();

      expect(isShown()).toBe(false);
    });

    it("hides after focus leaves for the body", async () => {
      mountOsk();
      const input = addInput();
      await focus(input);
      expect(isShown()).toBe(true);

      input.blur();
      await waitForFrame();

      expect(isShown()).toBe(false);
    });

    it("stays visible while focus moves between two fields", async () => {
      mountOsk();
      const first = addInput();
      const second = addInput();
      await focus(first);
      expect(isShown()).toBe(true);

      await focus(second);
      await waitForFrame();

      expect(isShown()).toBe(true);
      expect(vmValue("target")).toBe(second);
    });
  });

  describe("scroll to field", () => {
    it("keeps the focused field fully above the keyboard with a margin", async () => {
      setWidth(1280);
      setHeight(800);
      mountOsk();

      const scroller = addContainer();
      scroller.style.overflowY = "auto";
      Object.defineProperty(scroller, "scrollHeight", { configurable: true, value: 2000 });
      Object.defineProperty(scroller, "clientHeight", { configurable: true, value: 700 });
      const input = document.createElement("input");
      scroller.appendChild(input);
      nodes.push(input);
      input.getBoundingClientRect = () => ({
        top: 700,
        bottom: 740,
        height: 40,
        width: 240,
        left: 0,
        right: 240,
        x: 0,
        y: 700,
        toJSON: () => ({}),
      });

      await focus(input);
      await waitForFrame();

      const keyboardHeight = Math.round(800 * 0.45) > 300 ? 300 : Math.round(800 * 0.45);
      const visibleBottom = 800 - keyboardHeight - 16;
      const fieldBottom = input.getBoundingClientRect().bottom - scroller.scrollTop;

      expect(scroller.scrollTop).toBeGreaterThan(0);
      expect(fieldBottom).toBeLessThanOrEqual(visibleBottom);
    });

    it("brings a field in error into view together with its message", async () => {
      setWidth(1280);
      setHeight(800);
      mountOsk();

      const scroller = addContainer();
      scroller.style.overflowY = "auto";
      Object.defineProperty(scroller, "scrollHeight", { configurable: true, value: 2000 });
      Object.defineProperty(scroller, "clientHeight", { configurable: true, value: 700 });
      const input = document.createElement("input");
      input.setAttribute("aria-invalid", "true");
      input.setAttribute("aria-describedby", "why-refused");
      const message = document.createElement("p");
      message.id = "why-refused";
      scroller.append(input, message);
      nodes.push(input, message);
      const at = (y, height) => () => {
        const top = y - scroller.scrollTop;
        return { top, bottom: top + height, height, width: 240 };
      };
      input.getBoundingClientRect = at(420, 40);
      message.getBoundingClientRect = at(464, 80);

      await focus(input);
      await waitForFrame();

      // The keyboard takes 300px of 800, and 16px is kept above it.
      expect(message.getBoundingClientRect().bottom).toBeLessThanOrEqual(800 - 300 - 16);
    });

    it("does not scroll when the field is already clear of the keyboard", async () => {
      setWidth(1280);
      setHeight(800);
      mountOsk();

      const scroller = addContainer();
      scroller.style.overflowY = "auto";
      Object.defineProperty(scroller, "scrollHeight", { configurable: true, value: 2000 });
      Object.defineProperty(scroller, "clientHeight", { configurable: true, value: 700 });
      const input = document.createElement("input");
      scroller.appendChild(input);
      nodes.push(input);
      input.getBoundingClientRect = () => ({
        top: 100,
        bottom: 140,
        height: 40,
        width: 240,
        left: 0,
        right: 240,
        x: 0,
        y: 100,
        toJSON: () => ({}),
      });

      await focus(input);
      await waitForFrame();

      expect(scroller.scrollTop).toBe(0);
    });
  });

  describe("height variable", () => {
    it("publishes --osk-height on show and resets it to 0px on hide", async () => {
      mountOsk();
      const input = addInput();
      await focus(input);

      const shownHeight = document.documentElement.style.getPropertyValue("--osk-height");
      expect(parseInt(shownHeight, 10)).toBeGreaterThan(0);

      await key("{hide}");

      expect(document.documentElement.style.getPropertyValue("--osk-height")).toBe("0px");
    });
  });

  describe("accessibility", () => {
    it("renders a labelled group with non-tabbable buttons", async () => {
      mountOsk();
      const input = addInput();
      await focus(input);

      expect(oskRoot().getAttribute("role")).toBe("group");
      expect(oskRoot().getAttribute("aria-label")).toBe("On-screen keyboard");
      const buttons = [...oskRoot().querySelectorAll("button.hg-button")];
      expect(buttons.length).toBeGreaterThan(0);
      buttons.forEach(button => {
        expect(button.getAttribute("type")).toBe("button");
        expect(button.getAttribute("tabindex")).toBe("-1");
      });
      expect(oskRoot().querySelector(".hg-button-bksp").getAttribute("aria-label")).toBe(
        "Backspace"
      );
      expect(oskRoot().querySelector(".hg-button-shift").getAttribute("aria-label")).toBe("Shift");
      expect(oskRoot().querySelector(".hg-button-hide").getAttribute("aria-label")).toBe(
        "Hide keyboard"
      );
      expect(oskRoot().querySelector(".hg-button-space").textContent.trim()).toBe("English");
      const spaceLabel = spaceLabelButton();
      // calvin-zre9: the space key is a button, so nothing inside it is one.
      expect(spaceLabel.closest(".hg-button-space")).not.toBeNull();
      expect(
        oskRoot().querySelector('.hg-button-space [role="button"], .hg-button-space [tabindex]')
      ).toBeNull();
      expect(spaceLabel.hasAttribute("aria-label")).toBe(false);
    });
  });

  // calvin-zre9: Shift on was shown by colour only.
  it("exposes the Shift state as aria-pressed", async () => {
    setTouchPoints(5);
    mountOsk();
    await focus(addInput({ type: "text" }));
    const shift = () => oskRoot().querySelector('[data-skbtn="{shift}"]');
    const before = shift().getAttribute("aria-pressed");
    await key("{shift}");
    await nextTick();
    expect([before, shift().getAttribute("aria-pressed")]).toEqual(["false", "true"]);
    // A second quick tap locks capitals, a third releases them.
    await key("{shift}");
    await nextTick();
    expect(shift().getAttribute("aria-pressed")).toBe("true");
    await key("{shift}");
    await nextTick();
    expect(shift().getAttribute("aria-pressed")).toBe("false");
  });

  describe("layout picker (CLV-21)", () => {
    const openPicker = async () => {
      await tapLayoutKey();
      return picker();
    };
    const chooseOption = async index => {
      pickerOptions()[index].dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await nextTick();
      await nextTick();
    };

    it("opens on a tap of the layout key when no extras are set", async () => {
      config.oskLayout = "sv";
      mountOsk();
      await focus(addInput());

      await tapLayoutKey();

      expect(picker()).not.toBeNull();
      expect(vmValue("pickerOpen")).toBe(true);
      expect(vmValue("layout")).toBe("default");
    });

    it("cycles on a tap when extras are set, without opening the picker", async () => {
      config.oskLayout = "sv";
      config.oskExtraLayouts = ["en"];
      mountOsk();
      await focus(addInput());

      await tapLayoutKey();

      expect(picker()).toBeNull();
      expect(vmValue("activeLetterLayout")).toBe("en");
      expect(layoutKeyLabel()).toBe("EN");
    });

    it("opens on a 500ms long-press, with and without extras", async () => {
      config.oskLayout = "sv";
      config.oskExtraLayouts = ["en"];
      mountOsk();
      await focus(addInput());
      vi.useFakeTimers();
      try {
        const button = oskRoot().querySelector(".hg-button-layout");
        button.dispatchEvent(new Event("pointerdown", { bubbles: true, cancelable: true }));
        vi.advanceTimersByTime(499);
        expect(picker()).toBeNull();
        expect(vmValue("activeLetterLayout")).toBe("sv");

        vi.advanceTimersByTime(1);
        await nextTick();
        expect(picker()).not.toBeNull();
        expect(vmValue("activeLetterLayout")).toBe("sv");
        window.dispatchEvent(new Event("pointerup"));
        await nextTick();
        // The pointerup that ends a long press must not also cycle.
        expect(picker()).not.toBeNull();
        expect(vmValue("activeLetterLayout")).toBe("sv");
      } finally {
        vi.useRealTimers();
      }
    });

    it("keeps the layout key and the space bar after a short tap", async () => {
      config.oskLayout = "sv";
      mountOsk();
      await focus(addInput());

      await tapLayoutKey();
      await chooseOption(0);

      expect(picker()).toBeNull();
      expect(layoutKeyLabel()).toBe("SV");
    });

    it("always renders the space-bar label; the label opens the picker, the key types a space", async () => {
      config.oskLayout = "sv";
      mountOsk();
      const input = addInput();
      await focus(input);

      expect(spaceLabel()).toBe("Svenska");
      const label = spaceLabelButton();
      expect(label).not.toBeNull();
      label.dispatchEvent(new Event("pointerdown", { bubbles: true, cancelable: true }));
      await nextTick();
      expect(picker()).not.toBeNull();

      oskRoot().querySelector(".osk-picker__abc").dispatchEvent(new MouseEvent("click"));
      await nextTick();
      expect(picker()).toBeNull();

      const spaceKey = oskRoot().querySelector(".hg-button-space");
      spaceKey.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await nextTick();
      expect(input.value).toBe(" ");
    });

    it("lists Default + the seven layouts in order and marks the active choice", async () => {
      config.oskLayout = "sv";
      mountOsk();
      await focus(addInput());

      await openPicker();

      expect(pickerLabels()).toEqual([
        "Default (Svenska)",
        "English EN",
        "Svenska SV",
        "Suomi FI",
        "Norsk NO",
        "Dansk DA",
        "Deutsch DE",
        "Français FR",
      ]);
      const options = pickerOptions();
      expect(options[0].getAttribute("aria-pressed")).toBe("true");
      expect(options[2].getAttribute("aria-pressed")).toBe("false");
    });

    it("choosing writes the device key, marks it and returns to the letter layer", async () => {
      config.oskLayout = "sv";
      mountOsk();
      const input = addInput();
      await focus(input);
      expect(document.activeElement).toBe(input);

      await openPicker();
      await chooseOption(2);

      expect(window.localStorage.getItem("calvin-osk-device-layout")).toBe("sv");
      expect(vmValue("pickerOpen")).toBe(false);
      expect(vmValue("layout")).toBe("default");
      expect(document.activeElement).toBe(input);

      await openPicker();
      expect(pickerOptions()[2].getAttribute("aria-pressed")).toBe("true");
      expect(pickerOptions()[0].getAttribute("aria-pressed")).toBe("false");
    });

    it("Default removes the device choice so Settings applies again", async () => {
      window.localStorage.setItem("calvin-osk-device-layout", "de");
      config.oskLayout = "sv";
      mountOsk();
      await focus(addInput());

      await openPicker();
      expect(pickerOptions()[6].getAttribute("aria-pressed")).toBe("true");

      await chooseOption(0);

      expect(window.localStorage.getItem("calvin-osk-device-layout")).toBeNull();
      expect(vmValue("activeLetterLayout")).toBe("sv");
      expect(vmValue("pickerOpen")).toBe(false);
    });

    it("abc closes the picker without changing the layout", async () => {
      window.localStorage.setItem("calvin-osk-device-layout", "de");
      config.oskLayout = "sv";
      mountOsk();
      await focus(addInput());
      await openPicker();

      oskRoot().querySelector(".osk-picker__abc").dispatchEvent(new MouseEvent("click"));
      await nextTick();

      expect(vmValue("pickerOpen")).toBe(false);
      expect(vmValue("activeLetterLayout")).toBe("de");
      expect(window.localStorage.getItem("calvin-osk-device-layout")).toBe("de");
    });

    it("changes only the device, never server config (works signed out)", async () => {
      config.oskLayout = "sv";
      const updateConfig = vi.spyOn(config, "updateConfig");
      mountOsk();
      await focus(addInput({ type: "password" }));

      await openPicker();
      await chooseOption(1);

      expect(updateConfig).not.toHaveBeenCalled();
      expect(config.oskLayout).toBe("sv");
      expect(window.localStorage.getItem("calvin-osk-device-layout")).toBe("en");
    });

    it("drops the option codes and shortens Default on a short panel", async () => {
      config.oskLayout = "de";
      setWidth(800);
      setHeight(480);
      mountOsk();
      await focus(addInput());
      // Height is measured by ResizeObserver, unavailable in jsdom; set the
      // compact state the same way the renderer would.
      wrapper.vm.setMeasuredHeight(216);
      await nextTick();
      await openPicker();

      expect(oskRoot().classList.contains("osk--compact")).toBe(true);
      expect(pickerLabels()[0]).toBe("Default (DE)");
    });
  });
});
