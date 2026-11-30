import { describe, expect, it } from "vitest";
import {
  CLOCK_BAR_MIN_VALUE_CHARS,
  clockBarValueFloorWidth,
  isClockBarValueUnreadable,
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
