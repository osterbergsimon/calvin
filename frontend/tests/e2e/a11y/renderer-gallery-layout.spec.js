/**
 * CLV-517: the dev renderer gallery must fit a phone screen.
 *
 * At 390px it kept its 2rem desktop gutter and two-column grid, so the
 * statusbar strip made the page 400px wide and the page scrolled 10px
 * sideways (doctrine §4.8: phone is one column, a 16px gutter, never a
 * horizontal page scroll).
 */
import { expect, test } from "@playwright/test";
import { PHONE } from "./fixtures/viewports.js";

test.describe("phone: renderer gallery layout", () => {
  test.use({ viewport: PHONE });

  test("the page fits 390px with no horizontal scroll", async ({ page }) => {
    await page.goto("/renderer-gallery.html?theme=light");
    await expect(page.locator(".gallery").first()).toBeVisible();

    const overflow = await page.evaluate(() => {
      const root = document.documentElement;
      return {
        document: root.scrollWidth - root.clientWidth,
        body: document.body.scrollWidth - root.clientWidth,
      };
    });

    expect(overflow.document, "document scrolls sideways").toBeLessThanOrEqual(0);
    expect(overflow.body, "body scrolls sideways").toBeLessThanOrEqual(0);
  });
});
