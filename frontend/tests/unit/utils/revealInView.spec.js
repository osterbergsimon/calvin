import { describe, it, expect, afterEach, vi } from "vitest";
import { revealInView } from "@/utils/revealInView";

// A scroll container 140..448 on screen (800x480 settings pane), and parts at
// given positions that move with its scrollTop.
// `zoom` is the pane's: rects are in screen pixels, scrollTop in the pane's own.
function stage(spots, { top = 140, bottom = 448, zoom = 1 } = {}) {
  const box = document.createElement("div");
  box.style.overflowY = "auto";
  Object.defineProperty(box, "scrollHeight", { value: 2000 });
  Object.defineProperty(box, "clientHeight", { value: bottom - top });
  box.getBoundingClientRect = () => ({ top, bottom, height: bottom - top, width: 500 });
  document.body.appendChild(box);
  let scroll = 500;
  Object.defineProperty(box, "scrollTop", {
    get: () => scroll,
    set: v => {
      scroll = v;
    },
  });
  const parts = spots.map(([y, height]) => {
    const el = document.createElement("div");
    el.getBoundingClientRect = () => {
      const at = y - (scroll - 500) * zoom;
      return { top: at, bottom: at + height, height, width: 400 };
    };
    box.appendChild(el);
    return el;
  });
  return { box, parts, rect: i => parts[i].getBoundingClientRect() };
}

describe("revealInView", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    document.documentElement.style.removeProperty("--osk-height");
  });

  it("leaves a part that is already in view", () => {
    const { box, parts } = stage([[200, 50]]);
    revealInView(parts);
    expect(box.scrollTop).toBe(500);
  });

  it("brings a part above the pane back below its top edge", () => {
    const { parts, rect } = stage([
      [-100, 48],
      [-48, 20],
    ]);
    revealInView(parts);
    expect(rect(0).top).toBeGreaterThanOrEqual(140);
    expect(rect(1).bottom).toBeLessThanOrEqual(448);
  });

  it("brings a part below the pane above its bottom edge", () => {
    const { parts, rect } = stage([[448, 40]]);
    revealInView(parts);
    expect(rect(0).bottom).toBeLessThanOrEqual(448);
    expect(rect(0).top).toBeGreaterThanOrEqual(140);
  });

  it("stays above the on-screen keyboard", () => {
    vi.spyOn(window, "innerHeight", "get").mockReturnValue(480);
    document.documentElement.style.setProperty("--osk-height", "216px");
    const { parts, rect } = stage([
      [300, 48],
      [352, 40],
    ]);
    revealInView(parts);
    expect(rect(1).bottom).toBeLessThanOrEqual(264);
    expect(rect(0).top).toBeGreaterThanOrEqual(140);
    vi.restoreAllMocks();
  });

  // 800x480 with the keyboard up leaves 124px: the label goes, the field starts at the top.
  it("gives up the label, then puts the field at the top, when room is short", () => {
    vi.spyOn(window, "innerHeight", "get").mockReturnValue(480);
    document.documentElement.style.setProperty("--osk-height", "216px");
    const { parts, rect } = stage([
      [300, 20],
      [324, 48],
      [376, 72],
    ]);
    revealInView(parts);
    expect(rect(1).top).toBe(140);
    expect(rect(2).bottom).toBeLessThanOrEqual(264);
    vi.restoreAllMocks();
  });

  it("moves as little as it can, or to the middle when asked", () => {
    const least = stage([[460, 40]]);
    revealInView(least.parts);
    expect(least.rect(0).bottom).toBe(440);

    const middle = stage([[460, 40]]);
    revealInView(middle.parts, { centre: true });
    expect((middle.rect(0).top + middle.rect(0).bottom) / 2).toBe((140 + 448) / 2);
  });

  // Settings UI size zooms the pane: extra-large 1.3, extra-small 0.7.
  it.each([
    ["extra-large", 1.3],
    ["extra-small", 0.7],
  ])("lands where it aims in a pane zoomed %s", (_, zoom) => {
    const { parts, rect } = stage([[800, 40]], { zoom });
    revealInView(parts);
    expect(rect(0).bottom).toBeCloseTo(440);
  });
});
