/**
 * calvin-efyr: the month's ribbon band on a crowded day, and a narrow one-day
 * ribbon.
 *
 * - On the 800x480 wall, six all-day events on one date stacked six ribbon
 *   lanes, which pushed the week rows down and squeezed every other week until
 *   a timed row no longer fit its day. The band is capped: every week keeps its
 *   header and one row, and a ribbon past the cap counts in its days' "+N more",
 *   which opens the day's full list (the same count timed rows use).
 * - On a 390px phone a one-day ribbon showed only a clipped "all da" tag and no
 *   title. The title wins: the tag shows only when it fits beside the whole
 *   title.
 *
 * Events in the API's shape (backend/app/utils/ical_parser.py): an all-day day
 * is 00:00Z to 23:59:59.999999Z.
 */
import { expect } from "@playwright/test";
import { test } from "./phone/fixtures/phone-audit.js";
import { installApiMock, sampleConfig } from "./phone/fixtures/api-mock.js";
import { KIOSK, KIOSK_ID } from "./phone/fixtures/navigation.js";

const NOW = new Date("2026-10-15T22:00:00Z");

const allDay = (id, title, first, last, color = "#26844e") => ({
  id,
  title,
  start: `${first}T00:00:00Z`,
  end: `${last}T23:59:59.999999Z`,
  all_day: true,
  color,
});
const timed = (id, title, day, hour) => ({
  id,
  title,
  start: new Date(Date.UTC(2026, 9, day, hour)).toISOString(),
  end: new Date(Date.UTC(2026, 9, day, hour + 1)).toISOString(),
  all_day: false,
  color: "#275f86",
});

const EVENTS = [
  allDay("bday", "Grandma's birthday", "2026-10-01", "2026-10-01"),
  allDay("inset", "Teacher training day", "2026-10-09", "2026-10-09"),
  allDay("fair", "Fair", "2026-10-06", "2026-10-06", "#8a5a12"),
  timed("dentist", "Dentist", 14, 10),
  allDay("break", "Autumn break", "2026-10-23", "2026-10-26"),
  allDay("trip", "Class trip", "2026-10-21", "2026-10-22", "#275f86"),
  allDay("photo", "School photo day", "2026-10-21", "2026-10-21", "#8a5a12"),
  allDay("bins", "Bins out", "2026-10-21", "2026-10-21"),
  allDay("nameday", "Ursula's name day", "2026-10-21", "2026-10-21", "#8a3a2b"),
  allDay("wfh", "Working from home", "2026-10-21", "2026-10-21", "#5b4a8a"),
  allDay("library", "Library books due", "2026-10-21", "2026-10-21", "#275f86"),
  timed("swim", "Swimming", 21, 15),
  timed("parents", "Parents' evening", 21, 17),
  timed("piano", "Piano", 20, 14),
  timed("football", "Football", 22, 16),
];

// The one-day all-day events that crowd the 21st beside the Class trip.
const CROWD = ["photo", "bins", "nameday", "wfh", "library"];

async function openMonth(page, events = EVENTS) {
  const screens = structuredClone(sampleConfig.dashboardScreens);
  screens.screens[0].layout.regions[0].view = { mode: "month", rolling: false };
  await page.clock.setFixedTime(NOW);
  await installApiMock(page, { config: { dashboardScreens: screens } });
  await page.route("**/api/calendar/events**", route => route.fulfill({ json: { events } }));
  await page.goto(`/?kiosk=${KIOSK_ID}`);
  await expect(page.locator(".calendar-weeks .ribbon").first()).toBeVisible();
}

