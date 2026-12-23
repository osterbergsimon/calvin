/**
 * Where the pause controls of the photo slideshow (calvin-b9vq) end up on the
 * real dashboard: the fullscreen buttons clear of the clock bar, and the Paused
 * chip clear of the show-controls corner. Also where the fullscreen photo ends
 * beside the clock bar (calvin-aa1j). Hit-tests and boxes, not visibility.
 *
 * The API is mocked by installApiMock.
 */

import { expect, test } from "@playwright/test";
import { installApiMock, sampleConfig } from "./phone/fixtures/api-mock.js";

const photosOnly = {
  ...sampleConfig.dashboardScreens,
  screens: [
    {
      id: "page-home",
      name: "Home",
      layout: {
        version: 1,
        preset: "single",
        regions: [{ id: "region-1", kind: "photos", instanceIds: [], size: 100 }],
      },
      activeRegionId: "region-1",
    },
  ],
};

const open = async (page, config = {}) => {
  await installApiMock(page, { config: { dashboardScreens: photosOnly, ...config } });
  await page.goto("/");
  await expect(page.locator(".photo-slideshow .photo-image")).toBeVisible();
};

const inStore = (page, id, fn) =>
  page.evaluate(
    ({ id, fn }) => {
      const app = document.querySelector("#app").__vue_app__;
      const store = app.config.globalProperties.$pinia._s.get(id);
      if (fn === "pause") store.togglePaused();
      else store.enterFullscreen("photos");
    },
    { id, fn }
  );

const enterFullscreen = async page => {
  await inStore(page, "mode", "fullscreen");
  await expect(page.locator(".photo-slideshow.fullscreen .photo-image")).toBeVisible();
};

/** What a press at the middle of the button would reach. */
const hitAtCentre = button =>
  button.evaluate(el => {
    const box = el.getBoundingClientRect();
    const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    return el.contains(hit) ? "button" : String(hit?.getAttribute("class"));
  });

const BARS = {
  "bar at the top (default)": {},
  "bar at the bottom": { clockBarPosition: "bottom" },
  "bar on the left": { clockBarMode: "vertical", clockBarPosition: "left" },
  "bar on the right": { clockBarMode: "vertical", clockBarPosition: "right" },
  "controls and bar hidden": { showUI: false },
  "controls hidden, bar shown": { showUI: false, clockBarShowInKiosk: true },
};

for (const [name, config] of Object.entries(BARS)) {
  test(`fullscreen Pause and Close can be pressed: ${name}`, async ({ page }) => {
    await open(page, config);
    await enterFullscreen(page);
    for (const action of ["pause", "exit-fullscreen"]) {
      const button = page.locator(`.photo-slideshow.fullscreen [data-action="${action}"]`);
      await expect.poll(() => hitAtCentre(button), action).toBe("button");
    }
  });
}

// calvin-aa1j: the gap above a bottom bar showed as a page-coloured strip.
for (const viewport of [
  { width: 1280, height: 800 },
  { width: 800, height: 480 },
  { width: 390, height: 844 },
]) {
  for (const scheme of ["light", "dark"]) {
    for (const photoFrame of [false, true]) {
      const view = photoFrame ? "photo frame" : "fullscreen photo";
      test(`the ${view} meets a bottom bar at ${viewport.width}px, ${scheme}`, async ({ page }) => {
        await page.setViewportSize(viewport);
        await open(page, { clockBarPosition: "bottom", themeMode: scheme });
        await expect
          .poll(() => page.evaluate(() => document.documentElement.classList.contains("dark")))
          .toBe(scheme === "dark");
        const cell = page.locator(".dashboard-view-cell");
        const before = await cell.boundingBox();
        await page.evaluate(photoFrame => {
          const app = document.querySelector("#app").__vue_app__;
          app.config.globalProperties.$pinia._s
            .get("mode")
            .enterFullscreen("photos", { photoFrame });
        }, photoFrame);
        const photo = page.locator(".photo-slideshow.fullscreen");
        await expect(photo.locator(".photo-image")).toBeVisible();
        const bar = await page.locator(".clock-bar-horizontal.position-bottom").boundingBox();
        await expect
          .poll(async () => {
            const box = await photo.boundingBox();
            return Math.abs(box.y + box.height - bar.y);
          })
          .toBeLessThan(0.5);
        expect(await cell.boundingBox(), "the screens keep their box").toEqual(before);
      });
    }
  }
}

const overlap = (a, b) =>
  Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) *
  Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));

const VIEWPORTS = [
  { width: 1280, height: 800 },
  { width: 800, height: 480 },
  { width: 390, height: 844 },
];
const CORNERS = ["bottom-left", "bottom-right", "top-left", "top-right"];

for (const viewport of VIEWPORTS) {
  for (const corner of CORNERS) {
    test(`the ${corner} show-controls corner is clear of the chip at ${viewport.width}px`, async ({
      page,
    }) => {
      await page.setViewportSize(viewport);
      await open(page, { showUI: false, hotCornerPosition: corner });
      await inStore(page, "images", "pause");
      const clear = async scope => {
        const chip = page.locator(`${scope} .photo-paused`);
        await expect(chip).toBeVisible();
        const [a, b] = await Promise.all([
          chip.boundingBox(),
          page.locator(".hot-corner").boundingBox(),
        ]);
        expect(overlap(a, b), scope).toBe(0);
      };
      await clear(".photo-slideshow");
      await enterFullscreen(page);
      await clear(".photo-slideshow.fullscreen");
    });
  }
}

test("the chip is set in the interface typeface", async ({ page }) => {
  await open(page);
  await inStore(page, "images", "pause");
  const family = await page
    .locator(".photo-paused")
    .evaluate(el => getComputedStyle(el).fontFamily);
  expect(family).toContain("IBM Plex Sans");
});
