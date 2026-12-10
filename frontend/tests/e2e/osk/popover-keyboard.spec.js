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

const open = async (page, query = "") => {
  await page.goto(`/ui-gallery.html?section=osk-popover${query}`);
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

test("a panel opened upward shows the focused field whole", async ({ page }) => {
  const { panel, field } = await open(page, "&at=low");
  await expect(panel).toHaveClass(/popover__panel--above/);
  // The field, its focus ring and the picker's padding below it are all inside.
  await expect
    .poll(async () => {
      const [panelBox, fieldBox] = await Promise.all([panel.boundingBox(), field.boundingBox()]);
      return panelBox.y + panelBox.height - (fieldBox.y + fieldBox.height);
    })
    .toBeGreaterThanOrEqual(8);
});

// Reopen as a person does, so the popover has an opener to give focus back to.
const openByTap = async page => {
  const { panel, field } = await open(page);
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await page.locator(".colour-field__trigger").tap();
  // The picker remembers that Custom… is open.
  await field.tap();
  await expect(page.locator(".osk.osk--shown")).toBeVisible();
  return { panel, field };
};

// Nothing is left to type into, so neither is the way back to the keyboard.
for (const [name, closeIt] of [
  ["a tap outside", page => page.locator(".osk-popover-gallery__title").tap()],
  ["Escape", page => page.keyboard.press("Escape")],
]) {
  test(`after ${name} closes the popover no Keyboard button stays`, async ({ page }) => {
    const { panel } = await openByTap(page);
    await closeIt(page);
    await expect(panel).toHaveCount(0);
    await expect(page.locator(".osk.osk--shown")).toHaveCount(0);
    await expect(page.locator(".osk-open")).toHaveCount(0);
  });
}

test("after Hide, closing the popover takes the Keyboard button with it", async ({ page }) => {
  const { panel } = await open(page);
  await key(page, "{hide}").tap();
  await expect(page.locator(".osk-open")).toBeVisible();
  await page.locator(".osk-popover-gallery__title").tap();
  await expect(panel).toHaveCount(0);
  await expect(page.locator(".osk-open")).toHaveCount(0);
});
