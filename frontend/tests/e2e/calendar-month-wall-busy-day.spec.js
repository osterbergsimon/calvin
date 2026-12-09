/**
 * calvin-jua6: on the 800x480 wall month a busy day (two or more timed events)
 * shows at least one event with a readable title and a "+N more" that is inside
 * its cell, on a holiday as well (its name sits under the number), and every
 * event row has the same height.
 */
import { expect } from "@playwright/test";
import { test } from "./phone/fixtures/phone-audit.js";
import { installApiMock, sampleConfig } from "./phone/fixtures/api-mock.js";
import { KIOSK, KIOSK_ID, PHONE } from "./phone/fixtures/navigation.js";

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

// 23 is an ordinary day, 25 is a holiday: both carry more timed events than any
// of the sizes below fits (calvin-49ev: Auto now fits every row a cell has room for).
const EVENTS = [
  timed("a1", "Lunch with Maria", 23, 9),
  timed("a2", "Dentist", 23, 13),
  timed("a3", "Choir practice", 23, 18),
  timed("b1", "Christmas lunch", 25, 12),
  timed("b2", "Carols", 25, 15),
  timed("b3", "Dinner", 25, 18),
  ...Array.from({ length: 9 }, (_, i) => timed(`a${i + 4}`, `Extra ${i + 1}`, 23, 6 + i)),
  ...Array.from({ length: 9 }, (_, i) => timed(`b${i + 4}`, `Extra ${i + 1}`, 25, 6 + i)),
  // Single and double digit dates, with and without a holiday, for the phone rows.
  timed("c1", "One", 9, 9),
  timed("c2", "Two", 9, 13),
  timed("c3", "Three", 9, 18),
  ...Array.from({ length: 9 }, (_, i) => timed(`c${i + 4}`, `Extra ${i + 1}`, 9, 4 + i)),
  timed("d1", "One", 15, 9),
  timed("d2", "Two", 15, 13),
  timed("d3", "Three", 15, 18),
  timed("d4", "Four", 15, 19),
  timed("d5", "Five", 15, 20),
  timed("d6", "Six", 15, 21),
  timed("d7", "Seven", 15, 22),
  timed("d8", "Eight", 15, 23),
  timed("d9", "Nine", 15, 8),
  timed("d10", "Ten", 15, 7),
  timed("d11", "Eleven", 15, 6),
  timed("d12", "Twelve", 15, 5),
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
    expect((await rows.count()) + hidden).toBe(12);
  });
}

test("event rows keep one height across the month", async ({ page }) => {
  await openMonth(page);
  const heights = await page
    .locator(".calendar-weeks .timed-event")
    .evaluateAll(els => [...new Set(els.map(el => Math.round(el.getBoundingClientRect().height)))]);
  expect(heights).toHaveLength(1);
});

// Fix round 1 (design review).
test.describe("a 1280 wall month", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("a busy holiday keeps its name readable under the number (M1)", async ({ page }) => {
    await openMonth(page);
    const cell = cellOf(page, 25);
    const name = cell.locator(".holiday-name");
    const number = await cell.locator(".day-number").boundingBox();
    const box = await name.boundingBox();
    expect(box.x, "the name starts at the cell's left edge").toBeLessThanOrEqual(number.x + 1);
    expect(box.y, "the name is below the number's top").toBeGreaterThan(number.y + 4);
    const clipped = await name.evaluate(el => el.scrollWidth > el.clientWidth + 1);
    expect(clipped, "'Christmas Day' is not cut to 'Christ…'").toBe(false);
  });
});

test.describe("a phone month", () => {
  test.use({ viewport: PHONE });

  test("a row shows its dot alone, never a sliver of its title (m1)", async ({ page }) => {
    await openMonth(page);
    const rows = page.locator(".calendar-weeks .timed-event");
    expect(await rows.count()).toBeGreaterThan(0);
    for (const t of await rows.locator(".timed-title").all()) {
      const b = await t.boundingBox();
      expect(b === null || b.width === 0 || b.width >= 24, "no 2-3px title fragment").toBe(true);
    }
  });

  test("rows start at the same height whatever the date's digits (m2)", async ({ page }) => {
    await openMonth(page);
    const tops = [];
    for (const day of [9, 15, 23, 25]) {
      const cell = cellOf(page, day);
      const c = await cell.boundingBox();
      const r = await cell.locator(".timed-event").first().boundingBox();
      tops.push(Math.round(r.y - c.y));
    }
    expect(new Set(tops).size, `first rows at ${tops} from their cells' tops`).toBe(1);
  });
});

test("+N more sits on the number's baseline (n1)", async ({ page }) => {
  await openMonth(page);
  const cell = cellOf(page, 23);
  // The text's glyph box top plus its font's ascent: where its baseline sits.
  const baseline = el =>
    el.evaluate(node => {
      const range = document.createRange();
      range.selectNodeContents(node);
      const top = range.getBoundingClientRect().top;
      const cs = getComputedStyle(node);
      const ctx = document.createElement("canvas").getContext("2d");
      ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      return top + ctx.measureText("0").fontBoundingBoxAscent;
    });
  const a = await baseline(cell.locator(".day-number"));
  const b = await baseline(cell.locator(".month-more-count"));
  expect(Math.abs(a - b), `number ${a}, count ${b}`).toBeLessThanOrEqual(0.5);
});
