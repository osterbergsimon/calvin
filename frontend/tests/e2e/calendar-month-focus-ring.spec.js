/**
 * CLV-532: in the month view a ribbon or timed row paints its focus ring inside
 * its own box, and a ribbon that borrows room from the strip's gaps for it never
 * moves the strip, the week or its own text. The week strip and the day's list
 * clip, so the box must also stay inside them.
 */
import { expect } from "@playwright/test";
import { test } from "./phone/fixtures/phone-audit.js";
import { installApiMock } from "./phone/fixtures/api-mock.js";
import { gotoDashboard } from "./phone/fixtures/navigation.js";

const at = (offset, hour = 0) => {
  const date = new Date();
  date.setDate(date.getDate() + offset);
  date.setHours(hour, 0, 0, 0);
  return date.toISOString();
};

const EVENTS = [
  { id: "m1", title: "School holiday", start: at(-2), end: at(5), all_day: true, color: "#26844e" },
  { id: "m2", title: "Visit", start: at(-1), end: at(2), all_day: true, color: "#275f86" },
  {
    id: "m3",
    title: "Dentist",
    start: at(0, 10),
    end: at(0, 11),
    all_day: false,
    color: "#275f86",
  },
];

test.describe("month view focus ring", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("a focused ribbon or timed row stays in its clip and moves nothing", async ({ page }) => {
    await installApiMock(page, {});
    await page.route("**/api/calendar/events**", route =>
      route.fulfill({ json: { events: EVENTS } })
    );
    await gotoDashboard(page);

    const ribbons = page.locator(".ribbon");
    await expect(ribbons.nth(1)).toBeVisible();
    const weeks = page.locator(".calendar-weeks");
    const strip = page.locator(".mv-strip").first();
    const size = el => el.evaluate(node => node.getBoundingClientRect().height);
    const restWeeks = await size(weeks);
    const restStrip = await size(strip);

    // The lower of two lanes: the one whose growth lands on its neighbour.
    const ribbon = ribbons.nth(1);
    const title = ribbon.locator(".ribbon-title");
    const restTitle = await title.boundingBox();
    await ribbon.focus();
    await expect(ribbon).toHaveCSS("outline-style", "solid");
    await expect(ribbon).toHaveCSS("outline-offset", "-2px");

    expect(await size(strip), "focus moves the strip").toBeCloseTo(restStrip, 1);
    expect(await size(weeks), "focus moves the week").toBeCloseTo(restWeeks, 1);
    const focusedTitle = await title.boundingBox();
    expect(focusedTitle.x).toBeCloseTo(restTitle.x, 1);
    expect(focusedTitle.y).toBeCloseTo(restTitle.y, 1);

    // The ring is the ribbon's own box, which must stay inside the weeks' clip.
    const inside = async (el, clip) => {
      const box = await el.boundingBox();
      const bounds = await clip.boundingBox();
      return [
        box.x - bounds.x,
        bounds.x + bounds.width - (box.x + box.width),
        box.y - bounds.y,
        bounds.y + bounds.height - (box.y + box.height),
      ];
    };
    for (const gap of await inside(ribbon, weeks)) expect(gap).toBeGreaterThanOrEqual(-0.5);

    const timed = page.locator(".timed-event").first();
    await timed.focus();
    await expect(timed).toHaveCSS("outline-style", "solid");
    for (const gap of await inside(timed, timed.locator(".."))) {
      expect(gap).toBeGreaterThanOrEqual(-0.5);
    }
  });
});
