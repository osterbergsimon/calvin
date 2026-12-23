/**
 * Accessibility audit for the plugin cards and catalog rows that depend on the
 * Calvin version (calvin-nzhd.1): every state passes the axe gate, nothing
 * scrolls sideways, and the Update Calvin link takes keyboard focus.
 */
import { expect } from "@playwright/test";
import { expectAccessible, test } from "./fixtures/axe-audit.js";
import { THEMES, VIEWPORTS } from "./fixtures/viewports.js";

for (const viewport of VIEWPORTS) {
  for (const theme of THEMES) {
    test.describe(`${viewport.name} · ${theme}: plugin compat`, () => {
      test.use({ viewport: viewport.size });

      test("every state is accessible", async ({ page, consoleErrors }, testInfo) => {
        await page.goto(`/ui-gallery.html?section=plugin-compat&theme=${theme}`);
        const gallery = page.locator('[data-test="plugin-compat-gallery"]');
        await expect(gallery).toBeVisible();

        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth
        );
        expect(overflow).toBeLessThanOrEqual(0);

        await expectAccessible(page, testInfo, `${viewport.name}/${theme}: plugin compat`, {
          include: ['[data-test="plugin-compat-gallery"]'],
          colorContrast: true,
        });

        const link = page
          .locator('[data-test="gallery-compat-off"]')
          .getByRole("button", { name: "Update Calvin" });
        await link.focus();
        await expect(link).toBeFocused();

        expect(consoleErrors).toEqual([]);
      });
    });
  }
}
