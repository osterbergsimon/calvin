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

// 320px is the smallest phone: there the statusbar strip's status row has to
// shrink and wrap too, not only the clock.
for (const viewport of [PHONE, { width: 320, height: 568 }]) {
  test.describe(`phone ${viewport.width}px: renderer gallery layout`, () => {
    test.use({ viewport });

    test("the page fits with no horizontal scroll", async ({ page }) => {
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

      // Fonts differ per host, so a strip that only eats into the right gutter
      // here can scroll the page elsewhere: hold it inside both gutters.
      const bars = await page.locator(".gallery__bar").evaluateAll(els =>
        els.map(el => {
          const page = el.closest(".gallery");
          const gutter = parseFloat(getComputedStyle(page).paddingRight);
          return el.getBoundingClientRect().right - (page.getBoundingClientRect().right - gutter);
        })
      );
      expect(Math.max(...bars), "a status bar spills into the gutter").toBeLessThanOrEqual(0.5);
    });
  });
}
