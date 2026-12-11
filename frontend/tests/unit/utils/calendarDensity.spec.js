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

  it("shows one event row, squeezed, in a list shorter than a row", () => {
    expect(autoVisibleEventCount(12, 20)).toBe(1);
    expect(autoVisibleEventCount(16, 26, 14)).toBe(1);
  });

  it("shows one row before the list is measured", () => {
    expect(autoVisibleEventCount(0, 20)).toBe(1);
    expect(autoVisibleEventCount(null, 20)).toBe(1);
    expect(autoVisibleEventCount(0, 20, 14)).toBe(1);
  });

  it("shows no row in a list shorter than one readable line", () => {
    expect(autoVisibleEventCount(6, 26, 14)).toBe(0);
    expect(autoVisibleEventCount(13.9, 26, 14)).toBe(0);
    expect(autoVisibleEventCount(14, 26, 14)).toBe(1);
  });

  it("falls back to the default chip height when a row cannot be measured", () => {
    expect(autoVisibleEventCount(80, 0)).toBe(Math.floor(80 / DEFAULT_EVENT_ROW_HEIGHT));
    expect(autoVisibleEventCount(80, null)).toBe(Math.floor(80 / DEFAULT_EVENT_ROW_HEIGHT));
  });
});

describe("ribbonLaneCap (calvin-efyr)", () => {
  // A band of n lanes is pad + n * lane + (n - 1) * gap: 3 + 17n. A day row
  // is its chrome, one row and the week's 1px rule: 48 with a whole row, 37
  // with one readable line.
  const geometry = { lane: 15, gap: 2, pad: 5, chrome: 22, row: 26, minRow: 15 };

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

  it("folds every band when even one lane per week leaves no whole row", () => {
    // The weekly all-day case: five weeks of one lane. 5 * 48 = 240 fits
    // without bands; with them 5 * 20 more does not.
    expect(ribbonLaneCap({ ...geometry, height: 300, laneCounts: [1, 1, 1, 1, 1] })).toBe(0);
  });

  it("keeps a readable line, not a whole row, when the month has no room for rows", () => {
    // A six-week month on the wall: 6 * 48 = 288 > 270, so the target is one
    // line (6 * 37 = 222). One lane in two weeks (40) fits; in every week not.
    expect(ribbonLaneCap({ ...geometry, height: 270, laneCounts: [1, 0, 1, 0, 0, 0] })).toBe(
      Infinity
    );
    expect(ribbonLaneCap({ ...geometry, height: 270, laneCounts: [6, 6, 6, 6, 6, 6] })).toBe(0);
  });

  it("keeps only the headers when the month has no timed event", () => {
    // Five weeks of chrome (110) and four one-lane bands (80) fit in 300.
    const allDayOnly = { ...geometry, row: 0, minRow: 0, height: 300 };
    expect(ribbonLaneCap({ ...allDayOnly, laneCounts: [1, 1, 0, 1, 1] })).toBe(Infinity);
  });

  it("keeps whole rows while a row's line is not yet measured", () => {
    const unmeasured = { ...geometry, minRow: 0, height: 270 };
    expect(ribbonLaneCap({ ...unmeasured, laneCounts: [1, 0, 1, 0, 0, 0] })).toBe(0);
  });
});
