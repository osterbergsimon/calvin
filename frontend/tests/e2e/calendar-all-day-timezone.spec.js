/**
 * calvin-w3v5: an all-day event draws on its own date in every timezone.
 *
 * The API sends an all-day day as UTC midnights (00:00Z to 23:59:59.999999Z).
 * Read as a local instant, that start is the previous evening west of UTC, so
 * in Honolulu the month drew every all-day event a day early, and east of UTC a
 * one-day event's detail read as a two-day range. The wall panel's month at
 * 800x480 in a UTC-negative and a UTC-positive zone.
 */
import { expect } from "@playwright/test";
import { test } from "./phone/fixtures/phone-audit.js";
import { installApiMock, sampleConfig } from "./phone/fixtures/api-mock.js";
import { KIOSK, KIOSK_ID } from "./phone/fixtures/navigation.js";

const NOW = new Date("2026-10-15T22:00:00Z");

const allDay = (id, title, first, last) => ({
  id,
  title,
  start: `${first}T00:00:00Z`,
  end: `${last}T23:59:59.999999Z`,
  all_day: true,
  color: "#26844e",
});
const EVENTS = [
  allDay("bday", "Grandma's birthday", "2026-10-01", "2026-10-01"),
  allDay("inset", "Teacher training day", "2026-10-09", "2026-10-09"),
  allDay("break", "Autumn break", "2026-10-23", "2026-10-26"),
];

async function openMonth(page) {
  const screens = structuredClone(sampleConfig.dashboardScreens);
  screens.screens[0].layout.regions[0].view = { mode: "month", rolling: false };
  await page.clock.setFixedTime(NOW);
  await installApiMock(page, { config: { dashboardScreens: screens } });
  await page.route("**/api/calendar/events**", route =>
    route.fulfill({ json: { events: EVENTS } })
  );
  await page.goto(`/?kiosk=${KIOSK_ID}`);
  await expect(page.locator(".calendar-weeks .ribbon").first()).toBeVisible();
}

// The day numbers of this month's cells a ribbon's box lies over.
async function daysUnder(page, title) {
  return page.evaluate(name => {
    const covered = [];
    for (const ribbon of document.querySelectorAll(".calendar-weeks .ribbon")) {
      if (ribbon.querySelector(".ribbon-title")?.textContent !== name) continue;
      const r = ribbon.getBoundingClientRect();
      const row = ribbon.closest(".mv-strip").nextElementSibling;
      for (const cell of row.querySelectorAll(".calendar-day:not(.other-month)")) {
        const c = cell.getBoundingClientRect();
        const mid = c.left + c.width / 2;
        if (mid > r.left && mid < r.right) {
          covered.push(Number(cell.querySelector(".day-number").textContent));
        }
      }
    }
    return covered;
  }, title);
}

for (const zone of ["Pacific/Honolulu", "Pacific/Auckland"]) {
  test.describe(`800x480 wall in ${zone}`, () => {
    test.use({ timezoneId: zone, viewport: KIOSK, hasTouch: true });

    test("each all-day event sits on its own dates", async ({ page }) => {
      await openMonth(page);
      expect(await daysUnder(page, "Grandma's birthday")).toEqual([1]);
      expect(await daysUnder(page, "Teacher training day")).toEqual([9]);
      expect(await daysUnder(page, "Autumn break")).toEqual([23, 24, 25, 26]);
    });

    test("a one-day event's detail names its own day, as one day", async ({ page }) => {
      await openMonth(page);
      await page.locator(".ribbon", { hasText: "Teacher training day" }).tap();
      const panel = page.locator(".event-detail-panel");
      await expect(panel).toBeVisible();
      await expect(panel.locator(".event-detail__range")).toHaveCount(0);
      await expect(panel.locator(".event-detail__time")).toHaveText("All day");
      await expect(panel.locator(".event-detail__subwhen")).toHaveText("Fri, Oct 9, 2026");
    });
  });
}
