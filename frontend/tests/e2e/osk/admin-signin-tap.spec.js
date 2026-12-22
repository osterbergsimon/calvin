/**
 * A tap on the password field must not close the sign-in dialog (calvin-5dg7).
 * The tap focuses the field, the keyboard opens or the dialog changes layout, and
 * the dialog moves before the tap's click arrives, so the click lands outside it.
 *
 * Runs in `osk-chromium` and `osk-webkit`. The backend is mocked by installApiMock.
 */

import { expect, test } from "@playwright/test";
import { installApiMock } from "../phone/fixtures/api-mock.js";

const json = (route, status, body) =>
  route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

async function openDialog(page) {
  await installApiMock(page, {
    auth: { configured: true, authenticated: false },
    overrides: [
      [
        /^\/api\/config$/,
        (route, { method }) =>
          method === "POST"
            ? json(route, 401, { detail: { code: "admin_required", message: "Admin required." } })
            : false,
      ],
      [/^\/api\/auth\/login$/, route => route.abort("connectionrefused")],
    ],
  });
  await page.goto("/?kiosk=hallway");
  await page.waitForLoadState("networkidle");
  return reopen(page);
}

async function reopen(page) {
  await page.getByRole("button", { name: "More controls" }).click();
  await page.getByRole("menuitem", { name: /Lock layout|Unlock layout/ }).click();
  const dialog = page.getByRole("dialog", { name: "Sign in to continue" });
  await expect(dialog).toBeVisible();
  return dialog;
}

/** Tap the field at a fraction of its width, then give a closing click time to act. */
async function tapField(page, fraction = 0.5) {
  const field = page.locator("#admin-signin-dialog-password");
  const box = await field.boundingBox();
  await page.touchscreen.tap(box.x + box.width * fraction, box.y + box.height / 2);
  await expect(page.locator(".osk.osk--shown")).toBeVisible();
  await page.waitForTimeout(500);
}

test.describe("800x480 touch screen", () => {
  test.use({ viewport: { width: 800, height: 480 }, hasTouch: true });

  test("after no answer, a tap on the middle of the field keeps the dialog open", async ({
    page,
  }) => {
    const dialog = await openDialog(page);
    const field = page.locator("#admin-signin-dialog-password");
    await tapField(page);
    await field.fill("not-the-password");
    await field.press("Enter");
    await expect(dialog.getByText("Couldn't reach Calvin.")).toBeVisible();
    await expect(page.locator(".osk.osk--shown")).toHaveCount(0);
    await page.waitForTimeout(500);

    await tapField(page);
    await expect(dialog).toBeVisible();
  });

  test("a tap outside still closes it", async ({ page }) => {
    const dialog = await openDialog(page);
    await page.touchscreen.tap(8, 8);
    await expect(dialog).toBeHidden();
  });

  test("Escape still closes it", async ({ page }) => {
    const dialog = await openDialog(page);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
  });
});

test.describe("1280x800 touch screen", () => {
  test.use({ viewport: { width: 1280, height: 800 }, hasTouch: true });

  test("a tap on the field keeps the dialog open the second time it opens", async ({ page }) => {
    let dialog = await openDialog(page);
    await tapField(page, 0.2);
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Close" }).first().click();
    await expect(dialog).toBeHidden();

    dialog = await reopen(page);
    await page.waitForTimeout(500);
    await tapField(page, 0.2);
    await expect(dialog).toBeVisible();
  });
});
