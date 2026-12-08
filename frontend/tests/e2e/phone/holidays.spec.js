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
  test("choosing the suggested country saves it", async ({ page, consoleErrors }) => {
    const api = await installApiMock(page, { config: { timezone: "Europe/Stockholm" } });
    await gotoSettings(page);
    await expectSettingsReady(page);
    await selectCategory(page, "Content");
    await openSection(page, "content-calendar-display");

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

  test("a holiday does not make the day header taller", async ({ page }) => {
    await page.setViewportSize(KIOSK);
    const header = page.locator(".calendar-header");
    const day = { mode: "day", rolling: false };
    await page.clock.setFixedTime(NOW);
    await installApiMock(page, { config: holidayConfig(day) });
    await page.goto(`/?kiosk=${KIOSK_ID}`);
    await expect(header).toContainText("December 22");
    const plain = (await header.boundingBox()).height;

    await page.clock.setFixedTime(new Date("2026-12-25T20:00:00Z"));
    await page.reload();
    const name = page.locator(".calendar-header__holiday");
    await expect(name).toHaveAttribute("title", "Christmas Day");
    expect((await header.boundingBox()).height).toBe(plain);
  });

  test("forced colours still mark a holiday number", async ({ page }) => {
    await page.emulateMedia({ forcedColors: "active" });
    await page.setViewportSize(PHONE);
    await openCalendar(page);
    const number = dayNamed(page, "Christmas Day").locator(".day-number");
    await expect(number).toHaveCSS("text-decoration-line", "underline");
  });

  test("the phone day header still shows the name", async ({ page }) => {
    await page.setViewportSize(PHONE);
    await page.clock.setFixedTime(NOW);
    await installApiMock(page, { config: holidayConfig({ mode: "day", rolling: false }) });
    await page.goto("/");
    await page.clock.setFixedTime(new Date("2026-12-25T20:00:00Z"));
    await page.reload();
    const name = page.locator(".calendar-header__holiday");
    await expect(name).toHaveText("· Christmas Day");
    const width = await name.evaluate(el => ({ shown: el.clientWidth, needed: el.scrollWidth }));
    expect(width.shown).toBeGreaterThanOrEqual(width.needed);
    expect(width.needed).toBeGreaterThan(0);
  });
});
