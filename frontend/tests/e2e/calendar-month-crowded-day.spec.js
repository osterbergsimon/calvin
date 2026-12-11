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

async function openMonth(page, events = EVENTS, now = NOW) {
  const screens = structuredClone(sampleConfig.dashboardScreens);
  screens.screens[0].layout.regions[0].view = { mode: "month", rolling: false };
  await page.clock.setFixedTime(now);
  await installApiMock(page, { config: { dashboardScreens: screens } });
  await page.route("**/api/calendar/events**", route => route.fulfill({ json: { events } }));
  await page.goto(`/?kiosk=${KIOSK_ID}`);
  await expect(page.locator(".calendar-weeks .calendar-day").first()).toBeVisible();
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
    const day21 = page.locator(".calendar-day", {
      has: page.locator(".day-number", { hasText: /^21$/ }),
    });
    const more = day21.locator(".month-more-count");
    await expect(more).toBeVisible();
    // The band is capped (on this wall it folds whole: four of the five weeks
    // carry an all-day event, and even one lane each leaves no whole row).
    const drawn = await page
      .locator(".mv-strip .ribbon")
      .filter({ hasText: /Class trip|School photo|Bins out|name day|Working from|Library/ })
      .count();
    expect(drawn).toBeLessThan(6);
    const timedShown = await day21.locator(".timed-event").count();
    // Six all-day events and two timed ones on the 21st.
    const hiddenAllDay = 6 - drawn;
    const hidden = hiddenAllDay + (2 - timedShown);
    await expect(more).toHaveAttribute("title", `${hidden} more events, ${hiddenAllDay} all day`);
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

/*
 * Design review M1 / code review m1: when even one ribbon lane per week does
 * not fit, the band folds into "+N more" (a cap of 0 lanes), so no timed row is
 * drawn as a sliver. A readable row is at least one line of its title (the
 * squeezed row of a short wall list, CalendarTimedEvent); every event not drawn
 * whole counts in its day's "+N more" and is in its day's sheet.
 */
const isoDay = (y, m, d) => new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10);
const timedAt = (id, title, iso) => ({
  id,
  title,
  start: iso,
  end: new Date(Date.parse(iso) + 3600e3).toISOString(),
  all_day: false,
  color: "#275f86",
});

// A weekly all-day event (bins out) in every week of the five-week October,
// and a timed row in three of the weeks (the design review's case).
const WEEKLY = [
  ...[1, 6, 13, 20, 27].map(d =>
    allDay(`bins-${d}`, "Bins out", isoDay(2026, 10, d), isoDay(2026, 10, d))
  ),
  timedAt("dentist", "Dentist", "2026-10-14T10:00:00Z"),
  timedAt("piano", "Piano", "2026-10-20T14:00:00Z"),
  timedAt("swim", "Swimming", "2026-10-08T15:00:00Z"),
];
// August 2026 takes six week rows (Monday start): six one-day all-day events
// on every Wednesday from 29 July to 2 September, and a timed one on the 12th
// (the code review's case).
const SIX_WEEK = [
  ...[
    [7, 29],
    [8, 5],
    [8, 12],
    [8, 19],
    [8, 26],
    [9, 2],
  ].flatMap(([m, d]) =>
    Array.from({ length: 6 }, (_, i) =>
      allDay(`w${m}-${d}-${i}`, `Wednesday ${i + 1}`, isoDay(2026, m, d), isoDay(2026, m, d))
    )
  ),
  timedAt("lesson", "Lesson", "2026-08-12T10:00:00Z"),
];

