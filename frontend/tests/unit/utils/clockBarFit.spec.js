import { describe, expect, it } from "vitest";
import {
  CLOCK_BAR_MIN_VALUE_CHARS,
  clockBarValueFloorWidth,
  isClockBarValueUnreadable,
  planClockBarDrops,
} from "@/utils/clockBarFit";

describe("clock bar fit floor", () => {
  it("keeps a short value that shows whole", () => {
    // The Yr tile's "2°": two characters, both drawn.
    expect(isClockBarValueUnreadable({ naturalWidth: 17, visibleWidth: 17, charCount: 2 })).toBe(
      false
    );
  });

  it("drops a short value that cannot show whole", () => {
    // "2°" squeezed to a fragment or an ellipsis: it cannot reach the floor.
    expect(isClockBarValueUnreadable({ naturalWidth: 17, visibleWidth: 5, charCount: 2 })).toBe(
      true
    );
  });

  it("keeps a long value that still shows four characters", () => {
    // 16 characters in 132 px: the floor is 132 * 4 / 16 = 33 px.
    expect(isClockBarValueUnreadable({ naturalWidth: 132, visibleWidth: 34, charCount: 16 })).toBe(
      false
    );
  });

  it("drops a long value below four characters", () => {
    expect(isClockBarValueUnreadable({ naturalWidth: 132, visibleWidth: 28, charCount: 16 })).toBe(
      true
    );
  });

  it("has no floor for an empty value", () => {
    expect(isClockBarValueUnreadable({ naturalWidth: 0, visibleWidth: 0, charCount: 0 })).toBe(
      false
    );
    expect(clockBarValueFloorWidth(0, 0)).toBe(0);
  });

  it("uses four characters as the floor", () => {
    expect(CLOCK_BAR_MIN_VALUE_CHARS).toBe(4);
    expect(clockBarValueFloorWidth(100, 10)).toBe(40);
    expect(clockBarValueFloorWidth(100, 2)).toBe(100);
  });
});

// `widths` per cell against one shared room; a drawn set fits when it adds up.
const room = (widths, space) => dropped =>
  widths.reduce((sum, width, i) => sum + (dropped.has(i) ? 0 : width), 0) <= space;
const drops = (shortCells, fits) => [...planClockBarDrops(shortCells, fits)].sort((a, b) => a - b);

describe("clock bar drop order", () => {
  it("drops nothing that fits", () => {
    expect(drops([false, false], room([1, 1], 2))).toEqual([]);
  });

  it("drops the last cell in bar order first", () => {
    expect(drops([false, false, false], room([4, 4, 4], 8))).toEqual([2]);
  });

  it("keeps short values until every long one has gone", () => {
    expect(drops([false, true, false, false], room([5, 2, 5, 5], 7))).toEqual([2, 3]);
  });

  it("drops short values too, from the end, when they cannot all fit", () => {
    expect(drops([true, true, true], room([3, 3, 3], 7))).toEqual([2]);
  });

  it("gives back a cell that fits after a later one forced more out", () => {
    // Only cell 0 is too wide: the cells after it must not stay gone with it.
    expect(drops([false, false, false], dropped => dropped.has(0))).toEqual([0]);
  });

  it("drops everything when nothing fits", () => {
    expect(drops([false, true], dropped => dropped.size === 2)).toEqual([0, 1]);
  });
});
