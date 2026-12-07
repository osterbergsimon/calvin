/**
 * calvin-phkx (and calvin-d4r1 part 1): card-grid's touch rows, aligned values,
 * narrow-card stack, today mark and failure state, on the real dashboard. Data
 * is served by the API mock; nothing reaches a real server.
 */

import { expect } from "@playwright/test";
import { test } from "./phone/fixtures/phone-audit.js";
import { installApiMock } from "./phone/fixtures/api-mock.js";
import { WIDGETS, widgetOverrides } from "./fixtures/plugin-widgets.js";

const BASE = WIDGETS.mealie.display_schema;
const SCHEMA = {
  ...BASE,
  error_path: "$.error",
  error_text: "Couldn't get the meal plan",
  card: { ...BASE.card, highlight_path: "$.today" },
};

const days = () => {
  const week = WIDGETS.mealie.data().days;
  week[0] = { ...week[0], title: "Today", today: true };
  return week;
};

async function open(page, { size = { width: 1280, height: 800 }, data = { days: days() } } = {}) {
  const widget = widgetOverrides(
    "mealie",
    { data: 0 },
    { display_schema: SCHEMA, data: () => data }
  );
  await page.setViewportSize(size);
  await installApiMock(page, { config: widget.config, overrides: widget.overrides });
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  await expect(page.locator(".card-grid").first()).toBeVisible();
}

const rows = page => page.locator(".card-grid__card").first().locator(".card-grid__row");

test("rows are 44px targets and their values start at one x", async ({ page }) => {
  await open(page, { size: { width: 390, height: 844 } });
  const boxes = await rows(page).evaluateAll(els =>
    els.map(el => ({
      height: el.getBoundingClientRect().height,
      x: Math.round(el.querySelector(".card-grid__item-value").getBoundingClientRect().left),
    }))
  );
  expect(boxes.length).toBeGreaterThan(1);
  for (const box of boxes) expect(box.height).toBeGreaterThanOrEqual(43.9);
  expect(new Set(boxes.map(b => b.x)).size).toBe(1);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  );
  expect(overflow).toBeLessThanOrEqual(0);
});

test("a narrow card puts the label above the value", async ({ page }) => {
  await open(page);
  const row = rows(page).first();
  const label = await row.locator(".card-grid__item-label").boundingBox();
  const value = await row.locator(".card-grid__item-value").boundingBox();
  expect(value.y).toBeGreaterThanOrEqual(label.y + label.height - 1);
});

test("cards keep their own height instead of filling the region", async ({ page }) => {
  await open(page, { size: { width: 1920, height: 1400 } });
  const slack = await page
    .locator(".card-grid__card")
    .first()
    .evaluate(
      card =>
        card.getBoundingClientRect().bottom -
        card.querySelector(".card-grid__item:last-child").getBoundingClientRect().bottom
    );
  expect(slack).toBeLessThan(40);
});

test("today alone wears the mark, in the theme's today tokens", async ({ page }) => {
  await open(page);
  await expect(page.locator(".card-grid__card--today")).toHaveCount(1);
  const mark = await page.locator(".card-grid__card--today").evaluate(el => {
    const probe = document.createElement("div");
    probe.style.borderTop = "2px solid var(--today-edge)";
    document.body.append(probe);
    const edge = getComputedStyle(probe).borderTopColor;
    probe.remove();
    const style = getComputedStyle(el);
    return { width: style.borderTopWidth, colour: style.borderTopColor, edge };
  });
  expect(mark.width).toBe("2px");
  expect(mark.colour).toBe(mark.edge);
});

test("forced colours thicken the today border", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "forced colours are emulated in Chromium only");
  await page.emulateMedia({ forcedColors: "active" });
  await open(page);
  await expect(page.locator(".card-grid__card--today")).toHaveCSS("border-top-width", "4px");
});

test("a failure is one statement without the plugin's message", async ({ page }) => {
  await open(page, { data: { error: "Authentication failed", days: [] } });
  await expect(page.locator("[data-test=card-grid-error]")).toContainText(
    "Couldn't get the meal plan"
  );
  await expect(page.getByText("Authentication failed")).toHaveCount(0);
});

test("a row takes keyboard focus with an inset ring", async ({ page }) => {
  await open(page);
  const row = rows(page).first();
  await row.focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  await expect(row).toBeFocused();
  await expect(row).toHaveCSS("outline-offset", "-2px");
});

test("stale cards still share the full width under the line", async ({ page }) => {
  const data = { error: "x", as_of: "2026-01-05T11:45:00", days: days().slice(0, 2) };
  await open(page, { data });
  await expect(page.locator("[data-test=card-grid-stale]")).toBeVisible();
  const gap = await page.evaluate(() => {
    const body = document.querySelector(".card-grid").getBoundingClientRect();
    const last = [...document.querySelectorAll(".card-grid__card")].at(-1);
    return body.right - last.getBoundingClientRect().right;
  });
  expect(gap).toBeLessThan(20);
});

test("forced colours draw the failure lamp in the system ink", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "forced colours are emulated in Chromium only");
  await page.emulateMedia({ forcedColors: "active" });
  await open(page, { data: { error: "x", days: [] } });
  const [lamp, ink] = await page
    .locator("[data-test=card-grid-error] .card-grid__lamp")
    .evaluate(el => [
      getComputedStyle(el).backgroundColor,
      getComputedStyle(el.parentElement).color,
    ]);
  expect(lamp).toBe(ink);
});
