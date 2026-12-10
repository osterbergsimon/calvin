import { describe, it, expect } from "vitest";
import { formatKeyDate, formatLastUsed } from "@/utils/apiKeyFormat";

const NOW = new Date("2026-10-30T12:00:00Z");

// Dates read off the screen are built as local time, so the day is the same in every zone.
describe("formatKeyDate", () => {
  it("omits the year in the current year and adds it otherwise", () => {
    expect(formatKeyDate(new Date(2026, 9, 28, 9).toISOString(), NOW)).toBe("28 Oct");
    expect(formatKeyDate(new Date(2025, 2, 4, 9).toISOString(), NOW)).toBe("4 Mar 2025");
  });

  it("returns an empty string for an invalid date instead of NaN", () => {
    expect(formatKeyDate("not-a-date", NOW)).toBe("");
    expect(formatKeyDate(undefined, NOW)).toBe("");
    expect(formatKeyDate(null, NOW)).toBe("");
    expect(formatKeyDate(NaN, NOW)).toBe("");
  });
});

describe("formatLastUsed", () => {
  it("falls back to the date once a week has passed", () => {
    expect(formatLastUsed(new Date(2026, 8, 2, 12).toISOString(), NOW)).toBe("2 Sep");
  });

  it("returns an empty string for an invalid date instead of NaN", () => {
    expect(formatLastUsed("not-a-date", NOW)).toBe("");
  });
});