// Every week's band and day row, read once the lane cap has settled: for each
// day its drawn timed rows, the ribbons drawn over its column, and its count.
async function settledMonth(page) {
  const read = () =>
    page.evaluate(() => {
      const weeks = [];
      let strip = null;
      for (const el of document.querySelector(".calendar-weeks").children) {
        if (el.classList.contains("mv-strip")) {
          strip = el;
          continue;
        }
        const ribbons = strip ? [...strip.querySelectorAll(".ribbon")] : [];
        strip = null;
        weeks.push(
          [...el.querySelectorAll(".calendar-day")].map(cell => {
            const c = cell.getBoundingClientRect();
            const mid = c.left + c.width / 2;
            const more = cell.querySelector(".month-more-count");
            const list = cell.querySelector(".mv-timed").getBoundingClientRect();
            return {
              date: cell.querySelector(".day-number").textContent.trim(),
              otherMonth: cell.classList.contains("other-month"),
              list: list.height,
              rows: [...cell.querySelectorAll(".timed-event")].map(row => {
                const r = row.getBoundingClientRect();
                const title = row.querySelector(".timed-title");
                return {
                  height: r.height,
                  inside: r.top >= list.top - 0.5 && r.bottom <= list.bottom + 0.5,
                  // One line of the title: the squeezed row's floor.
                  line: parseFloat(getComputedStyle(title).fontSize) * 1.2,
                };
              }),
              ribbons: ribbons.filter(rb => {
                const r = rb.getBoundingClientRect();
                return r.left < mid && r.right > mid;
              }).length,
              hidden: more ? Number(more.textContent.match(/\d+/)[0]) : 0,
            };
          })
        );
      }
      return weeks;
    });
  let last = "";
  let weeks = null;
  await expect
    .poll(async () => {
      weeks = await read();
      const now = JSON.stringify(weeks);
      const settled = now === last;
      last = now;
      return settled;
    })
    .toBe(true);
  return weeks;
}

// The events of each local date (UTC here), counted from the API list.
const perDay = events => {
  const counts = new Map();
  for (const e of events) {
    const first = new Date(e.start);
    const last = new Date(e.all_day ? e.end : e.start);
    for (let d = new Date(first); d <= last; d.setUTCDate(d.getUTCDate() + 1)) {
      const key = d.toISOString().slice(0, 10);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  return counts;
};

for (const viewport of [KIOSK, { width: 760, height: 480 }]) {
  for (const [name, now, events, firstDay] of [
    ["the weekly all-day case", "2026-10-15T09:00:00Z", WEEKLY, "2026-09-28"],
    ["a six-week month", "2026-08-15T09:00:00Z", SIX_WEEK, "2026-07-27"],
  ]) {
    test.describe(`${viewport.width}x${viewport.height} wall, ${name}`, () => {
      test.use({ timezoneId: "UTC", viewport, hasTouch: true });

      test("no timed row is drawn below a readable height, and the rest are counted", async ({
        page,
      }) => {
        await openMonth(page, events, new Date(now));
        const weeks = await settledMonth(page);
        const expected = perDay(events);
        const start = new Date(`${firstDay}T00:00:00Z`);
        const problems = [];
        weeks.flat().forEach((day, i) => {
          const date = new Date(start.getTime() + i * 864e5).toISOString().slice(0, 10);
          for (const row of day.rows) {
            if (row.height < row.line - 0.5 || !row.inside)
              problems.push(`${date}: a ${row.height.toFixed(1)}px row (line ${row.line}px)`);
          }
          const shown = day.rows.length + day.ribbons + day.hidden;
          if (shown !== (expected.get(date) ?? 0))
            problems.push(`${date}: ${shown} drawn or counted of ${expected.get(date) ?? 0}`);
        });
        expect(problems).toEqual([]);
      });
    });
  }
}

test.describe("800x480 wall, the weekly case's +N more", () => {
  test.use({ timezoneId: "UTC", viewport: KIOSK, hasTouch: true });

  test("a folded all-day event is named in the count and listed in the day's sheet", async ({
    page,
  }) => {
    await openMonth(page, WEEKLY, new Date("2026-10-15T09:00:00Z"));
    const day13 = page.locator(".calendar-day:not(.other-month)", {
      has: page.locator(".day-number", { hasText: /^13$/ }),
    });
    const more = day13.locator(".month-more-count");
    await expect(more).toHaveAttribute("title", "1 more event, 1 all day");
    await expect(more).toHaveAccessibleName("1 more event, 1 all day, on 13 October");
    await page.evaluate(() => document.fonts.ready);
    // The 24px hit area around the 12px line: taps at the corners of a 22x22
    // box open the day.
    const dialog = page.getByRole("dialog", { name: /13 October/ });
    for (const [dx, dy] of [
      [-11, -11],
      [11, -11],
      [-11, 11],
      [11, 11],
    ]) {
      const box = await more.boundingBox();
      await page.touchscreen.tap(box.x + box.width / 2 + dx, box.y + box.height / 2 + dy);
      await expect(dialog, `a tap at ${dx},${dy}`).toBeVisible();
      await expect(dialog.locator(".day-sheet__event", { hasText: "Bins out" })).toHaveCount(1);
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
    }
  });
});
