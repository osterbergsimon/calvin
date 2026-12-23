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

// `size` is the calendar region's share of the width; the page's own is 65.
async function openMonth(page, events = EVENTS, now = NOW, { size = 65, config = {} } = {}) {
  const screens = structuredClone(sampleConfig.dashboardScreens);
  const { regions } = screens.screens[0].layout;
  regions[0].view = { mode: "month", rolling: false };
  regions[0].size = size;
  regions[1].size = 100 - size;
  await page.clock.setFixedTime(now);
  await installApiMock(page, { config: { ...config, dashboardScreens: screens } });
  await page.route("**/api/calendar/events**", route => route.fulfill({ json: { events } }));
  await page.goto(`/?kiosk=${KIOSK_ID}`);
  await expect(page.locator(".calendar-weeks .calendar-day").first()).toBeVisible();
}

test.describe("800x480 wall, a day with six all-day events", () => {
  test.use({ timezoneId: "UTC", viewport: KIOSK, hasTouch: true });

  test("the crowded day costs no other day its rows, and clips none", async ({ page, browser }) => {
    // The same month with only the Class trip on the 21st, in a context of its
    // own: the calendar store keeps the events it last saw.
    const calmContext = await browser.newContext({
      viewport: KIOSK,
      timezoneId: "UTC",
      hasTouch: true,
    });
    const calm = EVENTS.filter(e => !CROWD.includes(e.id));
    const calmPage = await calmContext.newPage();
    await openMonth(calmPage, calm);
    const rowsBy = weeks => weeks.flat().map(day => day.rows.length);
    const before = rowsBy(await settledMonth(calmPage));
    await calmContext.close();
    await openMonth(page, EVENTS);
    const after = rowsBy(await settledMonth(page));
    expect(before.reduce((a, b) => a + b)).toBeGreaterThan(0);
    expect(after).toEqual(before);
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
    // The band is capped, but never to nothing.
    const drawn = await page
      .locator(".mv-strip .ribbon")
      .filter({ hasText: /Class trip|School photo|Bins out|name day|Working from|Library/ })
      .count();
    expect(drawn).toBeGreaterThan(0);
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
 * The wall's month is budgeted per week and per day (calvin-dvj6, calvin-0wme):
 * every week keeps a ribbon line, a day whose list is short folds only its own
 * rows, and no row is drawn under its title's 1.2 line. Every event not drawn
 * whole counts in its day's "+N more".
 */
const isoDay = (y, m, d) => new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10);
const isoTwo = d => String(d).padStart(2, "0");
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
              today: cell.classList.contains("today"),
              header: cell.querySelector(".day-header").getBoundingClientRect().height,
              list: list.height,
              rows: [...cell.querySelectorAll(".timed-event")].map(row => {
                const r = row.getBoundingClientRect();
                const title = getComputedStyle(row.querySelector(".timed-title"));
                return {
                  height: r.height,
                  inside: r.top >= list.top - 0.5 && r.bottom <= list.bottom + 0.5,
                  // The least a row is drawn at: a line that holds descenders.
                  line: 1.2 * parseFloat(title.fontSize),
                };
              }),
              ribbons: ribbons.filter(rb => {
                const r = rb.getBoundingClientRect();
                return r.left < mid && r.right > mid;
              }).length,
              hidden: more ? Number(more.textContent.match(/\d+/)[0]) : 0,
              hiddenAllDay: Number(more?.title.match(/(\d+) all day/)?.[1] ?? 0),
              // How far the count runs out of its cell, which clips it.
              countCut: more ? Math.max(0, more.getBoundingClientRect().bottom - c.bottom) : 0,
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

const WALLS = [KIOSK, { width: 760, height: 480 }];

// Two timed events today and one next week: today's bordered cell was a pixel
// narrower than the others, so only its "+N more" wrapped (calvin-dvj6).
const TWO_TODAY = [
  timedAt("school", "School run", "2026-10-15T08:00:00Z"),
  timedAt("dentist", "Dentist", "2026-10-15T10:00:00Z"),
  timedAt("piano", "Piano", "2026-10-20T14:00:00Z"),
];
// An ordinary family month: one all-day event or more in every week, football
// twice a week, and two appointments (calvin-0wme).
const FAMILY = [
  allDay("bday", "Grandma's birthday", "2026-10-01", "2026-10-01"),
  allDay("fair", "Fair", "2026-10-06", "2026-10-06", "#8a5a12"),
  allDay("inset", "Teacher training day", "2026-10-09", "2026-10-09"),
  allDay("conf", "Conference", "2026-10-13", "2026-10-15", "#5b4a8a"),
  allDay("break", "Autumn break", "2026-10-23", "2026-10-26"),
  ...[1, 5, 8, 12, 19, 22, 26, 29].map(d =>
    timedAt(`football-${d}`, "Football", `${isoDay(2026, 10, d)}T16:00:00Z`)
  ),
  timedAt("dentist", "Dentist", "2026-10-14T10:00:00Z"),
  timedAt("piano", "Piano", "2026-10-20T14:00:00Z"),
];
// The same bins in the six rows of August 2026, with a lesson each week.
const SIX_WEEK_BINS = [
  ...[
    [7, 29],
    [8, 5],
    [8, 12],
    [8, 19],
    [8, 26],
    [9, 2],
  ].map(([m, d]) => allDay(`bins-${m}-${d}`, "Bins out", isoDay(2026, m, d), isoDay(2026, m, d))),
  ...[6, 13, 20, 27].map(d => timedAt(`swim-${d}`, "Swimming", `${isoDay(2026, 8, d)}T15:00:00Z`)),
];

const total = (weeks, pick) => weeks.flat().reduce((sum, day) => sum + pick(day), 0);

for (const viewport of WALLS) {
  test.describe(`${viewport.width}x${viewport.height} wall, the month's budget`, () => {
    test.use({ timezoneId: "UTC", viewport, hasTouch: true });

    for (const [name, now, events, firstDay] of [
      ["two events today", "2026-10-15T09:00:00Z", TWO_TODAY, "2026-09-28"],
      ["bins today", "2026-10-13T09:00:00Z", WEEKLY, "2026-09-28"],
      ["bins on another day", "2026-10-15T09:00:00Z", WEEKLY, "2026-09-28"],
      ["a family month", "2026-10-16T09:00:00Z", FAMILY, "2026-09-28"],
      ["a six-week month with six on a day", "2026-08-15T09:00:00Z", SIX_WEEK, "2026-07-27"],
      ["a six-week month, bins today", "2026-08-12T09:00:00Z", SIX_WEEK_BINS, "2026-07-27"],
    ]) {
      test(`${name}: rows are readable, the rest are counted`, async ({ page }) => {
        await openMonth(page, events, new Date(now));
        const weeks = await settledMonth(page);
        const expected = perDay(events);
        const start = new Date(`${firstDay}T00:00:00Z`);
        const problems = [];
        weeks.flat().forEach((day, i) => {
          const date = new Date(start.getTime() + i * 864e5).toISOString().slice(0, 10);
          for (const row of day.rows) {
            if (row.height < row.line - 0.1 || !row.inside)
              problems.push(`${date}: a ${row.height.toFixed(1)}px row (line ${row.line}px)`);
          }
          const shown = day.rows.length + day.ribbons + day.hidden;
          if (shown !== (expected.get(date) ?? 0))
            problems.push(`${date}: ${shown} drawn or counted of ${expected.get(date) ?? 0}`);
        });
        expect(problems).toEqual([]);
        // Every week with an all-day event draws one, and the month its rows.
        weeks.forEach((week, w) => {
          const allDays = events.filter(e => e.all_day);
          const has = week.some((_, d) => {
            const date = new Date(start.getTime() + (w * 7 + d) * 864e5).toISOString().slice(0, 10);
            return allDays.some(e => e.start.slice(0, 10) <= date && date <= e.end.slice(0, 10));
          });
          if (has) {
            expect(
              week.some(day => day.ribbons > 0),
              `week ${w + 1} draws a ribbon`
            ).toBe(true);
          }
        });
        expect(
          total(weeks, day => day.rows.length),
          `timed rows drawn (lists ${weeks.map(w => Math.max(...w.map(day => day.list)).toFixed(1))}, headers ${weeks.map(w => Math.max(...w.map(day => day.header)).toFixed(1))})`
        ).toBeGreaterThan(0);
      });
    }

    test("today's +N more folds today's rows only (calvin-dvj6)", async ({ page }) => {
      await openMonth(page, TWO_TODAY, new Date("2026-10-15T09:00:00Z"));
      const days = (await settledMonth(page)).flat();
      const today = days.find(day => day.today);
      const plain = days.find(day => day.date === "16" && !day.otherMonth);
      expect(today).toMatchObject({ date: "15", hidden: 1 });
      expect(today.rows).toHaveLength(1);
      expect(days.find(day => day.date === "20")).toMatchObject({ hidden: 0 });
      expect(days.find(day => day.date === "20").rows).toHaveLength(1);
      // The count stays on the number's line, and the edge costs no height.
      expect(Math.abs(today.header - plain.header)).toBeLessThanOrEqual(0.5);
      expect(Math.abs(today.list - plain.list)).toBeLessThanOrEqual(0.5);
    });

    test("a family month shows every all-day event and the current week's rows (calvin-0wme)", async ({
      page,
    }) => {
      await openMonth(page, FAMILY, new Date("2026-10-14T09:00:00Z"));
      const weeks = await settledMonth(page);
      for (const title of [
        "Grandma's birthday",
        "Fair",
        "Teacher training day",
        "Conference",
        "Autumn break",
      ]) {
        await expect(page.locator(".mv-strip .ribbon", { hasText: title }).first()).toBeVisible();
      }
      expect(total(weeks, day => day.ribbons)).toBe(10);
      const current = weeks.find(week => week.some(day => day.today));
      // Football on the 12th and the Dentist on the 14th.
      expect(current.map(day => day.rows.length)).toEqual([1, 0, 1, 0, 0, 0, 0]);
      expect(total([current], day => day.hidden)).toBe(0);
    });
  });
}

/*
 * A half-width region: the cells are under 3rem, so a "+N more" stands under the
 * number and is as tall as a row. The line it takes must not cost a week the row
 * it replaces, or a quiet month is all "+1" (calvin-rger).
 */
// The review's month: about three timed events a week, three all-day ones.
const QUIET = [
  allDay("trip", "Trip", "2026-09-30", "2026-10-01"),
  allDay("bins", "Bins out", "2026-10-18", "2026-10-18"),
  allDay("away", "Trip", "2026-10-23", "2026-10-23"),
  ...["09-28", "10-05", "10-12", "10-19", "10-26"].map(d =>
    timedAt(`football-${d}`, "Football", `2026-${d}T16:00:00Z`)
  ),
  ...["10-04", "10-11", "10-18", "10-25", "11-01"].map(d =>
    timedAt(`swim-${d}`, "Swimming", `2026-${d}T10:00:00Z`)
  ),
  ...["09-29T09", "10-01T09", "10-08T09", "10-08T15", "10-15T10", "10-15T14"].map((at, i) =>
    timedAt(`once-${i}`, "Dentist", `2026-${at}:00:00Z`)
  ),
];
const QUIET_SIX = [
  allDay("trip", "Trip", "2026-08-05", "2026-08-06"),
  allDay("bins", "Bins out", "2026-08-19", "2026-08-19"),
  ...["07-27", "08-03", "08-10", "08-17", "08-24", "08-31"].map(d =>
    timedAt(`football-${d}`, "Football", `2026-${d}T16:00:00Z`)
  ),
  ...["08-01", "08-12", "08-12", "08-20", "09-05"].map((d, i) =>
    timedAt(`once-${i}`, "Dentist", `2026-${d}T${10 + i}:00:00Z`)
  ),
];

test.describe("800x480 wall, a half-width calendar (calvin-rger)", () => {
  test.use({ timezoneId: "UTC", viewport: KIOSK, hasTouch: true });

  // `ribbonWeeks`: the weeks that have room for their ribbon line. The month is
  // about 240px: a week's number takes 20, its count or row 15, a ribbon 20.
  for (const [name, now, events, firstDay, ribbonWeeks] of [
    ["a quiet month", "2026-10-15T09:00:00Z", QUIET, "2026-09-28", 3],
    ["a quiet six-week month", "2026-08-12T09:00:00Z", QUIET_SIX, "2026-07-27", 1],
    ["a family month", "2026-10-14T09:00:00Z", FAMILY, "2026-09-28", 3],
  ]) {
    test(`${name}: a day's only event is a row, not a "+1"`, async ({ page }) => {
      await page.addInitScript(recordPaintedMonths);
      await openMonth(page, events, new Date(now), { size: 50 });
      const weeks = await settledMonth(page);
      // The case under test: the count is under the number.
      const width = await page
        .locator(".calendar-weeks .day-header")
        .first()
        .evaluate(el => el.getBoundingClientRect().width);
      expect(width).toBeLessThan(48);
      const expected = perDay(events);
      const start = new Date(`${firstDay}T00:00:00Z`);
      const problems = [];
      weeks.flat().forEach((day, i) => {
        const date = new Date(start.getTime() + i * 864e5).toISOString().slice(0, 10);
        const timedToday = events.filter(e => !e.all_day && e.start.startsWith(date)).length;
        for (const row of day.rows) {
          if (row.height < row.line - 0.1 || !row.inside)
            problems.push(`${date}: a ${row.height.toFixed(1)}px row (line ${row.line}px)`);
        }
        const shown = day.rows.length + day.ribbons + day.hidden;
        if (shown !== (expected.get(date) ?? 0))
          problems.push(`${date}: ${shown} drawn or counted of ${expected.get(date) ?? 0}`);
        if (day.countCut > 0.5) problems.push(`${date}: its count is cut by ${day.countCut}px`);
        if (timedToday === 1 && !day.hiddenAllDay && !day.rows.length)
          problems.push(`${date}: its only event is a count`);
      });
      expect(problems).toEqual([]);
      // Only as many weeks as the height needs fold their ribbon, today's last
      // (calvin-tcml).
      const withAllDay = weeks.filter(week => week.some(day => day.ribbons + day.hiddenAllDay > 0));
      const withRibbon = weeks.filter(week => week.some(day => day.ribbons > 0));
      expect(withRibbon.length).toBeGreaterThanOrEqual(ribbonWeeks);
      const current = weeks.find(week => week.some(day => day.today));
      if (withAllDay.includes(current)) expect(withRibbon).toContain(current);
      // Nothing half-fitted was painted, and the month holds still.
      const settled = await monthNow(page);
      expect(await page.evaluate(() => window.__months)).toEqual([settled]);
      await page.setViewportSize({ width: 800, height: 560 });
      await expect.poll(() => monthNow(page)).not.toBe("0/0");
      await page.waitForTimeout(300);
      await page.setViewportSize(KIOSK);
      await page.waitForTimeout(300);
      expect(await monthNow(page)).toBe(settled);
    });
  }
});

test.describe("800x480 wall, a holiday's name (calvin-6yyl)", () => {
  test.use({ timezoneId: "UTC", viewport: KIOSK, hasTouch: true });

  test("keeps its second line when its count holds only folded ribbons", async ({ page }) => {
    // Two all-day events on both days of Christmas and an event in every week:
    // one ribbon line a week. The 26th has no timed event, the 24th has one.
    const december = [
      ...[24, 26].flatMap(d => [
        allDay(`family-${d}`, "Family", isoDay(2026, 12, d), isoDay(2026, 12, d)),
        allDay(`walk-${d}`, "Walk", isoDay(2026, 12, d), isoDay(2026, 12, d)),
      ]),
      ...[1, 2, 9, 16, 24, 30].map(d =>
        timedAt(`choir-${d}`, "Choir", `${isoDay(2026, 12, d)}T16:00:00Z`)
      ),
      ...[3, 10, 17].map(d =>
        allDay(`bins-${d}`, "Bins out", isoDay(2026, 12, d), isoDay(2026, 12, d))
      ),
    ];
    await openMonth(page, december, new Date("2026-12-16T09:00:00Z"), {
      config: { holidaysCountry: "SE" },
    });
    const day = n =>
      page.locator(".calendar-day:not(.other-month)", {
        has: page.locator(".day-number", { hasText: new RegExp(`^${n}$`) }),
      });
    await expect(day(26).locator(".holiday-name")).toBeVisible();
    await settledMonth(page);
    await expect(day(26).locator(".month-more-count")).toHaveAttribute(
      "title",
      "1 more event, 1 all day"
    );
    const lines = n =>
      day(n)
        .locator(".holiday-name")
        .evaluate(el => Math.round(el.clientHeight / parseFloat(getComputedStyle(el).lineHeight)));
    // "Second Day of Christmas" and "Christmas Eve", in about 58px.
    expect(await lines(26)).toBe(2);
    expect(await lines(24)).toBe(1);
  });
});

// December with an event on each holiday and an all-day event in most weeks.
const HOLIDAY_MONTH = [
  allDay("lucia", "Lucia", "2026-12-13", "2026-12-13"),
  allDay("fair", "Christmas fair", "2026-12-05", "2026-12-05"),
  allDay("guests", "Guests", "2026-12-23", "2026-12-26"),
  allDay("trip", "Trip", "2026-12-29", "2026-12-30"),
  ...[2, 9, 16, 23, 30].map(d => timedAt(`choir-${d}`, "Choir", `2026-12-${isoTwo(d)}T17:00:00Z`)),
  ...[24, 25, 26, 31].map(d => timedAt(`meal-${d}`, "Dinner", `2026-12-${isoTwo(d)}T15:00:00Z`)),
];

test.describe("800x480 wall, a holiday's name is never sliced by the cell's edge (calvin-tcml)", () => {
  test.use({ timezoneId: "UTC", viewport: KIOSK, hasTouch: true });

  for (const [size, shown] of [
    [50, false],
    [65, true],
  ]) {
    test(`at ${size}% of the width`, async ({ page }) => {
      await openMonth(page, HOLIDAY_MONTH, new Date("2026-12-16T09:00:00Z"), {
        size,
        config: { holidaysCountry: "SE" },
      });
      await expect(page.locator(".calendar-day.red-day").first()).toBeVisible();
      const weeks = await settledMonth(page);
      expect(total(weeks, day => day.ribbons)).toBeGreaterThan(0);
      const names = await page.locator(".calendar-day.red-day").evaluateAll(cells =>
        cells.map(cell => {
          const name = cell.querySelector(".holiday-name").getBoundingClientRect();
          return {
            date: cell.querySelector(".day-number").textContent.trim(),
            shown: name.height > 0,
            cut: name.height > 0 ? name.bottom - cell.getBoundingClientRect().bottom : 0,
          };
        })
      );
      expect(names.length).toBeGreaterThan(3);
      expect(names.filter(name => name.shown !== shown)).toEqual([]);
      expect(names.filter(name => name.cut > 0.1)).toEqual([]);
    });
  }
});

test.describe("800x480 wall, a folded ribbon's +N more", () => {
  test.use({ timezoneId: "UTC", viewport: KIOSK, hasTouch: true });

  test("a folded all-day event is named in the count and listed in the day's sheet", async ({
    page,
  }) => {
    // Two all-day events on every Tuesday: the wall keeps one line a week.
    const twice = [6, 13, 20, 27].flatMap(d => [
      allDay(`bins-${d}`, "Bins out", isoDay(2026, 10, d), isoDay(2026, 10, d)),
      allDay(`wfh-${d}`, "Working from home", isoDay(2026, 10, d), isoDay(2026, 10, d)),
    ]);
    const lessons = [1, 8, 14, 21, 29].map(d =>
      timedAt(`lesson-${d}`, "Lesson", `${isoDay(2026, 10, d)}T10:00:00Z`)
    );
    await openMonth(page, [...twice, ...lessons], new Date("2026-10-15T09:00:00Z"));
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

/*
 * The month's rows are the same whatever order fonts, layout and the
 * ResizeObserver come in (CLV-597 design review M1). WebKit, the kiosk's engine,
 * painted the month with every timed event folded, and at a high pixel ratio it
 * stayed that way until a resize.
 */
// Notes each month a frame paints, as "rows/counts": a task posted from
// requestAnimationFrame runs right after that frame's rendering.
const recordPaintedMonths = () => {
  window.__months = [];
  const channel = new MessageChannel();
  const next = () => requestAnimationFrame(() => channel.port2.postMessage(null));
  channel.port1.onmessage = () => {
    const rows = document.querySelectorAll(".calendar-weeks .timed-event").length;
    const counts = document.querySelectorAll(".calendar-weeks .month-more-count").length;
    const paint = `${rows}/${counts}`;
    if (paint !== "0/0" && window.__months.at(-1) !== paint) window.__months.push(paint);
    next();
  };
  next();
};
const monthNow = page =>
  page.evaluate(
    () =>
      `${document.querySelectorAll(".calendar-weeks .timed-event").length}/` +
      `${document.querySelectorAll(".calendar-weeks .month-more-count").length}`
  );

for (const deviceScaleFactor of [1, 2, 4]) {
  test(`WebKit at pixel ratio ${deviceScaleFactor}: every load of a month draws the same rows, and keeps them`, async ({
    browser,
    browserName,
  }) => {
    test.skip(browserName !== "webkit", "the kiosk's engine");
    test.setTimeout(90_000);
    const LOADS = 3;
    for (const [name, events, now] of [
      ["family", FAMILY, "2026-10-14T09:00:00Z"],
      ["six-week", SIX_WEEK_BINS, "2026-08-12T09:00:00Z"],
    ]) {
      const loads = await Promise.all(
        Array.from({ length: LOADS }, async () => {
          const context = await browser.newContext({
            viewport: KIOSK,
            timezoneId: "UTC",
            hasTouch: true,
            deviceScaleFactor,
          });
          const page = await context.newPage();
          const errors = [];
          page.on("pageerror", error => errors.push(error.message));
          page.on("console", message => {
            if (/ResizeObserver loop/.test(message.text())) errors.push(message.text());
          });
          await page.addInitScript(recordPaintedMonths);
          await openMonth(page, events, new Date(now));
          await expect.poll(() => monthNow(page)).not.toBe("0/0");
          await page.evaluate(() => document.fonts.ready.then(() => true));
          await page.waitForTimeout(500);
          const early = await monthNow(page);
          await page.waitForTimeout(2500);
          const late = await monthNow(page);
          // The 15-minute refresh: the same events, as new objects.
          await page.evaluate(() => {
            const app = document.querySelector("#app").__vue_app__;
            const store = app.config.globalProperties.$pinia._s.get("calendar");
            for (const key of Object.keys(store.eventsBySourceKey)) {
              store.eventsBySourceKey[key] = store.eventsBySourceKey[key].map(e => ({ ...e }));
            }
            store.events = store.events.map(e => ({ ...e }));
          });
          await page.waitForTimeout(500);
          const refreshed = await monthNow(page);
          const folded = (await page.evaluate(() => window.__months)).filter(m => /^0/.test(m));
          await context.close();
          return { early, late, refreshed, folded, errors };
        })
      );
      const [{ early }] = loads;
      expect(Number(early.split("/")[0]), `${name}: timed rows drawn`).toBeGreaterThan(0);
      expect(loads, name).toEqual(
        Array(LOADS).fill({ early, late: early, refreshed: early, folded: [], errors: [] })
      );
    }
  });
}

test.describe("800x480 wall, a count's focus ring", () => {
  test.use({ timezoneId: "UTC", viewport: KIOSK, hasTouch: true });

  test("the ring stays off a two-digit date (CLV-597)", async ({ page }) => {
    await openMonth(page, TWO_TODAY, new Date("2026-10-15T09:00:00Z"));
    await settledMonth(page);
    const more = page.locator(".calendar-day.today .month-more-count");
    await page.locator(".calendar-day.today .timed-event").focus();
    await page.keyboard.press("Shift+Tab");
    await expect(more).toBeFocused();
    const { ring, number, drawn } = await more.evaluate(el => {
      // The ring is on the button or, in a wall cell, on its text.
      const on = [el, el.querySelector(".more-text")].find(
        node => getComputedStyle(node).outlineStyle === "solid"
      );
      if (!on) return { drawn: false };
      const style = getComputedStyle(on);
      const reach = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
      return {
        drawn: true,
        ring: on.getBoundingClientRect().left - reach,
        number: el.parentElement.querySelector(".day-number").getBoundingClientRect().right,
      };
    });
    expect(drawn).toBe(true);
    expect(ring).toBeGreaterThanOrEqual(number);
  });
});
