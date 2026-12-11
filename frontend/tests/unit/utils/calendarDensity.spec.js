import { describe, it, expect } from "vitest";
import {
  autoVisibleEventCount,
  DEFAULT_EVENT_ROW_HEIGHT,
  ribbonLaneCap,
} from "@/utils/calendarDensity";

describe("autoVisibleEventCount", () => {
  it("fits as many rows as the measured day cell allows", () => {
    expect(autoVisibleEventCount(100, 20)).toBe(5);
    expect(autoVisibleEventCount(96, 20)).toBe(4);
  });

  it("always shows at least one event row", () => {
    expect(autoVisibleEventCount(12, 20)).toBe(1);
    expect(autoVisibleEventCount(0, 20)).toBe(1);
    expect(autoVisibleEventCount(null, 20)).toBe(1);
  });

  it("falls back to the default chip height when a row cannot be measured", () => {
    expect(autoVisibleEventCount(80, 0)).toBe(Math.floor(80 / DEFAULT_EVENT_ROW_HEIGHT));
    expect(autoVisibleEventCount(80, null)).toBe(Math.floor(80 / DEFAULT_EVENT_ROW_HEIGHT));
  });
});

describe("ribbonLaneCap (calvin-efyr)", () => {
  // A band of n lanes is pad + n * lane + (n - 1) * gap: 3 + 17n.
  const geometry = { lane: 15, gap: 2, pad: 5, dayMin: 48 };

  it("is unlimited before the month is measured", () => {
    expect(ribbonLaneCap({ ...geometry, height: 0, laneCounts: [6, 1] })).toBe(Infinity);
  });

  it("keeps every lane when the bands fit beside one row per week", () => {
    // 5 weeks * 48 = 240; bands 1 + 2 lanes = 20 + 37 = 57; 297 <= 400.
    expect(ribbonLaneCap({ ...geometry, height: 400, laneCounts: [1, 2, 0, 0, 0] })).toBe(Infinity);
  });

  it("caps the lanes so every week keeps its header and one row", () => {
    // The 800x480 wall: about 387px for five weeks, 147px left for bands.
    // Six lanes (105) plus three one-lane weeks (60) is 165; five lanes 148;
    // four lanes 131 fits.
    expect(ribbonLaneCap({ ...geometry, height: 387, laneCounts: [1, 1, 0, 6, 1] })).toBe(4);
  });

  it("never caps below one lane", () => {
    expect(ribbonLaneCap({ ...geometry, height: 200, laneCounts: [3, 3, 3, 3, 3, 3] })).toBe(1);
  });
});
