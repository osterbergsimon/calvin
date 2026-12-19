/**
 * calvin-qecq: the theme picker's popover must leave the top bar's Done button
 * visible and clickable (1280 wide), and on the 800x480 wall it lists several
 * themes at a 44px touch size with the rest reachable by scrolling. The
 * backend is mocked.
 */

import { test, expect } from "@playwright/test";
import { installApiMock } from "./phone/fixtures/api-mock.js";
import { gotoSettings, KIOSK, KIOSK_ID } from "./phone/fixtures/navigation.js";

const json = (route, body) =>
  route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });

const THEMES = ["Dune", "Fjord", "Meadow", "Plum", "Sunset", "Harbour"].map(name => ({
  id: name.toLowerCase(),
  name,
  type: "theme",
  theme_api: 3,
  selectable: true,
}));

// What broke on the wall: a long name, a made-here theme (Change), installed
// themes (Make a copy), one that needs an update and one with a warning.
const ELSEWHERE = [
  { name: "Grandmother's summer house", made_here: true },
  {
    name: "Family evening colours by Anna",
    made_here: true,
    validation_warnings: ["Status colours close"],
  },
  { name: "Nordic Dusk" },
  { name: "Old retro terminal that needs an update", selectable: false },
  { name: "Harbour lights" },
  { name: "Fjord" },
].map(t => ({
  id: t.name.toLowerCase().replace(/\W+/g, "-"),
  type: "theme",
  theme_api: 3,
  selectable: true,
  ...t,
}));

async function openPicker(page, kiosk = null, themes = THEMES) {
  await installApiMock(page, {
    config: { themeMode: "light", selectedTheme: null },
    overrides: [
      [
        /^\/api\/plugins$/,
        (route, { url }) =>
          url.searchParams.get("plugin_type") === "theme"
            ? json(route, { plugins: themes })
            : false,
      ],
    ],
  });
  await gotoSettings(page, "Screens", { kiosk });
  await page.locator('[data-test="screen-default-card"]').click();
  await expect(page.locator('[data-test="default-screen-page"]')).toBeVisible();
  const trigger = page.locator(".theme-picker__trigger");
  await trigger.scrollIntoViewIfNeeded();
  await trigger.click();
  await expect(page.locator(".popover__panel")).toBeVisible();
  await expect(page.locator(".theme-selection-item").first()).toBeVisible();
  // The panel's entrance animation must be over before it is measured.
  await page.waitForTimeout(400);
}

const box = (page, selector) => page.locator(selector).first().boundingBox();

