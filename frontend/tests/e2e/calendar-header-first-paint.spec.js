/**
 * calvin-4cwc: the calendar header's first paint is its final one. Holding the
 * view selector until a deferred measurement painted a header without it, then
 * the nav buttons moved and, in a narrow region, the grid jumped down.
 */

import { expect } from "@playwright/test";
import { test } from "./phone/fixtures/phone-audit.js";
import { installApiMock } from "./phone/fixtures/api-mock.js";
import { gotoDashboard, KIOSK, KIOSK_ID, PHONE } from "./phone/fixtures/navigation.js";

const THREE_REGIONS = {
  dashboardScreens: {
    version: 2,
    activeScreenId: "narrow",
    screens: [
      {
        id: "narrow",
        name: "Narrow",
        layout: {
          version: 1,
          preset: "split_three",
          regions: [
            { id: "region-1", kind: "calendar", instanceIds: [], size: 40 },
            { id: "region-2", kind: "photos", instanceIds: [], size: 30 },
            { id: "region-3", kind: "service", instanceIds: ["svc-recipes"], size: 30 },
          ],
        },
        activeRegionId: "region-2",
      },
    ],
  },
  availableScreens: ["narrow"],
  defaultScreenId: "narrow",
};

// Records the header as each frame paints it: a task posted from
// requestAnimationFrame runs right after that frame's rendering.
const recordPaintedHeaders = () => {
  window.__headerPaints = [];
  window.__loopErrors = [];
  window.addEventListener("error", event => {
    if (/ResizeObserver loop/.test(event.message)) window.__loopErrors.push(event.message);
  });
  const channel = new MessageChannel();
  const next = () => requestAnimationFrame(() => channel.port2.postMessage(null));
  channel.port1.onmessage = () => {
    const header = document.querySelector(".calendar-header");
    const grid = document.querySelector(".calendar-grid");
    if (header && grid && header.getBoundingClientRect().width > 0) {
      const selector = header.querySelector(".calendar-header__view-switch");
      const paint = JSON.stringify({
        selector: !selector ? "none" : selector.querySelector(".seg__btn") ? "segments" : "pill",
        headerHeight: Math.round(header.getBoundingClientRect().height),
        gridTop: Math.round(grid.getBoundingClientRect().top),
      });
      if (window.__headerPaints.at(-1) !== paint) window.__headerPaints.push(paint);
    }
    next();
  };
  next();
};

const SCREENS = [
  { name: "phone", viewport: PHONE, kiosk: null },
  { name: "800x480 kiosk", viewport: KIOSK, kiosk: KIOSK_ID },
  { name: "desktop", viewport: { width: 1280, height: 800 }, kiosk: null },
];
const LAYOUTS = [
  { name: "default", config: {} },
  { name: "three regions", config: THREE_REGIONS },
];

for (const screen of SCREENS) {
  for (const layout of LAYOUTS) {
    test.describe(`calendar header first paint, ${screen.name}, ${layout.name}`, () => {
      test.use({ viewport: screen.viewport });

      test("paints one header, view selector included", async ({ page, consoleErrors }) => {
        await page.addInitScript(recordPaintedHeaders);
        const api = await installApiMock(page, { config: layout.config });
        if (screen.kiosk) {
          await page.goto(`/?kiosk=${screen.kiosk}`);
          await page.waitForLoadState("networkidle");
        } else {
          await gotoDashboard(page);
        }
        await expect(page.locator(".calendar-header__view-switch").first()).toBeAttached();
        // Two more frames, so a late change would be on the record.
        await page.evaluate(
          () => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))
        );

        const paints = await page.evaluate(() => window.__headerPaints);
        expect(paints).toHaveLength(1);
        expect(JSON.parse(paints[0]).selector).not.toBe("none");
        expect(await page.evaluate(() => window.__loopErrors)).toEqual([]);
        expect(api.hostActions).toEqual([]);
        expect(consoleErrors).toEqual([]);
      });
    });
  }
}
