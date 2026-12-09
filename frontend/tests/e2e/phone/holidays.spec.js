/**
 * calvin-xlyk — public holidays: choosing a country, and the marked days on the
 * calendar. Mocked backend, a fixed date, and a zone west of Greenwich so a
 * date read as UTC would land a day early.
 */

import { expect } from "@playwright/test";
import { test, expectPhoneLayout } from "./fixtures/phone-audit.js";
import { installApiMock, sampleConfig } from "./fixtures/api-mock.js";
import {
  KIOSK,
  KIOSK_ID,
  PHONE,
  expectSettingsReady,
  gotoSettings,
  openSection,
  selectCategory,
} from "./fixtures/navigation.js";

test.use({ timezoneId: "America/Los_Angeles" });

const NOW = new Date("2026-12-22T20:00:00Z");

const holidayConfig = view => {
  const screens = structuredClone(sampleConfig.dashboardScreens);
  screens.screens[0].layout.regions[0].view = view;
  return { holidaysCountry: "SE", dashboardScreens: screens };
};

async function openCalendar(page, view = { mode: "month", rolling: false }, kiosk = null) {
  await page.clock.setFixedTime(NOW);
  await installApiMock(page, { config: holidayConfig(view) });
  await page.goto(kiosk ? `/?kiosk=${kiosk}` : "/");
  await expect(page.locator(".calendar-day.red-day").first()).toBeVisible();
}

const dayNamed = (page, name) => page.locator(`.calendar-day .day-header[title="${name}"]`);

