/**
 * calvin-efyr.1: yr_weather sends each forecast day as a bare `YYYY-MM-DD`.
 * `new Date()` reads that as UTC midnight, so west of UTC every day was
 * labelled a day early. Node re-reads `process.env.TZ` on assignment.
 */
import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from "vitest";
import { mount } from "@vue/test-utils";
import WeatherForecast from "@/components/plugins/renderers/WeatherForecast.vue";

const ZONES = ["Pacific/Honolulu", "UTC", "Pacific/Auckland"];

const labels = dates =>
  mount(WeatherForecast, {
    props: {
      schema: { forecast: { date_path: "$.date" } },
      data: { forecast: dates.map(date => ({ date })) },
    },
  })
    .findAll(".weather-forecast-renderer__date")
    .map(el => el.text());

describe.each(ZONES)("forecast day labels in %s", zone => {
  let savedTz;
  beforeAll(() => {
    savedTz = process.env.TZ;
    process.env.TZ = zone;
  });
  afterAll(() => {
    if (savedTz === undefined) delete process.env.TZ;
    else process.env.TZ = savedTz;
  });
  afterEach(() => vi.useRealTimers());

  const at = (...localTime) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(...localTime));
  };

  it("names the calendar date the plugin sent", () => {
    at(2026, 11, 10, 12);
    expect(labels(["2026-12-14", "2026-12-15"])).toEqual(["Mon, Dec 14", "Tue, Dec 15"]);
  });

  // Just after and just before local midnight, where a UTC reading slips a day.
  it.each([
    ["early", 0, 5],
    ["late", 23, 55],
  ])("says Today and Tomorrow %s in the day", (_, hour, minute) => {
    at(2026, 11, 10, hour, minute);
    expect(labels(["2026-12-10", "2026-12-11", "2026-12-12"])).toEqual([
      "Today",
      "Tomorrow",
      "Sat, Dec 12",
    ]);
  });
});
