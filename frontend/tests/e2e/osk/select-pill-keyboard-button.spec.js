/**
 * calvin-9gjp.1: after Hide, a searchable SelectPill's list stays open. The
 * floating Keyboard button (the way back to the keyboard) must not sit on the
 * list's last row, and tapping it brings the keyboard back without closing the
 * list.
 *
 * Runs in `osk-webkit` and `osk-chromium`, both with touch. The gallery page
 * needs no backend.
 */

import { expect, test } from "@playwright/test";

test.use({ viewport: { width: 800, height: 480 }, hasTouch: true });

const overlap = (a, b) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

const openAndHide = async page => {
  await page.goto("/ui-gallery.html?section=osk-select&at=top");
  const panel = page.locator(".pill__panel");
  await expect(panel).toBeVisible();
  const keyboard = page.locator(".osk.osk--shown");
  await expect(keyboard).toBeVisible();
  await keyboard.locator('.hg-button[data-skbtn="{hide}"]').tap();
  await expect(keyboard).toHaveCount(0);
  const button = page.locator(".osk-open");
  await expect(button).toBeVisible();
  return { panel, button, keyboard };
};

test("after Hide the Keyboard button covers none of the list", async ({ page }) => {
  const { panel, button } = await openAndHide(page);
  await expect(panel).toBeVisible();
  // Let the placement settle after the keyboard went away.
  await page.waitForTimeout(300);
  const buttonBox = await button.boundingBox();
  const panelBox = await panel.boundingBox();
  expect(overlap(buttonBox, panelBox)).toBe(false);
  // The list's last row (the selected country, Sweden) is fully reachable.
  const last = page.locator(".pill__opt").last();
  await last.scrollIntoViewIfNeeded();
  const lastBox = await last.boundingBox();
  expect(overlap(buttonBox, lastBox)).toBe(false);
});

test("tapping the Keyboard button keeps the list open and brings the keyboard back", async ({
  page,
}) => {
  const { panel, button, keyboard } = await openAndHide(page);
  await button.tap();
  await expect(keyboard).toBeVisible();
  await expect(panel).toBeVisible();
  await expect(page.locator(".pill__search-input")).toBeFocused();
});