test.describe("800x480 wall, a day with six all-day events", () => {
  test.use({ timezoneId: "UTC", viewport: KIOSK, hasTouch: true });

  // The smallest day list in the month, once the lane cap has settled.
  async function smallestList(page, events) {
    await openMonth(page, events);
    await expect(page.locator(".calendar-weeks .timed-event").first()).toBeVisible();
    const measure = () =>
      page.evaluate(() =>
        Math.min(
          ...[...document.querySelectorAll(".calendar-weeks .calendar-day .mv-timed")].map(
            list => list.getBoundingClientRect().height
          )
        )
      );
    let last = -1;
    await expect
      .poll(async () => {
        const now = await measure();
        const settled = now === last;
        last = now;
        return settled;
      })
      .toBe(true);
    return last;
  }

  test("the crowded day leaves the day rows as tall as one all-day event would", async ({
    page,
    browser,
  }) => {
    // The same month with only the Class trip on the 21st, in a context of its
    // own: the calendar store keeps the events it last saw.
    const calmContext = await browser.newContext({
      viewport: KIOSK,
      timezoneId: "UTC",
      hasTouch: true,
    });
    const calm = EVENTS.filter(e => !CROWD.includes(e.id));
    const room = await smallestList(await calmContext.newPage(), calm);
    await calmContext.close();
    const crowded = await smallestList(page, EVENTS);
    expect(room).toBeGreaterThan(0);
    expect(crowded).toBeGreaterThanOrEqual(room - 0.5);
    // Every timed row drawn lies wholly inside its day's list.
    const clipped = await page.evaluate(() =>
      [...document.querySelectorAll(".calendar-weeks .timed-event")]
        .filter(row => {
          const list = row.closest(".mv-timed").getBoundingClientRect();
          return row.getBoundingClientRect().bottom > list.bottom + 0.5;
        })
        .map(row => row.textContent.trim())
    );
    expect(clipped).toEqual([]);
  });

  test("the ribbons past the cap count in that day's +N more, which lists them", async ({
    page,
  }) => {
    await openMonth(page);
    const week = page.locator(".mv-strip", { hasText: "Class trip" });
    await expect
      .poll(() =>
        week.evaluate(strip => getComputedStyle(strip).gridTemplateRows.split(" ").length)
      )
      .toBeLessThan(6);
    const drawn = await week.locator(".ribbon").count();
    const day21 = page.locator(".calendar-day", {
      has: page.locator(".day-number", { hasText: /^21$/ }),
    });
    const timedShown = await day21.locator(".timed-event").count();
    // Seven ribbons in the week: Class trip, the five one-day events and
    // Autumn break (23-25 in this week). All the hidden ones are on the 21st.
    const hidden = 7 - drawn + (2 - timedShown);
    const more = day21.locator(".month-more-count");
    await expect(more).toHaveAttribute("title", `${hidden} more events`);
    await more.tap();
    const sheet = page.locator('[data-test="day-sheet-list"]');
    await expect(sheet.locator(".day-sheet__event")).toHaveCount(8);
  });
});

test.describe("a one-day ribbon's title wins", () => {
  test.use({ timezoneId: "UTC" });

  test("390px: the title shows and the all-day tag gives way", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openMonth(page);
    const ribbon = page.locator(".ribbon", { hasText: "Teacher training day" });
    const box = await ribbon.evaluate(el => {
      const r = el.getBoundingClientRect();
      const room = el.querySelector(".ribbon-body").getBoundingClientRect();
      const title = el.querySelector(".ribbon-title").getBoundingClientRect();
      const tag = el.querySelector(".ribbon-duration").getBoundingClientRect();
      return {
        room: room.width,
        title: title.width,
        // The tag is drawn only if its box lies inside the ribbon's.
        tagShown: tag.width > 0 && tag.top >= r.top && tag.bottom <= r.bottom,
      };
    });
    expect(box.tagShown).toBe(false);
    // The long title takes all the ribbon's text room.
    expect(box.room).toBeGreaterThan(0);
    expect(box.title).toBeGreaterThanOrEqual(box.room - 1);
  });

  test("1280px: a short title keeps its all-day tag", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await openMonth(page);
    const ribbon = page.locator(".ribbon", { hasText: "Fair" });
    const shown = await ribbon.evaluate(el => {
      const r = el.getBoundingClientRect();
      const tag = el.querySelector(".ribbon-duration").getBoundingClientRect();
      return tag.width > 0 && tag.top >= r.top && tag.bottom <= r.bottom && tag.right <= r.right;
    });
    expect(shown).toBe(true);
  });
});