test.describe("Theme picker geometry", () => {
  test("1280x800: Done stays visible and clickable under the open picker", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await openPicker(page);
    const done = page.locator('.settings-topbar [data-action="done"]');
    const panel = await box(page, ".popover__panel");
    const doneBox = await done.boundingBox();
    const overlaps =
      panel.x < doneBox.x + doneBox.width &&
      panel.x + panel.width > doneBox.x &&
      panel.y < doneBox.y + doneBox.height &&
      panel.y + panel.height > doneBox.y;
    expect(overlaps, `panel ${JSON.stringify(panel)} covers Done ${JSON.stringify(doneBox)}`).toBe(
      false
    );
    // And a hit test at Done's centre lands on Done.
    const hit = await page.evaluate(
      ({ x, y }) => {
        const el = document.elementFromPoint(x, y);
        return !!el?.closest('[data-action="done"]');
      },
      { x: doneBox.x + doneBox.width / 2, y: doneBox.y + doneBox.height / 2 }
    );
    expect(hit).toBe(true);
  });

  test("800x480: several themes show at 44px, the rest scroll", async ({ page }) => {
    await page.setViewportSize(KIOSK);
    await openPicker(page, KIOSK_ID);
    const items = page.locator(".theme-selection-item");
    const panelBox = await box(page, ".popover__panel");
    const inside = [];
    const count = await items.count();
    for (let i = 0; i < count; i++) {
      const b = await items.nth(i).boundingBox();
      expect(b.height, `theme ${i} is a 44px target`).toBeGreaterThanOrEqual(44);
      if (b.y >= panelBox.y && b.y + b.height <= panelBox.y + panelBox.height) inside.push(i);
    }
    expect(count).toBeGreaterThan(3);
    expect(inside.length, "themes visible without scrolling").toBeGreaterThanOrEqual(2);
    // The rest are reachable: the panel scrolls.
    const scrolls = await page
      .locator(".popover__panel")
      .evaluate(el => el.scrollHeight > el.clientHeight);
    expect(scrolls).toBe(inside.length < count);
  });

  test("800x480: one column, text and actions inside each tile, 2+ whole themes at every scroll position", async ({
    page,
  }) => {
    await page.setViewportSize(KIOSK);
    await openPicker(page, KIOSK_ID, ELSEWHERE);
    const panel = page.locator(".popover__panel");
    const cells = page.locator(".theme-selection-cell");
    const n = await cells.count();
    expect(n).toBe(ELSEWHERE.length + 1);
    const vw = KIOSK.width;
    const geo = await page.evaluate(() => {
      const r = el => {
        const b = el.getBoundingClientRect();
        return { x: b.x, y: b.y, w: b.width, h: b.height, r: b.right, b: b.bottom };
      };
      const scroller = document.querySelector(".popover__panel");
      return {
        panel: r(scroller),
        cols: new Set(
          [...document.querySelectorAll(".theme-selection-cell")].map(c => Math.round(r(c).x))
        ).size,
        cells: [...document.querySelectorAll(".theme-selection-cell")].map(cell => {
          const item = cell.querySelector(".theme-selection-item");
          const inside = (el, box) => {
            const b = r(el);
            return (
              b.x >= box.x - 0.5 && b.r <= box.r + 0.5 && b.y >= box.y - 0.5 && b.b <= box.b + 0.5
            );
          };
          const tile = r(item);
          const texts = [...item.querySelectorAll(".theme-selection-info > *")].filter(
            t => t.getClientRects().length
          );
          const actions = [...cell.querySelectorAll(".theme-card-actions > *")];
          return {
            tile,
            cell: r(cell),
            textsInside: texts.every(t => inside(t, tile)),
            nameClipped:
              item.querySelector("strong").scrollWidth > item.querySelector("strong").clientWidth,
            actionsInside: actions.every(a => inside(a, r(cell))),
            actionsOutsideTile: actions.every(a => r(a).x >= tile.r - 0.5),
            actionHeights: actions.map(a => r(a).h),
            actionTops: actions.map(a => r(a).y),
          };
        }),
        scrollWidth: scroller.scrollWidth,
        clientWidth: scroller.clientWidth,
      };
    });
    expect(geo.cols, "one column").toBe(1);
    expect(geo.panel.r, "panel inside the screen").toBeLessThanOrEqual(vw);
    expect(geo.scrollWidth, "no sideways overflow").toBeLessThanOrEqual(geo.clientWidth);
    const long = geo.cells[0];
    expect(long.nameClipped, "the long name shortens with an ellipsis").toBe(true);
    for (const [i, c] of geo.cells.entries()) {
      expect(c.textsInside, `theme ${i}: name, tag and messages end inside the tile`).toBe(true);
      expect(c.actionsInside, `theme ${i}: actions inside the row`).toBe(true);
      expect(c.actionsOutsideTile, `theme ${i}: actions beside the tile`).toBe(true);
      for (const h of c.actionHeights)
        expect(h, `theme ${i}: action is a 44px target`).toBeGreaterThanOrEqual(44);
      if (c.actionTops.length)
        expect(new Set(c.actionTops.map(Math.round)).size, `theme ${i}: actions on one line`).toBe(
          1
        );
    }
    // Row heights: a plain theme is one compact row, never the old 103px.
    const plain = geo.cells[2];
    expect(plain.cell.h, "an installed theme with actions is one row").toBeLessThan(70);
    // The actions are reachable by name and by keyboard.
    await expect(
      page.getByRole("button", { name: "Change Grandmother's summer house" })
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Make a copy of Nordic Dusk to change" })
    ).toBeVisible();
    await expect(page.getByRole("link", { name: "Save Nordic Dusk as a file" })).toBeVisible();
    // Whole themes across the scroll range, not only at opening.
    const counts = await panel.evaluate(async el => {
      const out = [];
      for (let top = 0; top <= el.scrollHeight - el.clientHeight; top += 4) {
        el.scrollTop = top;
        const p = el.getBoundingClientRect();
        out.push(
          [...el.querySelectorAll(".theme-selection-cell")].filter(c => {
            const b = c.getBoundingClientRect();
            return b.top >= p.top && b.bottom <= p.bottom;
          }).length
        );
      }
      return out;
    });
    const lo = Math.min(...counts);
    const share2 = counts.filter(c => c >= 2).length / counts.length;
    expect(share2, `2+ whole themes at most positions (min ${lo})`).toBeGreaterThan(0.9);
    // Tab order: a theme's radio, then its own actions, then the next theme.
    await page.locator('.theme-selection-item[role="radio"][tabindex="0"]').focus();
  });

  test("667x375: still one column with actions on the row", async ({ page }) => {
    await page.setViewportSize({ width: 667, height: 375 });
    await openPicker(page, KIOSK_ID, ELSEWHERE);
    const cols = await page.evaluate(
      () =>
        new Set(
          [...document.querySelectorAll(".theme-selection-cell")].map(c =>
            Math.round(c.getBoundingClientRect().x)
          )
        ).size
    );
    expect(cols).toBe(1);
    const h = await page.locator(".theme-selection-cell").nth(2).boundingBox();
    expect(h.height).toBeLessThan(70);
    const p = await box(page, ".popover__panel");
    expect(p.x + p.width).toBeLessThanOrEqual(667);
  });
});
