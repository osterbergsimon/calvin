/**
 * The week view in a region of the 800x480 wall, on the real split dashboard
 * (calvin-96bx, calvin-p8jt): the strip is spaced for its own columns, not for
 * the screen. A half-width region ran "School" down the chip nearly letter by
 * letter, and the full-width one left the last letter of a long word behind.
 */
import { expect } from "@playwright/test";
import { test } from "./phone/fixtures/phone-audit.js";
import { installApiMock, sampleConfig } from "./phone/fixtures/api-mock.js";
import { KIOSK, KIOSK_ID } from "./phone/fixtures/navigation.js";

const day = offset => `2026-12-${21 + offset}`;
const timed = (offset, title) => ({
  id: `t-${offset}-${title}`,
  title,
  start: `${day(offset)}T10:00:00Z`,
  end: `${day(offset)}T11:00:00Z`,
  all_day: false,
  color: "#275f86",
});
// Not "Swimming": in a wide fallback font it is a letter too long for a narrow
// column, which has no more spacing to give (calvin-zv6c, until calvin-kg6k).
const COMMON = ["School", "Dentist", "Football", "Skola", "Simning", "Fotboll"];
const LONG = ["appointment", "Föräldraledig", "Sophämtning", "Grandparents"];
const TRIP = {
  id: "trip",
  title: "Ski trip to Sälen with cousins",
  start: `${day(1)}T00:00:00Z`,
  end: `${day(3)}T23:59:59.999999Z`,
  all_day: true,
  color: "#8a3a2b",
};

async function openWeek(page, { size, titles, view = {}, url = `/?kiosk=${KIOSK_ID}` }) {
  const screens = structuredClone(sampleConfig.dashboardScreens);
  const { layout } = screens.screens[0];
  layout.regions[0].view = { mode: "week", rolling: false, days: 7, ...view };
  if (size === 100) layout.regions = [layout.regions[0]];
  else layout.regions[1].size = 100 - size;
  layout.regions[0].size = size;
  await page.clock.setFixedTime(new Date("2026-12-23T09:00:00Z"));
  await installApiMock(page, { config: { dashboardScreens: screens, holidaysCountry: "SE" } });
  const events = [...titles.map((title, i) => timed(i % 7, title)), TRIP];
  await page.route("**/api/calendar/events**", route => route.fulfill({ json: { events } }));
  await page.goto(url);
  await expect(page.locator(".event-item").first()).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
}

/** The given words that a chip breaks over two lines. */
const brokenWords = (page, words) =>
  page.evaluate(list => {
    const broken = [];
    for (const chip of document.querySelectorAll(".event-item")) {
      const walker = document.createTreeWalker(chip, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        for (const word of list) {
          const at = node.data.indexOf(word);
          if (at < 0) continue;
          const range = document.createRange();
          range.setStart(node, at);
          range.setEnd(node, at + word.length);
          const lines = new Set([...range.getClientRects()].map(rect => Math.round(rect.top)));
          if (lines.size > 1) broken.push(word);
        }
      }
    }
    return broken;
  }, words);

const spacing = page =>
  page.evaluate(() => {
    const read = (selector, property) =>
      parseFloat(getComputedStyle(document.querySelector(selector))[property]);
    return {
      gap: read(".calendar-days", "columnGap"),
      cell: read(".calendar-days .calendar-day", "paddingLeft"),
      chip: read(".event-item.event-start.event-end", "paddingRight"),
    };
  });

test.describe("800x480 wall, the week in a region", () => {
  test.use({ timezoneId: "UTC", viewport: KIOSK, hasTouch: true });

  test("half width: common words stay whole", async ({ page }) => {
    await openWeek(page, { size: 50, titles: COMMON });
    expect(await spacing(page)).toEqual({ gap: 0, cell: 0, chip: 2 });
    expect(await brokenWords(page, COMMON)).toEqual([]);
  });

  test("half width: a holiday is a red number, not a cut name", async ({ page }) => {
    await openWeek(page, { size: 50, titles: COMMON });
    await expect(page.locator(".calendar-day.red-day")).toHaveCount(3);
    await expect(page.locator(".holiday-name:visible")).toHaveCount(0);
  });

  test("half of a portrait screen takes the same type", async ({ page }) => {
    await page.setViewportSize({ width: 800, height: 1280 });
    await openWeek(page, { size: 50, titles: COMMON, url: "/" });
    const chip = page.locator(".event-item").first();
    // --text-dense: the portrait rule's 1.5vw is 12px here.
    expect(await chip.evaluate(el => parseFloat(getComputedStyle(el).fontSize))).toBeCloseTo(9.6);
  });

  test("65%: common words stay whole", async ({ page }) => {
    await openWeek(page, { size: 65, titles: COMMON });
    expect(await spacing(page)).toEqual({ gap: 0, cell: 0, chip: 2 });
    expect(await brokenWords(page, COMMON)).toEqual([]);
  });

  test("full width: long words stay whole, and the spacing is halved together", async ({
    page,
  }) => {
    await openWeek(page, { size: 100, titles: LONG });
    expect(await spacing(page)).toEqual({ gap: 4, cell: 4, chip: 4 });
    expect(await brokenWords(page, LONG)).toEqual([]);
    // A continued day says the whole title, not its first 15 characters.
    await expect(page.locator(".event-item.event-middle .continuation-text")).toHaveText(
      TRIP.title
    );
  });

  test("half width, 14 days: two rows of seven, words still whole", async ({ page }) => {
    await openWeek(page, { size: 50, titles: COMMON, view: { days: 14 } });
    const tops = await page
      .locator(".calendar-days .calendar-day")
      .evaluateAll(cells => cells.map(cell => Math.round(cell.getBoundingClientRect().top)));
    expect(tops).toHaveLength(14);
    expect(new Set(tops).size).toBe(2);
    expect(await brokenWords(page, COMMON)).toEqual([]);
  });
});
