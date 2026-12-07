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

async function open(
  page,
  { size = { width: 1280, height: 800 }, data = { days: days() }, schema = SCHEMA, path = "/" } = {}
) {
  const widget = widgetOverrides(
    "mealie",
    { data: 0 },
    { display_schema: schema, data: () => data }
  );
  await page.setViewportSize(size);
  await installApiMock(page, { config: widget.config, overrides: widget.overrides });
  await page.goto(path);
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

const family = locator => locator.evaluate(el => getComputedStyle(el).fontFamily);

test("the state, stale and empty-day lines are set in the UI face", async ({ page }) => {
  const week = days();
  week[1] = { ...week[1], meals: [] };
  await open(page, { data: { error: "x", as_of: "2026-01-05T11:45:00", days: week } });
  for (const selector of [".card-grid__stale", ".card-grid__none"]) {
    expect(await family(page.locator(selector).first())).toMatch(/^"?IBM Plex Sans"?,/);
  }
});

test("the failure statement is set in the UI face", async ({ page }) => {
  await open(page, { data: { error: "x", days: [] } });
  for (const selector of [".card-grid__state-title", ".card-grid__state-help"]) {
    expect(await family(page.locator(selector))).toMatch(/^"?IBM Plex Sans"?,/);
  }
});

test("a day name stays whole in a side card beside the calendar", async ({ page }) => {
  const week = days();
  week[0] = { ...week[0], title: "Wednesday" };
  const widget = widgetOverrides(
    "mealie",
    { data: 0 },
    { display_schema: SCHEMA, data: () => ({ days: week }) }
  );
  const { layout } = widget.config.dashboardScreens.screens[0];
  layout.preset = "split";
  layout.regions = [
    { id: "region-0", kind: "calendar", size: 60 },
    { ...layout.regions[0], size: 40 },
  ];
  await page.setViewportSize({ width: 390, height: 844 });
  await installApiMock(page, { config: widget.config, overrides: widget.overrides });
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  const card = page.locator(".card-grid__card").first();
  await expect(card).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  expect((await card.boundingBox()).width).toBeLessThan(140);
  const lines = await card.evaluate(el => {
    const range = document.createRange();
    range.selectNodeContents(el.querySelector(".card-grid__name"));
    return range.getClientRects().length;
  });
  expect(lines).toBe(1);
});

test("the stale lamp sits on the first line of a wrapped message", async ({ page }) => {
  await open(page, {
    size: { width: 390, height: 844 },
    schema: { ...SCHEMA, stale_text: "Couldn't update the meal plan from the kitchen" },
    data: { error: "x", as_of: "2026-01-05T11:45:00", days: days() },
  });
  const { offset, height, line } = await page.locator(".card-grid__stale").evaluate(el => {
    const lamp = el.querySelector(".card-grid__lamp").getBoundingClientRect();
    const box = el.getBoundingClientRect();
    return {
      offset: lamp.top + lamp.height / 2 - box.top,
      height: box.height,
      line: parseFloat(getComputedStyle(el).lineHeight),
    };
  });
  expect(height).toBeGreaterThan(line * 1.5);
  expect(Math.abs(offset - line / 2)).toBeLessThanOrEqual(2);
});

// 800x480 is the wall kiosk only with ?kiosk=; without it, it is a phone on its side.
for (const [size, columns, path] of [
  [{ width: 1280, height: 800 }, 7, "/"],
  [{ width: 800, height: 480 }, 4, "/?kiosk=wall"],
]) {
  test(`the default card size keeps the plugin's columns at ${size.width}px`, async ({ page }) => {
    await open(page, { size, path, schema: { ...SCHEMA, layout: { columns: "auto-fit-160" } } });
    const lefts = await page
      .locator(".card-grid__card")
      .evaluateAll(els => els.map(el => Math.round(el.getBoundingClientRect().left)));
    expect(new Set(lefts).size).toBe(columns);
  });
}

for (const colorScheme of ["light", "dark"]) {
  test(`the month view's today cell wears the today tint (${colorScheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await page.setViewportSize({ width: 1280, height: 800 });
    await installApiMock(page, {});
    await page.goto("/");
    const cell = page.locator(".calendar-weeks .calendar-day.today");
    await expect(cell).toBeVisible();
    const [actual, tint] = await cell.evaluate(el => {
      const probe = document.createElement("div");
      probe.style.background = "var(--today-tint)";
      document.body.append(probe);
      const expected = getComputedStyle(probe).backgroundColor;
      probe.remove();
      return [getComputedStyle(el).backgroundColor, expected];
    });
    expect(actual).toBe(tint);
  });
}
