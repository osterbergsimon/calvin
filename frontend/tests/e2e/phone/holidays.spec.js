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
});