test.describe("holidays", () => {
  test("only a narrow month cell gives up its bottom padding to a holiday", async ({ page }) => {
    const padding = () =>
      page
        .locator(".calendar-weeks .calendar-day.red-day")
        .first()
        .evaluate(el => getComputedStyle(el).paddingBottom);
    await page.setViewportSize({ width: 1280, height: 800 });
    await openCalendar(page, undefined, KIOSK_ID);
    await expect.poll(padding).toBe("4.8px");
    await page.setViewportSize({ width: 800, height: 480 });
    await expect.poll(padding).toBe("0px");
  });

  test("choosing the suggested country saves it", async ({ page, consoleErrors }) => {
    const api = await installApiMock(page, { config: { timezone: "Europe/Stockholm" } });
    await gotoSettings(page);
    await expectSettingsReady(page);
    await selectCategory(page, "Content");
    await openSection(page, "content-calendar-display");

    await expect(
      page.getByText("Marks holidays and customary days off on the calendar, with their names.")
    ).toBeVisible();
    const holidays = page.getByRole("button", { name: "Holidays: Off" });
    await holidays.click();
    await page.getByRole("option", { name: "Sweden (your time zone)" }).click();
    await expect(page.getByRole("button", { name: "Holidays: Sweden" })).toBeFocused();
    await expect.poll(() => api.configPosts.at(-1)?.holidaysCountry).toBe("SE");
    await expect(page.getByRole("button", { name: /^Region/ })).toHaveCount(0);

    await page.getByRole("button", { name: "Holidays: Sweden" }).click();
    await page.getByRole("option", { name: "Germany" }).click();
    await expect(page.getByRole("button", { name: "Region: Whole country" })).toBeVisible();
    await expectPhoneLayout(page, "holiday settings");
    expect(consoleErrors).toEqual([]);
  });

  test("the phone month marks the number and keeps the name in the title", async ({ page }) => {
    await page.setViewportSize(PHONE);
    await openCalendar(page);
    const christmas = dayNamed(page, "Christmas Day");
    await expect(christmas.locator(".day-number")).toHaveText("25");
    await expect(christmas.locator(".holiday-name")).toBeHidden();
  });

  test("the wall panel month shows the names on their dates", async ({ page }) => {
    await page.setViewportSize(KIOSK);
    await openCalendar(page, undefined, KIOSK_ID);
    const christmas = dayNamed(page, "Christmas Day");
    await expect(christmas.locator(".day-number")).toHaveText("25");
    await expect(christmas.locator(".holiday-name")).toBeVisible();
    await expect(dayNamed(page, "Christmas Eve").locator(".day-number")).toHaveText("24");
  });

  test("the week strip puts the name under the number", async ({ page }) => {
    await page.setViewportSize(KIOSK);
    await openCalendar(page, { mode: "week", rolling: false, days: 7 }, KIOSK_ID);
    const christmas = dayNamed(page, "Christmas Day");
    const number = await christmas.locator(".day-number").boundingBox();
    const name = await christmas.locator(".holiday-name").boundingBox();
    expect(name.y).toBeGreaterThanOrEqual(number.y + number.height - 1);
  });

  test("the phone country list opens inside the screen", async ({ page }) => {
    await page.setViewportSize(PHONE);
    await installApiMock(page, { config: { timezone: "Europe/Stockholm" } });
    await gotoSettings(page);
    await expectSettingsReady(page);
    await selectCategory(page, "Content");
    await openSection(page, "content-calendar-display");
    await page.getByRole("button", { name: "Holidays: Off" }).click();
    await expect(page.getByRole("combobox", { name: "Search countries" })).toBeFocused();
    const box = await page.getByRole("listbox").boundingBox();
    // The popover keeps a 16px margin from the screen edges.
    expect(box.x).toBeGreaterThanOrEqual(16);
    expect(box.x + box.width).toBeLessThanOrEqual(PHONE.width - 16);
  });

  test("the week strip never breaks a name inside a word", async ({ page }) => {
    await page.setViewportSize(KIOSK);
    await openCalendar(page, { mode: "week", rolling: false, days: 7 }, KIOSK_ID);
    const broken = await page.locator(".holiday-name").evaluateAll(names =>
      names.flatMap(el =>
        [...el.textContent.matchAll(/\S+/g)]
          .filter(word => {
            const range = document.createRange();
            range.setStart(el.firstChild, word.index);
            range.setEnd(el.firstChild, word.index + word[0].length);
            // A word on two lines has rects at two heights.
            return new Set([...range.getClientRects()].map(r => Math.round(r.top))).size > 1;
          })
          .map(word => word[0])
      )
    );
    expect(broken).toEqual([]);
  });

  test("the phone week strip leaves the name to the title", async ({ page }) => {
    await page.setViewportSize(PHONE);
    await openCalendar(page, { mode: "week", rolling: false, days: 7 });
    await expect(dayNamed(page, "Christmas Day").locator(".holiday-name")).toBeHidden();
  });

  // 22 December is a plain day; 26 December has Sweden's longest name that week.
  const DAY = { mode: "day", rolling: false };
  const SECOND_DAY = new Date("2026-12-26T20:00:00Z");

  /** Height of both headers on a plain day, then on 26 December. */
  async function dayHeaders(page, url) {
    const heights = async () => ({
      date: (await page.locator(".calendar-header").boundingBox()).height,
      column: (await page.locator(".day-view .day-header").boundingBox()).height,
    });
    await page.clock.setFixedTime(NOW);
    await installApiMock(page, { config: holidayConfig(DAY) });
    await page.goto(url);
    await expect(page.locator(".calendar-header")).toContainText("December 22");
    const plain = await heights();
    await page.clock.setFixedTime(SECOND_DAY);
    await page.reload();
    await expect(page.locator(".calendar-day.red-day")).toBeVisible();
    return { plain, holiday: await heights() };
  }

  /** The name's shown width, and the width its first word needs. */
  const firstWord = locator =>
    locator.evaluate(el => {
      const range = document.createRange();
      range.setStart(el.firstChild, 0);
      range.setEnd(el.firstChild, el.textContent.indexOf(" "));
      return { shown: el.clientWidth, word: range.getBoundingClientRect().width };
    });

  for (const [screen, size, url] of [
    ["wall panel", KIOSK, `/?kiosk=${KIOSK_ID}`],
    ["phone", PHONE, "/"],
  ]) {
    test(`the ${screen} day view shows the name without growing a header`, async ({ page }) => {
      await page.setViewportSize(size);
      const { plain, holiday } = await dayHeaders(page, url);
      const name = page.locator(".day-view .day-header .holiday-name");
      await expect(name).toBeVisible();
      await expect(name).toHaveText("Second Day of Christmas");
      const { shown, word } = await firstWord(name);
      expect(word).toBeGreaterThan(0);
      expect(shown).toBeGreaterThanOrEqual(word);
      expect(holiday).toEqual(plain);
    });
  }

  /** Where each visible month name sits, and whether any of it is cut off. */
  const monthNames = page =>
    page.locator(".calendar-day.red-day .day-header").evaluateAll(headers =>
      headers.map(header => {
        const number = header.querySelector(".day-number").getBoundingClientRect();
        const el = header.querySelector(".holiday-name");
        const name = el.getBoundingClientRect();
        return {
          name: el.textContent,
          under: name.top > number.top + number.height / 2,
          cut: el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight + 1,
        };
      })
    );

  test("the wall panel month puts the name under its number, readable", async ({ page }) => {
    await page.setViewportSize(KIOSK);
    await openCalendar(page, undefined, KIOSK_ID);
    const names = await monthNames(page);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter(n => !n.under)).toEqual([]);
    // Only the longest name of the month may end in an ellipsis.
    const cut = names.filter(n => n.cut && n.name !== "Second Day of Christmas");
    expect(cut).toEqual([]);
  });

  test("a wrapped name leaves the day's first event whole", async ({ page }) => {
    await page.setViewportSize(KIOSK);
    await page.clock.setFixedTime(NOW);
    await installApiMock(page, { config: holidayConfig({ mode: "month", rolling: false }) });
    const events = [24, 25, 26, 31].map(day => ({
      id: String(day),
      title: "Family lunch",
      source: "s",
      start: `2026-12-${day}T10:00:00-08:00`,
      end: `2026-12-${day}T11:00:00-08:00`,
    }));
    await page.route("**/api/calendar/events*", route => route.fulfill({ json: { events } }));
    await page.goto(`/?kiosk=${KIOSK_ID}`);
    const rows = page.locator(".calendar-day.red-day .timed-event");
    await expect(rows).toHaveCount(4);
    const clipped = await rows.evaluateAll(found =>
      found.map(row => {
        const list = row.parentElement.getBoundingClientRect();
        return Math.max(0, Math.round(row.getBoundingClientRect().bottom - list.bottom));
      })
    );
    expect(clipped).toEqual([0, 0, 0, 0]);
  });

  test("a holiday number stays level with the rest of its week", async ({ page }) => {
    await page.setViewportSize(KIOSK);
    await openCalendar(page, undefined, KIOSK_ID);
    const week = page.locator(".week-days", { has: page.locator('[title="Christmas Day"]') });
    const tops = await week
      .locator(".calendar-day:not(.today) .day-number")
      .evaluateAll(numbers => numbers.map(el => Math.round(el.getBoundingClientRect().top)));
    expect(tops.length).toBeGreaterThan(1);
    expect(new Set(tops).size).toBe(1);
  });

  test("a wide month keeps the name beside its number", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await openCalendar(page);
    const names = await monthNames(page);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter(n => n.under)).toEqual([]);
  });

  test("a phone day view's name is no larger than its number", async ({ page }) => {
    await page.setViewportSize(PHONE);
    await page.clock.setFixedTime(new Date("2026-12-26T20:00:00Z"));
    await installApiMock(page, { config: holidayConfig({ mode: "day", rolling: false }) });
    await page.goto("/");
    const size = selector =>
      page
        .locator(`.day-view .day-header ${selector}`)
        .evaluate(el => parseFloat(getComputedStyle(el).fontSize));
    expect(await size(".holiday-name")).toBeLessThanOrEqual(await size(".day-number"));
  });

  test("forced colours still mark a holiday number", async ({ page }) => {
    await page.emulateMedia({ forcedColors: "active" });
    await page.setViewportSize(PHONE);
    await openCalendar(page);
    const number = dayNamed(page, "Christmas Day").locator(".day-number");
    await expect(number).toHaveCSS("text-decoration-line", "underline");
  });
});
