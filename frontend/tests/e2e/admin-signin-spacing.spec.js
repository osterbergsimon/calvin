/**
 * calvin-bi4f: the admin sign-in dialog's action buttons must not sit flush
 * with the dialog's bottom edge, at any size the dialog is shown at.
 *
 * Reads the gallery's fixed-data dialog (`?section=auth`), so no backend is
 * involved.
 */

import { test, expect } from "@playwright/test";

const SIZES = [
  { name: "phone", width: 390, height: 844 },
  { name: "wall panel", width: 800, height: 480 },
  { name: "desktop", width: 1280, height: 800 },
];

for (const state of ["dialog", "dialog-setup"]) {
  for (const size of SIZES) {
    test(`${state} at ${size.name} keeps its buttons off the bottom edge`, async ({ page }) => {
      await page.setViewportSize({ width: size.width, height: size.height });
      await page.goto(`/ui-gallery.html?section=auth&state=${state}`);
      const dialog = page.locator("[role=dialog]");
      await expect(dialog).toBeVisible();

      const { room, overflowX, within } = await dialog.evaluate(el => {
        const box = el.getBoundingClientRect();
        const buttons = [...el.querySelectorAll(".admin-signin__actions .btn")];
        const lowest = Math.max(...buttons.map(b => b.getBoundingClientRect().bottom));
        // The dialog scrolls inside itself on a short screen: measure where its
        // content ends, not the visible part.
        const bottomInContent = el.scrollTop + lowest - box.top;
        return {
          room: el.scrollHeight - bottomInContent,
          overflowX: document.documentElement.scrollWidth - window.innerWidth,
          within: box.bottom <= window.innerHeight + 0.5,
        };
      });

      // The dialog's own padding is --gap-5 (20px): the buttons get at least 16px.
      expect(room).toBeGreaterThanOrEqual(16);
      expect(overflowX).toBeLessThanOrEqual(0);
      expect(within).toBe(true);
    });
  }
}
