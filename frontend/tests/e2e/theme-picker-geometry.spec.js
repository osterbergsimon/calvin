/**
 * calvin-qecq: the theme picker's popover must leave the top bar's Done button
 * visible and clickable (1280 wide), and on the 800x480 wall it lists several
 * themes at a 44px touch size with the rest reachable by scrolling. The
 * backend is mocked.
 */

import { test, expect } from "@playwright/test";
import { installApiMock } from "./phone/fixtures/api-mock.js";
import { gotoSettings, KIOSK, KIOSK_ID } from "./phone/fixtures/navigation.js";

const json = (route, body) =>
  route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });

const THEMES = ["Dune", "Fjord", "Meadow", "Plum", "Sunset", "Harbour"].map(name => ({
  id: name.toLowerCase(),
  name,
  type: "theme",
  theme_api: 3,
  selectable: true,
}));

async function openPicker(page, kiosk = null) {
  await installApiMock(page, {
    config: { themeMode: "light", selectedTheme: null },
    overrides: [
      [
        /^\/api\/plugins$/,
        (route, { url }) =>
          url.searchParams.get("plugin_type") === "theme"
            ? json(route, { plugins: THEMES })
            : false,
      ],
    ],
  });
  await gotoSettings(page, "Screens", { kiosk });
  await page.locator('[data-test="screen-default-card"]').click();
  await expect(page.locator('[data-test="default-screen-page"]')).toBeVisible();
  const trigger = page.locator(".theme-picker__trigger");
  await trigger.scrollIntoViewIfNeeded();
  await trigger.click();
  await expect(page.locator(".popover__panel")).toBeVisible();
  await expect(page.locator(".theme-selection-item").first()).toBeVisible();
  // The panel's entrance animation must be over before it is measured.
  await page.waitForTimeout(400);
}

const box = (page, selector) => page.locator(selector).first().boundingBox();

test.describe("Theme picker geometry", () => {
  test("1280x800: Done stays visible and clickable under the open picker", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await openPicker(page);
    const done = page.locator('.settings-topbar [data-action="done"]');
    const panel = await box(page, ".popover__panel");
    const doneBox = await done.boundingBox();
    const overlaps =
      panel.x < doneBox.x + doneBox.width &&
      panel.x + panel.width > doneBox.x &&
      panel.y < doneBox.y + doneBox.height &&
      panel.y + panel.height > doneBox.y;
    expect(overlaps, `panel ${JSON.stringify(panel)} covers Done ${JSON.stringify(doneBox)}`).toBe(
      false
    );
    // And a hit test at Done's centre lands on Done.
    const hit = await page.evaluate(
      ({ x, y }) => {
        const el = document.elementFromPoint(x, y);
        return !!el?.closest('[data-action="done"]');
      },
      { x: doneBox.x + doneBox.width / 2, y: doneBox.y + doneBox.height / 2 }
    );
    expect(hit).toBe(true);
  });

  test("800x480: several themes show at 44px, the rest scroll", async ({ page }) => {
    await page.setViewportSize(KIOSK);
    await openPicker(page, KIOSK_ID);
    const items = page.locator(".theme-selection-item");
    const panelBox = await box(page, ".popover__panel");
    const inside = [];
    const count = await items.count();
    for (let i = 0; i < count; i++) {
      const b = await items.nth(i).boundingBox();
      expect(b.height, `theme ${i} is a 44px target`).toBeGreaterThanOrEqual(44);
      if (b.y >= panelBox.y && b.y + b.height <= panelBox.y + panelBox.height) inside.push(i);
    }
    expect(count).toBeGreaterThan(3);
    expect(inside.length, "themes visible without scrolling").toBeGreaterThanOrEqual(2);
    // The rest are reachable: the panel scrolls.
    const scrolls = await page
      .locator(".popover__panel")
      .evaluate(el => el.scrollHeight > el.clientHeight);
    expect(scrolls).toBe(inside.length < count);
  });
});
