/**
 * calvin-p862: a Popover holding a text field stays open while the on-screen
 * keyboard is used, and still closes on a real outside tap and on Escape.
 *
 * Runs in `osk-webkit` and `osk-chromium`, both with touch. The gallery page
 * needs no backend.
 */

import { expect, test } from "@playwright/test";

test.use({ viewport: { width: 800, height: 480 }, hasTouch: true });

const key = (page, name) =>
  page.locator(`.osk.osk--shown .hg-button[data-skbtn="${name}"]`).first();

const open = async page => {
  await page.goto("/ui-gallery.html?section=osk-popover");
  const panel = page.locator(".popover__panel");
  const field = panel.locator("input:not([type='radio'])");
  await expect(panel).toBeVisible();
  await expect(page.locator(".osk.osk--shown")).toBeVisible();
  await expect(field).toBeFocused();
  return { panel, field };
};

test("typing on the keyboard keeps the popover open", async ({ page }) => {
  const { panel, field } = await open(page);
  await key(page, "{bksp}").tap();
  await expect(panel).toBeVisible();
  await expect(field).toHaveValue("#4caf5");
});

test("Hide keeps the popover open, and the Keyboard button brings the keyboard back", async ({
  page,
}) => {
  const { panel, field } = await open(page);
  await key(page, "{hide}").tap();
  await expect(page.locator(".osk.osk--shown")).toHaveCount(0);
  await expect(panel).toBeVisible();
  await page.locator(".osk-open").tap();
  await expect(page.locator(".osk.osk--shown")).toBeVisible();
  await expect(panel).toBeVisible();
  await expect(field).toBeFocused();
});

test("a tap outside still closes the popover", async ({ page }) => {
  const { panel } = await open(page);
  await page.locator(".osk-popover-gallery__title").tap();
  await expect(panel).toHaveCount(0);
});

test("Escape still closes the popover", async ({ page }) => {
  const { panel } = await open(page);
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
});
