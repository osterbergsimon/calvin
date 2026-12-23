import { describe, it, expect, afterEach, vi } from "vitest";
import { usePopoverPlacement, watchOskHeight } from "@/composables/usePopoverPlacement";

// A fake trigger positioned in the viewport. getBoundingClientRect drives placement.
function trigger({ top, bottom, left = 100, right = 220 }) {
  return { getBoundingClientRect: () => ({ top, bottom, left, right, width: right - left }) };
}

const origW = window.innerWidth;
const origH = window.innerHeight;
function setViewport(w, h) {
  Object.defineProperty(window, "innerWidth", { value: w, configurable: true });
  Object.defineProperty(window, "innerHeight", { value: h, configurable: true });
}
afterEach(() => setViewport(origW, origH));

describe("usePopoverPlacement", () => {
  it("topInset keeps an upward panel below a bar along the top (calvin-qecq)", () => {
    setViewport(1280, 800);
    const t = trigger({ top: 614, bottom: 660 });
    const plain = usePopoverPlacement({ margin: 12 });
    plain.place(t);
    expect(plain.openUp.value).toBe(true);
    expect(plain.popoverStyle.value.maxHeight).toBe("602px");
    const clear = usePopoverPlacement({ margin: 12, topInset: () => 48 });
    clear.place(t);
    expect(clear.openUp.value).toBe(true);
    // 48px less room: the panel now ends below the bar, not at the screen edge.
    expect(clear.popoverStyle.value.maxHeight).toBe("554px");
  });

  // calvin-gbca: where the panel's box is on the screen, at its full max height.
  const boxOf = style => {
    const height = Number.parseFloat(style.maxHeight);
    const top =
      "top" in style
        ? Number.parseFloat(style.top)
        : window.innerHeight - Number.parseFloat(style.bottom) - height;
    return { top, bottom: top + height, height };
  };

  describe.each([320, 360, 375, 390, 414, 480])("on a %ipx high screen", height => {
    it.each([0, 48])("never passes the screen's edge, %ipx bar along the top", bar => {
      setViewport(800, height);
      // From scrolled out above the screen to scrolled out below it.
      for (let top = -200; top <= height + 200; top += 1) {
        const { popoverStyle, place } = usePopoverPlacement({ margin: 12, topInset: bar });
        place(trigger({ top, bottom: top + 44 }));
        const box = boxOf(popoverStyle.value);
        const at = `trigger at ${top}: panel ${JSON.stringify(box)}`;
        expect(box.top, at).toBeGreaterThanOrEqual(0);
        expect(box.bottom, at).toBeLessThanOrEqual(height);
        expect(box.height, at).toBeGreaterThanOrEqual(160);
      }
    });
  });

  it("covers its trigger when neither side has 160px, and stays on a 256px screen", () => {
    setViewport(320, 256);
    const { popoverStyle, openUp, place } = usePopoverPlacement({ margin: 12, topInset: 48 });
    place(trigger({ top: 119, bottom: 163 }));
    expect(openUp.value).toBe(true);
    expect(boxOf(popoverStyle.value)).toEqual({ top: 90, bottom: 250, height: 160 });
  });

  it("opens up over the bar when only the space behind the bar makes 160px", () => {
    setViewport(800, 375);
    const { popoverStyle, openUp, place } = usePopoverPlacement({ margin: 12, topInset: 48 });
    place(trigger({ top: 190, bottom: 234 }));
    expect(openUp.value).toBe(true);
    expect(boxOf(popoverStyle.value)).toEqual({ top: 24, bottom: 184, height: 160 });
  });

  it("a panel that fits beside its trigger stays there, whatever the room", () => {
    setViewport(800, 320);
    const { popoverStyle, openUp, place } = usePopoverPlacement({ margin: 12 });
    // 148px from the gap to the screen's edge: a 100px menu fits below its trigger.
    place(trigger({ top: 122, bottom: 166 }), {
      offsetWidth: 146,
      offsetHeight: 100,
      clientHeight: 98,
      scrollHeight: 98,
    });
    expect(openUp.value).toBe(false);
    expect(popoverStyle.value.top).toBe("172px");
    expect(popoverStyle.value.maxHeight).toBe("148px");
  });

  it("clamps to the left margin when a wide panel would overflow the left edge", () => {
    setViewport(1280, 800);
    const { popoverStyle, place } = usePopoverPlacement({ margin: 12 });
    place(trigger({ top: 100, bottom: 144, left: 45, right: 89 }), { offsetWidth: 146 });
    expect(popoverStyle.value.left).toBe("12px");
    expect("right" in popoverStyle.value).toBe(false);
    place(trigger({ top: 100, bottom: 144, left: 500, right: 544 }), { offsetWidth: 146 });
    expect(popoverStyle.value.right).toBe("736px");
    expect("left" in popoverStyle.value).toBe(false);
  });

  it("tracks the trigger's current viewport rect when the page scrolls", () => {
    setViewport(1000, 800);
    let top = 100;
    const el = {
      getBoundingClientRect: () => ({ top, bottom: top + 30, left: 100, right: 220, width: 120 }),
    };
    const { popoverStyle, reposition, place } = usePopoverPlacement();
    place(el);
    expect(popoverStyle.value.top).toBe("136px");
    top = 300; // the page scrolled the trigger; reposition follows it
    reposition();
    expect(popoverStyle.value.top).toBe("336px");
  });

  it("emits fixed-viewport coords so the popover can escape ancestor clipping", () => {
    setViewport(1000, 800);
    const { popoverStyle, openUp, place } = usePopoverPlacement();
    // trigger with lots of room below
    place(trigger({ top: 100, bottom: 130 }));
    expect(openUp.value).toBe(false);
    const s = popoverStyle.value;
    expect(s.position).toBe("fixed");
    expect(s.top).toBe("136px"); // bottom(130) + gap(6)
    expect(s.right).toBe("780px"); // innerWidth(1000) - right(220)
    expect("bottom" in s).toBe(false);
    expect(s.maxHeight).toBeTruthy();
  });

  it("flips upward (anchors via bottom) when there's little room below", () => {
    setViewport(1000, 800);
    const { popoverStyle, openUp, place } = usePopoverPlacement();
    // trigger near the bottom: little room below, lots above
    place(trigger({ top: 700, bottom: 730 }));
    expect(openUp.value).toBe(true);
    const s = popoverStyle.value;
    expect(s.position).toBe("fixed");
    expect(s.bottom).toBe("106px"); // innerHeight(800) - top(700) + gap(6)
    expect("top" in s).toBe(false);
  });

  it("matchTriggerWidth pins the popover to the trigger width", () => {
    setViewport(1000, 800);
    const { popoverStyle, place } = usePopoverPlacement({ matchTriggerWidth: true });
    place(trigger({ top: 100, bottom: 130, left: 100, right: 220 }));
    expect(popoverStyle.value.minWidth).toBe("120px");
  });

  it("reserves a bottom inset (the on-screen keyboard) before deciding to flip", () => {
    setViewport(1000, 800);
    const { popoverStyle, openUp, place } = usePopoverPlacement({ bottomInset: 400 });
    // 300px below the trigger is fine in the full viewport, but not above a
    // 400px keyboard.
    place(trigger({ top: 300, bottom: 330 }));
    expect(openUp.value).toBe(true);
    expect(popoverStyle.value.bottom).toBe("506px"); // innerHeight(800) - top(300) + gap(6)
    expect("top" in popoverStyle.value).toBe(false);
  });

  it("reposition() re-runs placement against the last trigger", () => {
    setViewport(1000, 800);
    const { popoverStyle, place, reposition } = usePopoverPlacement();
    place(trigger({ top: 100, bottom: 130 }));
    expect(popoverStyle.value.top).toBe("136px");
    setViewport(1000, 800);
    reposition();
    expect(popoverStyle.value.top).toBe("136px");
  });

  it("keepUp: an upward list stays up on reposition while it still fits", () => {
    setViewport(800, 480);
    let reserved = 216;
    const { openUp, place, reposition } = usePopoverPlacement({
      keepUp: true,
      bottomInset: () => reserved,
    });
    place(trigger({ top: 190, bottom: 234 }));
    expect(openUp.value).toBe(true);
    reserved = 0; // the keyboard hid
    reposition();
    expect(openUp.value).toBe(true);
    // A fresh opening picks its side again.
    place(trigger({ top: 190, bottom: 234 }));
    expect(openUp.value).toBe(false);
  });

  it("keepUp: flips down once the room above is too small", () => {
    setViewport(800, 480);
    let top = 300;
    const el = {
      getBoundingClientRect: () => ({ top, bottom: top + 44, left: 100, right: 220, width: 120 }),
    };
    const { openUp, place, reposition } = usePopoverPlacement({ keepUp: true });
    place(el);
    expect(openUp.value).toBe(true);
    top = 100; // scrolled up
    reposition();
    expect(openUp.value).toBe(false);
  });
});

