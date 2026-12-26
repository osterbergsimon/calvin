/**
 * calvin-twpa: "Put it on a page" fills the region on the page in view only.
 * The gallery's two pages come from one preset, so their region ids repeat.
 */

import { expect } from "@playwright/test";
import { test } from "./phone/fixtures/phone-audit.js";
import { KIOSK, PHONE } from "./phone/fixtures/navigation.js";

const DESKTOP = { width: 1280, height: 800 };

for (const [name, viewport] of Object.entries({ phone: PHONE, kiosk: KIOSK, desktop: DESKTOP })) {
  test.describe(`${name}: place a source`, () => {
    test.use({ viewport });

    test("asks about and fills the page in view, not its twin", async ({ page, consoleErrors }) => {
      await page.goto("/ui-gallery.html?section=place-source");
      const editor = page.locator(".sre-root");
      const names = editor.locator(".sre-region-name");
      await expect(editor.locator('[data-test="place-banner"]')).toContainText("Bus times");
      await expect(names).toHaveText(["Shopping list", "Photos"]);

      // Both pages have a region-1; the confirm names this page's content.
      await editor.locator('[data-region-id="region-1"]').focus();
      await page.keyboard.press("Enter");
      await expect(page.getByText("Replace Shopping list with Bus times?")).toBeVisible();
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth
      );
      expect(overflow).toBeLessThanOrEqual(0);
      await page.locator('[data-test="confirm-cancel"]').click();

      // Both have a region-2; only this page's becomes the app.
      await editor.locator('[data-region-id="region-2"]').click();
      await expect(names).toHaveText(["Shopping list", "Bus times"]);
      await editor.getByRole("tab", { name: "Home" }).click();
      await expect(names).toHaveText(["Recipes", "Calendar"]);
      expect(consoleErrors).toEqual([]);
    });
  });
}
