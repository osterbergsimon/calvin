/**
 * CLV-515 — the event detail panel on a 390px phone.
 *
 * The panel is `position: fixed` and carried a 400px `min-width` with a 460px
 * `max-width`. On a 390px viewport that made it wider than the screen (460px,
 * centred at x=-35), cutting off the title, the body and the close button.
 * jsdom has no layout, so only a real browser can measure it; this runs in the
 * phone project (390x844) and then resizes to 1280 to prove the desktop width
 * range survived the fix.
 */

import { expect } from "@playwright/test";
import { test, expectPhoneLayout } from "./fixtures/phone-audit.js";
import { installApiMock } from "./fixtures/api-mock.js";
import { gotoDashboard } from "./fixtures/navigation.js";

/** An event on today, so the month grid has a chip to open. */
const todayEvent = () => {
  const start = new Date();
  start.setHours(9, 0, 0, 0);
  const end = new Date();
  end.setHours(10, 0, 0, 0);
  return {
    id: "evt-clv-515",
    title: "Event detail panel check",
    start: start.toISOString(),
    end: end.toISOString(),
    all_day: false,
    source: "src-family",
    color: "green",
    location: "Kitchen table",
    description: "A short description so the panel renders its full body.",
  };
};

// Meeting links and long compound words have no space to break at.
const LONG_URL = `https://meet.example.com/j/${"a1b2c3d4e5".repeat(6)}`;
const LONG_WORD = "Donaudampfschifffahrtsgesellschaftskapitän";

const installEventApi = (page, event = {}) =>
  installApiMock(page, {
    overrides: [
      [
        /^\/api\/calendar\/events$/,
        route =>
          route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({ events: [{ ...todayEvent(), ...event }] }),
          }),
      ],
    ],
  });

const measurePanel = page =>
  page.evaluate(() => {
    const box = element => {
      const bounds = element.getBoundingClientRect();
      return { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height };
    };
    const panel = document.querySelector(".event-detail-panel");
    return {
      viewport: { width: window.innerWidth, height: window.innerHeight },
      panel: box(panel),
      close: box(panel.querySelector('[aria-label="Close"]')),
    };
  });

test.describe("CLV-515 event detail panel fits a 390px phone", () => {
  test("the panel and its close button stay on screen, and desktop keeps its width", async ({
    page,
    consoleErrors,
  }) => {
    const api = await installEventApi(page);
    await gotoDashboard(page);

    const item = page.locator(".dashboard-view.is-active-screen .timed-event").first();
    await expect(item).toBeVisible();
    await item.click();

    const panel = page.locator(".event-detail-panel");
    await expect(panel).toBeVisible();

    const phone = await measurePanel(page);
    expect(phone.viewport.width).toBe(390);
    // The whole panel, not just its centre: it used to sit at x=-35 with a
    // 460px width, so 70px of it was off a 390px screen.
    expect(phone.panel.x, "panel starts left of the viewport").toBeGreaterThanOrEqual(0);
    expect(phone.panel.x + phone.panel.width, "panel ends past the right edge").toBeLessThanOrEqual(
      phone.viewport.width
    );
    expect(phone.panel.width).toBeLessThanOrEqual(phone.viewport.width);
    // The close button is the way out; it must be fully on screen.
    expect(phone.close.x).toBeGreaterThanOrEqual(0);
    expect(phone.close.x + phone.close.width).toBeLessThanOrEqual(phone.viewport.width);

    await expectPhoneLayout(page, "event detail panel at 390px", {
      scope: ".event-detail-panel",
    });

    // Desktop keeps the drawn range: no wider than 460, no narrower than 400.
    await page.setViewportSize({ width: 1280, height: 720 });
    const desktop = await measurePanel(page);
    expect(desktop.panel.width).toBeGreaterThanOrEqual(400);
    expect(desktop.panel.width).toBeLessThanOrEqual(460);
    expect(desktop.panel.x).toBeGreaterThanOrEqual(0);
    expect(desktop.panel.x + desktop.panel.width).toBeLessThanOrEqual(desktop.viewport.width);

    expect(api.hostActions).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test("long links and long words wrap inside the panel", async ({ page, consoleErrors }) => {
    const api = await installEventApi(page, {
      title: LONG_WORD,
      location: LONG_URL,
      description: `Join here: ${LONG_URL}`,
    });
    await gotoDashboard(page);
    await page.locator(".dashboard-view.is-active-screen .timed-event").first().click();
    await expect(page.locator(".event-detail-panel")).toBeVisible();

    for (const size of [
      { width: 390, height: 844 },
      { width: 1280, height: 720 },
    ]) {
      await page.setViewportSize(size);
      const overflow = await page.evaluate(() =>
        ["body", "title", "where", "desc"].map(part => {
          const element = document.querySelector(`.event-detail__${part}`);
          return { part, excess: element.scrollWidth - element.clientWidth };
        })
      );
      for (const { part, excess } of overflow) {
        expect(excess, `${part} runs off the side at ${size.width}`).toBeLessThanOrEqual(0);
      }
    }

    expect(api.hostActions).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });
});