describe("watchOskHeight", () => {
  let stop;
  let added = [];
  const settle = () => new Promise(resolve => setTimeout(resolve));
  const add = className => {
    const el = document.createElement("div");
    el.className = className;
    el.getBoundingClientRect = () => ({ top: window.innerHeight - 64, height: 48 });
    document.body.appendChild(el);
    added.push(el);
    return el;
  };
  afterEach(() => {
    stop?.();
    added.splice(0).forEach(el => el.remove());
    document.documentElement.removeAttribute("style");
    document.documentElement.removeAttribute("class");
  });

  it("calls back when the keyboard's height or the Keyboard button changes", async () => {
    const callback = vi.fn();
    stop = watchOskHeight(callback);
    document.documentElement.style.setProperty("--osk-height", "216px");
    await settle();
    expect(callback).toHaveBeenCalledTimes(1);
    document.documentElement.style.setProperty("--osk-height", "0px");
    await settle();
    const button = add("osk-open");
    await settle();
    expect(callback).toHaveBeenCalledTimes(3);
    button.remove();
    await settle();
    expect(callback).toHaveBeenCalledTimes(4);
  });

  it("ignores other <body> children and root attribute changes", async () => {
    const callback = vi.fn();
    stop = watchOskHeight(callback);
    add("toast").remove();
    document.documentElement.classList.add("dark");
    document.documentElement.style.setProperty("--accent", "red");
    await settle();
    expect(callback).not.toHaveBeenCalled();
  });
});
