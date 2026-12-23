/**
 * calvin-8p3e: the browser draws its own parts (time pickers, selects,
 * checkboxes, scrollbars) for the mode Calvin shows, whatever the device
 * prefers, and an embedded page or a web component keeps the look it had.
 * Runs in Chromium and WebKit, the kiosk's engine.
 */

import { test, expect } from "@playwright/test";

const NATIVE = [
  'input[type="time"]',
  'input[type="checkbox"]',
  'input[type="radio"]',
  'input[type="range"]',
  'input[type="file"]',
  ".native-gallery__scroll",
];

/** The colours at points of the page ([x, y]), read from a screenshot. */
async function pixels(page, points) {
  const png = (await page.screenshot()).toString("base64");
  return page.evaluate(
    async ({ png, points }) => {
      const image = new Image();
      image.src = `data:image/png;base64,${png}`;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext("2d");
      context.drawImage(image, 0, 0);
      return points.map(([x, y]) => [...context.getImageData(x, y, 1, 1).data].slice(0, 3));
    },
    { png, points }
  );
}

const nearCorner = async locator => {
  const box = await locator.boundingBox();
  return [box.x + box.width - 8, box.y + box.height - 8].map(Math.round);
};
const centre = async locator => {
  const box = await locator.boundingBox();
  return [box.x + box.width / 2, box.y + box.height / 2].map(Math.round);
};

for (const mode of ["light", "dark"]) {
  test.describe(`${mode} on a device that prefers the other`, () => {
    test.use({
      viewport: { width: 1280, height: 900 },
      colorScheme: mode === "dark" ? "light" : "dark",
    });

    test.beforeEach(async ({ page }) => {
      await page.goto(`/ui-gallery.html?section=native-controls&mode=${mode}`);
      await expect(page.locator("native-controls-tile")).toBeVisible();
      await page.waitForLoadState("networkidle");
    });

    test("the browser's own parts are drawn for the mode", async ({ page, browserName }) => {
      for (const selector of NATIVE) {
        await expect(page.locator(selector).first()).toHaveCSS("color-scheme", mode);
      }
      // What is painted, not only what is computed: the file button's face and,
      // in Chromium, an empty checkbox (WebKit on Linux keeps that one white).
      const file = await page.locator('input[type="file"]').boundingBox();
      const points = [[Math.round(file.x + 4), Math.round(file.y + file.height / 2)]];
      if (browserName === "chromium") {
        points.push(await centre(page.locator('input[type="checkbox"]').first()));
      }
      for (const [red] of await pixels(page, points)) {
        if (mode === "dark") expect(red).toBeLessThan(128);
        else expect(red).toBeGreaterThan(200);
      }
    });

    test("an embedded page keeps its own background", async ({ page }) => {
      const surface = mode === "dark" ? [0x15, 0x1c, 0x21] : [0xff, 0xff, 0xff];
      const tile = page.locator("native-controls-tile");
      const seen = await pixels(page, [
        await nearCorner(page.locator('[data-test="embed-transparent"] iframe')),
        await nearCorner(page.locator('[data-test="embed-painted"] iframe')),
        await nearCorner(tile.locator("iframe")),
      ]);
      expect(seen).toEqual([surface, [0xff, 0xf4, 0xd6], surface]);
    });

    test("a web component's half-styled fields stay readable", async ({ page }) => {
      const tile = page.locator("native-controls-tile");
      await expect(tile.locator(".paper")).toHaveCSS("color", "rgb(0, 0, 0)");
      await expect(tile.locator(".ink")).toHaveCSS("background-color", "rgb(255, 255, 255)");
    });

    test("a web component can ask for the mode's own controls", async ({ page }) => {
      // As a plugin's stylesheet does (PLUGIN_FRONTEND_COMPONENTS.md).
      await page.addStyleTag({ content: ".dark native-controls-tile { color-scheme: dark; }" });
      await expect(page.locator("native-controls-tile .paper")).toHaveCSS(
        "color-scheme",
        mode === "dark" ? "dark" : "normal"
      );
    });
  });
}
