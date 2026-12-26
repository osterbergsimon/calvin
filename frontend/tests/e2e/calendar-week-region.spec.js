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
const at = (offset, hour, title) => ({
  id: `t-${offset}-${hour}-${title}`,
  title,
  start: `${day(offset)}T${String(hour).padStart(2, "0")}:00:00Z`,
  end: `${day(offset)}T${String(hour + 1).padStart(2, "0")}:00:00Z`,
  all_day: false,
  color: "#275f86",
});
const timed = (offset, title) => at(offset, 10, title);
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

// Today, the 23rd: a continued trip and four events of its own. The 30th is busy in
// the second row, and most days have something.
const BUSY = [
  TRIP,
  ...[9, 13, 17, 19].map((hour, i) => at(2, hour, ["Choir", "School", "Dentist", "Dinner"][i])),
  ...[8, 12, 16].map((hour, i) => at(9, hour, ["Football", "Piano", "Guests for the weekend"][i])),
  ...[0, 1, 3, 5, 6, 7, 8].map(offset => at(offset, 10, "School")),
];

async function openWeek(page, { size, titles, events, view = {}, url = `/?kiosk=${KIOSK_ID}` }) {
  const screens = structuredClone(sampleConfig.dashboardScreens);
  const { layout } = screens.screens[0];
  layout.regions[0].view = { mode: "week", rolling: false, days: 7, ...view };
  if (size === 100) layout.regions = [layout.regions[0]];
  else layout.regions[1].size = 100 - size;
  layout.regions[0].size = size;
  await page.clock.setFixedTime(new Date("2026-12-23T09:00:00Z"));
  await installApiMock(page, { config: { dashboardScreens: screens, holidaysCountry: "SE" } });
  const json = { events: events ?? [...titles.map((title, i) => timed(i % 7, title)), TRIP] };
  await page.route("**/api/calendar/events**", route => route.fulfill({ json }));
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

/** Each day: its events drawn whole, those the list cuts, and what its count says. */
const readDays = page =>
  page.locator(".calendar-days .calendar-day").evaluateAll(cells =>
    cells.map(cell => {
      const list = cell.querySelector(".day-events").getBoundingClientRect();
      const chips = [...cell.querySelectorAll(".event-item")];
      const cut = chip => chip.getBoundingClientRect().bottom > list.bottom + 0.5;
      const lines = [...cell.querySelectorAll(".event-continuation")].map(
        el => el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight)
      );
      return {
        date: Number(cell.querySelector(".day-number").textContent),
        drawn: chips.filter(chip => !cut(chip)).length,
        cut: chips.filter(cut).length,
        hidden: Number(cell.querySelector(".month-more-count")?.textContent.match(/\d+/)[0] ?? 0),
        lines: Math.max(0, ...lines),
        height: cell.getBoundingClientRect().height,
      };
    })
  );
const eventsOn = offset =>
  BUSY.filter(
    ({ start, end }) => start.slice(0, 10) <= day(offset) && end.slice(0, 10) >= day(offset)
  ).length;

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

  for (const [size, days, viewport] of [
    [50, 10, KIOSK],
    [50, 14, KIOSK],
    [65, 14, KIOSK],
    [50, 14, { width: 800, height: 1280 }],
  ]) {
    const where = `${size}% of ${viewport.width}x${viewport.height}`;
    test(`${where}, ${days} busy days: what a day hides is in its count`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await openWeek(page, { size, events: BUSY, view: { days } });
      await expect(page.locator(".calendar-grid.week-wrapped")).toBeVisible();
      const cells = await readDays(page);
      expect(cells).toHaveLength(days);
      cells.forEach((cell, offset) => {
        expect(cell.cut, `${cell.date}: cut`).toBe(0);
        expect(cell.drawn + cell.hidden, `${cell.date}: drawn and counted`).toBe(eventsOn(offset));
        expect(cell.drawn > 0, `${cell.date}: shows one`).toBe(eventsOn(offset) > 0);
        expect(cell.lines, `${cell.date}: a continued title's lines`).toBeLessThan(1.5);
      });
      // Today shows an appointment beside its continued trip.
      expect(cells[2].drawn).toBeGreaterThan(1);
    });
  }

  test("a wrapped row is as tall as what it holds", async ({ page }) => {
    // Nothing in the second row but one event: the first gets the rest.
    const events = BUSY.filter(event => event.start < day(7)).concat(at(8, 10, "School"));
    await openWeek(page, { size: 50, events, view: { days: 14 } });
    await expect(page.locator(".month-more-count").first()).toBeVisible();
    const cells = await readDays(page);
    expect(cells[0].height).toBeGreaterThan(cells[7].height + 20);
  });

  test("the count opens the day's list and Escape returns to the week", async ({ page }) => {
    await openWeek(page, { size: 50, events: BUSY, view: { days: 14 } });
    await page.locator(".calendar-day.today .month-more-count").tap();
    const dialog = page.getByRole("dialog", { name: /23 December/ });
    await expect(dialog.locator(".day-sheet__event")).toHaveCount(5);
    await expect(dialog.getByRole("button", { name: "Back to the week" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(page.locator(".calendar-day.today .month-more-count")).toBeFocused();
  });

  test("half width: every weekday stays on one line", async ({ page }) => {
    await openWeek(page, { size: 50, titles: COMMON });
    const heights = await page.locator(".calendar-weekdays .weekday").evaluateAll(headers =>
      headers.map(el => {
        const range = document.createRange();
        range.selectNodeContents(el);
        return new Set([...range.getClientRects()].map(rect => Math.round(rect.top))).size;
      })
    );
    expect(heights).toEqual([1, 1, 1, 1, 1, 1, 1]);
  });

  test("fullscreen spaces the strip for its own width, not the header's", async ({ page }) => {
    // 752px of strip under 696px of header: seven days are snug by the first only.
    await page.setViewportSize({ width: 768, height: 480 });
    await openWeek(page, { size: 100, titles: LONG });
    const before = await spacing(page);
    await page.locator(".calendar-view").focus();
    await page.getByRole("button", { name: "Fullscreen calendar" }).click();
    await expect(page.locator(".calendar-view--fullscreen .event-item").first()).toBeVisible();
    expect(await spacing(page)).toEqual(before);
    expect(before).toEqual({ gap: 4, cell: 4, chip: 4 });
  });
});
