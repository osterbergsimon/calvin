/**
 * calvin-7vkl — the three stacked buttons in the delete-page confirm keep a
 * visible gap on a phone, so a finger that slips does not land on the danger
 * action.
 *
 * The backend is mocked by fixtures/api-mock.js; nothing reaches a real server.
 */

import { expect } from "@playwright/test";
import { test, expectPhoneLayout } from "./fixtures/phone-audit.js";
import { installApiMock } from "./fixtures/api-mock.js";
import {
  PHONE,
  expectSettingsReady,
  gotoSettings,
  openSection,
  selectCategory,
} from "./fixtures/navigation.js";

test.use({ viewport: PHONE, hasTouch: true, isMobile: true });

test("phone: three stacked confirm actions keep at least 8px between each pair", async ({
  page,
  consoleErrors,
}) => {
  const api = await installApiMock(page);
  await gotoSettings(page);
  await expectSettingsReady(page);
  await selectCategory(page, "Screens");
  await page.locator('[data-test="screen-default-card"]').click();
  await openSection(page, "default-pages");
  await page.locator('[data-test="default-edit-pages-btn"]').click();

  const editor = page.locator(".sre-root");
  await expect(editor).toBeVisible();
  // On a phone the inspector is a bottom sheet; open it before using it.
  const showSettings = page.getByRole("button", { name: "Show settings" });
  if ((await showSettings.count()) > 0) await showSettings.click();

  await editor.locator(".ins-actions").getByRole("button", { name: "Delete page" }).click();
  const dialog = page.locator(".dialog:not(.dialog--full)");
  await expect(dialog).toBeVisible();

  const buttons = dialog.locator(".dialog__actions .btn");
  await expect(buttons).toHaveCount(3);
  await expect(buttons.nth(0)).toHaveText("Cancel");
  await expect(buttons.nth(1)).toHaveText("Hide from browsers & new screens");
  await expect(buttons.nth(2)).toHaveText("Delete page");

  const boxes = await buttons.evaluateAll(nodes =>
    nodes.map(node => {
      const rect = node.getBoundingClientRect();
      return { top: rect.top, bottom: rect.bottom };
    })
  );
  for (let i = 1; i < boxes.length; i += 1) {
    const gap = boxes[i].top - boxes[i - 1].bottom;
    expect(gap, `gap above action ${i + 1}`).toBeGreaterThanOrEqual(8);
  }

  await expectPhoneLayout(page, "delete-page confirm", { scope: ".dialog:not(.dialog--full)" });
  expect(api.hostActions).toEqual([]);
  expect(api.unmatched).toEqual([]);
  expect(consoleErrors).toEqual([]);
});
