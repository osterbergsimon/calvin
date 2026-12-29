/**
 * calvin-6apt: in forced colours the selected view segment showed no label.
 * Left to the browser's adjustment, Chromium lays a plate in the page's Canvas
 * colour behind text on any fill that is not Canvas, and the label (painted in
 * the fill's own text colour) sat on a plate the same colour as itself: black on
 * black in the dark palette, white on white in the light one. Computed styles
 * cannot show a plate, so this reads the painted pixels: the corner of the
 * label's box must be the fill, not the plate.
 */

import { expect } from "@playwright/test";
import { test } from "./phone/fixtures/phone-audit.js";
import { installApiMock } from "./phone/fixtures/api-mock.js";
import { gotoDashboard } from "./phone/fixtures/navigation.js";

// Chromium reports forced-colour system colours as plain rgb()/rgba() strings.
const channels = css => (css.match(/[\d.]+/g) || []).map(Number);
const luminance = ([r, g, b]) => {
  const lin = [r, g, b].map(v => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
};
const contrast = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

for (const colorScheme of ["light", "dark"]) {
  test.describe(`calendar view selector in forced colours, ${colorScheme}`, () => {
    test.use({ viewport: { width: 1280, height: 800 } });
    // The plate is Chromium's forced-colours painting; WebKit's differs. The
    // gallery's visual baselines are Chromium-only (frontend/playwright.config.js).
    test.skip(({ browserName }) => browserName !== "chromium", "Chromium forced-colours painting");

    test("every selected segment keeps a readable label", async ({ page }) => {
      await page.emulateMedia({ forcedColors: "active", colorScheme });
      await installApiMock(page, {});
      await gotoDashboard(page);
      const switcher = page.locator(".calendar-header__view-switch").first();
      await expect(switcher.locator(".seg__btn")).toHaveCount(3);

      for (const name of ["Week", "Day", "Month"]) {
        await switcher.getByRole("radio", { name }).click();
        const selected = switcher.locator('.seg__btn[aria-checked="true"]');
        await expect(selected).toHaveText(name);
        const paint = await selected.evaluate(el => {
          const style = getComputedStyle(el);
          const range = document.createRange();
          range.selectNodeContents(el);
          const text = range.getBoundingClientRect();
          const box = el.getBoundingClientRect();
          return {
            color: style.color,
            background: style.backgroundColor,
            // The label's box, relative to the segment's own screenshot.
            labelCorner: [Math.ceil(text.left - box.left) + 1, Math.ceil(text.top - box.top) + 1],
          };
        });
        expect(paint.background, `${name}: the fill is opaque`).toMatch(/^rgb\(/);
        expect(
          contrast(channels(paint.color), channels(paint.background)),
          `${name}: label ${paint.color} on ${paint.background}`
        ).toBeGreaterThanOrEqual(4.5);

        // A plate behind the label shows as a different colour at its corner
        // than at the segment's own (the rounded corner is skipped).
        const shot = (await selected.screenshot()).toString("base64");
        const [fill, corner] = await page.evaluate(
          async ([png, [x, y]]) => {
            const bitmap = await createImageBitmap(
              await (await fetch(`data:image/png;base64,${png}`)).blob()
            );
            const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
            const ctx = canvas.getContext("2d");
            ctx.drawImage(bitmap, 0, 0);
            const at = (px, py) => Array.from(ctx.getImageData(px, py, 1, 1).data);
            return [at(Math.floor(bitmap.width / 2), 2), at(x, y)];
          },
          [shot, paint.labelCorner]
        );
        expect(corner, `${name}: the label sits on the fill, not on a plate`).toEqual(fill);
      }
    });
  });
}
