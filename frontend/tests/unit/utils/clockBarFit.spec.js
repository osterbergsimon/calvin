import { describe, expect, it } from "vitest";
import {
  CLOCK_BAR_MIN_VALUE_CHARS,
  clockBarValueFloorWidth,
  isClockBarValueUnreadable,
  planClockBarDrops,
} from "@/utils/clockBarFit";

// Widths in px of a 16 character value, 132 px whole: its first four
// characters take 33, the ellipsis after them 8.
const long = { naturalWidth: 132, firstCharsWidth: 33, ellipsisWidth: 8 };

describe("clock bar fit floor", () => {
  it("keeps a short value that shows whole", () => {
    // The Yr tile's "2°": two characters, both drawn.
    const yr = { naturalWidth: 17, firstCharsWidth: 17, ellipsisWidth: 9 };
    expect(isClockBarValueUnreadable({ ...yr, visibleWidth: 17 })).toBe(false);
  });

  it("drops a short value that cannot show whole", () => {
    const yr = { naturalWidth: 17, firstCharsWidth: 17, ellipsisWidth: 9 };
    expect(isClockBarValueUnreadable({ ...yr, visibleWidth: 14 })).toBe(true);
  });

  it("keeps a cut value with room for four characters and the ellipsis", () => {
    expect(isClockBarValueUnreadable({ ...long, visibleWidth: 41 })).toBe(false);
  });

  it("does not count the ellipsis as one of the four characters", () => {
    expect(isClockBarValueUnreadable({ ...long, visibleWidth: 34 })).toBe(true);
  });

  it("has no floor for an empty value", () => {
    const empty = { naturalWidth: 0, firstCharsWidth: 0, ellipsisWidth: 0 };
    expect(isClockBarValueUnreadable({ ...empty, visibleWidth: 0 })).toBe(false);
    expect(clockBarValueFloorWidth(empty)).toBe(0);
  });

  it("never asks for more than the whole value", () => {
    expect(CLOCK_BAR_MIN_VALUE_CHARS).toBe(4);
    expect(clockBarValueFloorWidth(long)).toBe(41);
    expect(
      clockBarValueFloorWidth({ naturalWidth: 44, firstCharsWidth: 38, ellipsisWidth: 9 })
    ).toBe(44);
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
