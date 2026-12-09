/**
 * calvin-jua6: on the 800x480 wall month a busy day (two or more timed events)
 * shows at least one event with a readable title and a "+N more" that is inside
 * its cell, on a holiday as well (its name sits under the number), and every
 * event row has the same height.
 */
import { expect } from "@playwright/test";
import { test } from "./phone/fixtures/phone-audit.js";
import { installApiMock, sampleConfig } from "./phone/fixtures/api-mock.js";
import { KIOSK, KIOSK_ID } from "./phone/fixtures/navigation.js";

test.use({ timezoneId: "Europe/Stockholm", viewport: KIOSK });

const NOW = new Date("2026-12-22T11:00:00Z");

const timed = (id, title, day, hour) => ({
  id,
  title,
  start: new Date(Date.UTC(2026, 11, day, hour - 1)).toISOString(),
  end: new Date(Date.UTC(2026, 11, day, hour)).toISOString(),
  all_day: false,
  color: "#275f86",
});

// 23 is an ordinary day, 25 is a holiday: both carry three timed events.
const EVENTS = [
  timed("a1", "Lunch with Maria", 23, 9),
  timed("a2", "Dentist", 23, 13),
  timed("a3", "Choir practice", 23, 18),
  timed("b1", "Christmas lunch", 25, 12),
  timed("b2", "Carols", 25, 15),
  timed("b3", "Dinner", 25, 18),
];

async function openMonth(page) {
  const screens = structuredClone(sampleConfig.dashboardScreens);
  screens.screens[0].layout.regions[0].view = { mode: "month", rolling: false };
  await page.clock.setFixedTime(NOW);
  await installApiMock(page, { config: { holidaysCountry: "SE", dashboardScreens: screens } });
  await page.route("**/api/calendar/events**", route =>
    route.fulfill({ json: { events: EVENTS } })
  );
  await page.goto(`/?kiosk=${KIOSK_ID}`);
  await expect(page.locator(".calendar-day.red-day").first()).toBeVisible();
}

const cellOf = (page, day) =>
  page
    .locator(".calendar-weeks .calendar-day:not(.other-month)")
    .filter({ has: page.locator(".day-number", { hasText: new RegExp(`^${day}$`) }) });

for (const [label, day] of [
  ["an ordinary day", 23],
  ["a holiday", 25],
]) {
  test(`${label} shows a readable event title and its "+N more" inside the cell`, async ({
    page,
  }) => {
    await openMonth(page);
    const cell = cellOf(page, day);
    await expect(cell).toHaveCount(1);
    const box = await cell.boundingBox();
    const rows = cell.locator(".timed-event");
    expect(await rows.count()).toBeGreaterThanOrEqual(1);

    const title = await rows.first().locator(".timed-title").boundingBox();
    expect(title.width, "the first event's title is readable").toBeGreaterThanOrEqual(30);

    const more = cell.locator(".month-more-count");
    await expect(more).toBeVisible();
    const m = await more.boundingBox();
    expect(m.y, "+N more starts inside its cell").toBeGreaterThanOrEqual(box.y - 0.5);
    expect(m.x + m.width, "+N more stays inside its cell's width").toBeLessThanOrEqual(
      box.x + box.width + 0.5
    );
    // It shares the number's line, above the list, so no row can push it out.
    const first = await rows.first().boundingBox();
    expect(m.y + m.height, "+N more sits above the list").toBeLessThanOrEqual(first.y + 0.5);
    const number = await cell.locator(".day-number").boundingBox();
    expect(m.x, "+N more is beside the number").toBeGreaterThanOrEqual(number.x + number.width);
    await expect(more).toHaveText(/^\s*\+\d+ more$/);

    // A holiday's name stays under the number, clear of the count and the rows.
    if (day === 25) {
      const name = await cell.locator(".holiday-name").boundingBox();
      expect(name.y, "the name is under the number").toBeGreaterThanOrEqual(number.y + 2);
      expect(name.y + name.height).toBeLessThanOrEqual(first.y + 0.5);
      expect(name.width).toBeGreaterThan(20);
    }
    // Every row that is shown fits the cell too.
    for (const row of await rows.all()) {
      const r = await row.boundingBox();
      expect(r.y + r.height).toBeLessThanOrEqual(box.y + box.height + 0.5);
    }
    // Shown plus hidden is everything the day has.
    const hidden = Number((await more.innerText()).match(/\d+/)[0]);
    expect((await rows.count()) + hidden).toBe(3);
  });
}

test("event rows keep one height across the month", async ({ page }) => {
  await openMonth(page);
  const heights = await page
    .locator(".calendar-weeks .timed-event")
    .evaluateAll(els => [...new Set(els.map(el => Math.round(el.getBoundingClientRect().height)))]);
  expect(heights).toHaveLength(1);
});
