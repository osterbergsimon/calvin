/**
 * calvin-qecq: the theme picker's popover must leave the top bar's Done button
 * visible and clickable (1280 wide), and on the 800x480 wall it lists several
 * themes at a 44px touch size with the rest reachable by scrolling. The
 * backend is mocked.
 */

import { test, expect } from "@playwright/test";
import { installApiMock } from "./phone/fixtures/api-mock.js";
import { gotoSettings, KIOSK, KIOSK_ID } from "./phone/fixtures/navigation.js";

// calvin-rxr3: a theme, its copy and its siblings differ only at the name's end.
const UNBROKEN = "Supercalifragilisticexpialidocioustheme".padEnd(42, "x");
const palette = focus => ({
  "bg-0": "#e0edd9",
  "bg-1": "#eef6ea",
  "bg-2": "#f7fbf5",
  line: "#c7dbc0",
  ink: "#1f3322",
  "ink-3": "#5a6e5a",
  focus,
  "focus-ink": "#ffffff",
  ok: "#1f8a6e",
  "ok-text": "#1f755c",
});
const NAMED = [
  { name: "Grandmother's summer house", made_here: true },
  { name: "Grandmother's summer house copy", made_here: true, variables: palette("#a3216b") },
  {
    name: "Family evening colours by Anna",
    made_here: true,
    validation_warnings: ["Status colours close"],
  },
  { name: "Nordic Dusk" },
  { name: "Nordic Dusk light" },
  { name: "Nordic Dusk high contrast", validation_warnings: ["Status colours close"] },
  { name: "Retro terminal that needs an update", selectable: false },
  { name: UNBROKEN },
].map((t, i) => ({
  id: `named-${i}`,
  type: "theme",
  theme_api: 3,
  selectable: true,
  variables: palette("#50832c"),
  ...t,
}));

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

async function openPicker(page, kiosk = null, themes = THEMES, selectedTheme = null) {
  await installApiMock(page, {
    config: { themeMode: "light", selectedTheme },
    overrides: [
      [
        /^\/api\/plugins$/,
        (route, { url }) =>
          url.searchParams.get("plugin_type") === "theme"
            ? json(route, { plugins: themes })
            : false,
      ],
      [
        /^\/api\/plugins\/named-\d+$/,
        (route, { path }) => json(route, themes.find(t => path.endsWith(`/${t.id}`)) ?? {}),
      ],
    ],
  });
  await gotoSettings(page, "Screens", { kiosk });
  await page.locator('[data-test="screen-default-card"]').click();
  await expect(page.locator('[data-test="default-screen-page"]')).toBeVisible();
  // The phone layout opens one section of the screen at a time.
  if ((await page.locator(".category-rail").count()) === 0)
    await page.getByRole("link", { name: "Look" }).click();
  const trigger = page.locator(".theme-picker__trigger");
  await trigger.scrollIntoViewIfNeeded();
  await trigger.click();
  await expect(page.locator(".popover__panel")).toBeVisible();
  await expect(page.locator(".theme-selection-item").first()).toBeVisible();
  // The panel's entrance animation must be over before it is measured.
  await page.waitForTimeout(400);
}

// The whole panel is on the screen, whatever side of the trigger it took.
async function expectPanelOnScreen(page) {
  const { width, height } = page.viewportSize();
  const p = await box(page, ".popover__panel");
  const at = `panel ${JSON.stringify(p)} on ${width}x${height}`;
  expect(p.x, at).toBeGreaterThanOrEqual(0);
  expect(p.y, at).toBeGreaterThanOrEqual(0);
  expect(p.x + p.width, at).toBeLessThanOrEqual(width);
  expect(p.y + p.height, at).toBeLessThanOrEqual(height);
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
            actionGap: actions.length > 1 ? r(actions[1]).x - r(actions[0]).r : null,
          };
        }),
        scrollWidth: scroller.scrollWidth,
        clientWidth: scroller.clientWidth,
      };
    });
    expect(geo.cols, "one column").toBe(1);
    expect(geo.panel.r, "panel inside the screen").toBeLessThanOrEqual(vw);
    expect(geo.scrollWidth, "no sideways overflow").toBeLessThanOrEqual(geo.clientWidth);
    expect(geo.cells[0].nameClipped, "the long name wraps, uncut").toBe(false);
    for (const [i, c] of geo.cells.entries()) {
      expect(c.textsInside, `theme ${i}: name, tag and messages end inside the tile`).toBe(true);
      expect(c.actionsInside, `theme ${i}: actions inside the row`).toBe(true);
      expect(c.actionsOutsideTile, `theme ${i}: actions beside the tile`).toBe(true);
      for (const h of c.actionHeights)
        expect(h, `theme ${i}: action is a 44px target`).toBeGreaterThanOrEqual(44);
      if (c.actionGap !== null)
        expect(
          c.actionGap,
          `theme ${i}: a focus ring clears the next action`
        ).toBeGreaterThanOrEqual(8);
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
    expect(lo, "2+ whole themes at every position for this list").toBeGreaterThanOrEqual(2);
    // Only the selected radio is a tab stop, so Tab from it walks the actions
    // of the rows after it (Calvin, selected here, has none of its own).
    await page.locator('.theme-selection-item[role="radio"][tabindex="0"]').focus();
    for (const name of [
      "Make a copy of Nordic Dusk to change",
      "Save Nordic Dusk as a file",
      "Make a copy of Old retro terminal that needs an update to change",
    ]) {
      await page.keyboard.press("Tab");
      await expect(page.locator(":focus")).toHaveAccessibleName(name);
    }
  });

  // calvin-rxr3: the name is what tells two themes apart, so it shows in full.
  for (const { width, height, scale = 1, below } of [
    { width: 800, height: 480 },
    { width: 800, height: 480, scale: 1.15 },
    { width: 640, height: 360 },
    { width: 640, height: 360, scale: 1.15 },
    { width: 620, height: 360 },
    { width: 614, height: 360, below: true },
    // The narrowest screens that could keep the actions on the row: they don't.
    { width: 590, height: 360, scale: 1.15, below: true },
    { width: 568, height: 320, below: true },
    { width: 480, height: 320, below: true },
    { width: 427, height: 267, below: true },
    { width: 390, height: 500, below: true },
    { width: 360, height: 300, below: true },
    { width: 320, height: 256, below: true },
    { width: 320, height: 256, scale: 1.15, below: true },
  ]) {
    test(`${width}x${height} text ${scale}: every name shows in full, no sideways scroll`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height });
      await openPicker(page, width === 800 ? KIOSK_ID : null, NAMED);
      await page.evaluate(
        v => document.documentElement.style.setProperty("--theme-text-scale", v),
        String(scale)
      );
      const geo = await page.locator(".popover__panel").evaluate(panel => ({
        overflow: panel.scrollWidth - panel.clientWidth,
        rows: [...panel.querySelectorAll(".theme-selection-cell")].map(cell => {
          const name = cell.querySelector("strong");
          const tile = cell.querySelector(".theme-selection-item").getBoundingClientRect();
          const action = cell.querySelector(".theme-card-actions");
          const box = action?.getBoundingClientRect();
          return {
            name: name.textContent.trim(),
            cut:
              name.scrollWidth > name.clientWidth + 0.5 ||
              name.scrollHeight > name.clientHeight + 1,
            clamp: getComputedStyle(name).webkitLineClamp,
            nameWidth: name.getBoundingClientRect().width,
            height: cell.getBoundingClientRect().height,
            actionsBelow: box ? box.top >= tile.bottom - 0.5 : null,
          };
        }),
      }));
      await expectPanelOnScreen(page);
      expect(geo.overflow, "no sideways scroll").toBe(0);
      expect(geo.rows).toHaveLength(NAMED.length + 1);
      for (const row of geo.rows) {
        if (row.name === UNBROKEN)
          expect(row.clamp, "a cut unbroken word ends in an ellipsis").toBe("2");
        else expect(row.cut, `"${row.name}" in ${Math.round(row.nameWidth)}px`).toBe(false);
        expect(row.height, `"${row.name}" row height`).toBeLessThan(200);
        if (row.actionsBelow !== null)
          expect(row.actionsBelow, `"${row.name}" actions under the tile`).toBe(!!below);
      }
      const done = page.locator('.settings-topbar [data-action="done"]');
      if (width === 800) await expect(done).toBeInViewport();
    });
  }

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

  test("320x256: opens on the theme in use, and the panel scrolls to its last button", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 256 });
    await openPicker(page, null, NAMED, "named-1");
    await expectPanelOnScreen(page);
    const inPanel = async locator => {
      const [p, b] = await Promise.all([box(page, ".popover__panel"), locator.boundingBox()]);
      return b.y >= p.y && b.y + b.height <= p.y + p.height;
    };
    const inUse = page.locator('[data-theme-id="named-1"]');
    await expect(inUse).toBeFocused();
    expect(await inPanel(inUse.locator("strong")), "the name of the theme in use").toBe(true);
    const last = page.getByRole("button", { name: "Add from a file" });
    await last.focus();
    expect(await inPanel(last), "the last button").toBe(true);
    await expect(last).toBeInViewport({ ratio: 1 });
  });

  for (const { width, height } of [KIOSK, { width: 480, height: 320 }]) {
    test(`${width}x${height}: a copy that differs only in its accent has another preview`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height });
      await openPicker(page, null, NAMED);
      const accents = id =>
        page.locator(`[data-theme-id="${id}"]`).evaluate(tile =>
          [...tile.querySelectorAll(".theme-preview-mode")].map(mode => {
            const b = mode.querySelector(".mini-primary").getBoundingClientRect();
            const card = mode.querySelector(".mini-panel").getBoundingClientRect();
            return {
              colour: getComputedStyle(mode.querySelector(".mini-primary")).backgroundColor,
              big: b.width >= 6 && b.height >= 5,
              onCard: b.left >= card.left && b.right <= card.right && b.bottom <= card.bottom,
            };
          })
        );
      const drawn = colour => ({ colour, big: true, onCard: true });
      expect(await accents("named-0")).toEqual(Array(2).fill(drawn("rgb(80, 131, 44)")));
      expect(await accents("named-1")).toEqual(Array(2).fill(drawn("rgb(163, 33, 107)")));
    });
  }

  test("a hovered theme does not look like the theme in use", async ({ page }) => {
    await page.setViewportSize(KIOSK);
    await openPicker(page, KIOSK_ID, NAMED, "named-0");
    const border = id =>
      page.locator(`[data-theme-id="${id}"]`).evaluate(el => getComputedStyle(el).borderTopColor);
    const rest = await border("named-1");
    await page.locator('[data-theme-id="named-1"]').hover();
    await page.waitForTimeout(400);
    expect(await border("named-1"), "hover shows").not.toBe(rest);
    expect(await border("named-1"), "hover is not selection").not.toBe(await border("named-0"));
  });

  test("forced colours: the theme in use has its own border", async ({ page, browserName }) => {
    test.skip(browserName !== "chromium", "only Chromium draws emulated forced colours");
    await page.emulateMedia({ forcedColors: "active" });
    await page.setViewportSize(KIOSK);
    await openPicker(page, KIOSK_ID, NAMED, "named-0");
    const border = id =>
      page.locator(`[data-theme-id="${id}"]`).evaluate(el => getComputedStyle(el).borderTopColor);
    expect(await border("named-0")).not.toBe(await border("named-1"));
  });

  test("a theme that needs an update says so at full strength", async ({ page }) => {
    await page.setViewportSize(KIOSK);
    await openPicker(page, KIOSK_ID, NAMED);
    const opacities = await page.locator(".theme-selection-error").evaluate(el => {
      const out = [];
      for (let n = el; n && !n.matches(".popover__panel"); n = n.parentElement)
        out.push(getComputedStyle(n).opacity);
      return out;
    });
    expect(new Set(opacities)).toEqual(new Set(["1"]));
  });

  for (const scale of [1, 1.15]) {
    test(`320x256 text ${scale}: the picker's button holds a long theme name`, async ({ page }) => {
      await page.setViewportSize({ width: 320, height: 256 });
      await openPicker(page, null, NAMED, "named-1");
      await page.evaluate(
        v => document.documentElement.style.setProperty("--theme-text-scale", v),
        String(scale)
      );
      const inside = await page.locator(".theme-picker__trigger").evaluate(button => {
        const b = button.getBoundingClientRect();
        return Object.fromEntries(
          ["swatch", "label", "chevron"].map(part => {
            const r = button.querySelector(`.theme-picker__${part}`).getBoundingClientRect();
            return [
              part,
              r.left >= b.left && r.right <= b.right && r.top >= b.top && r.bottom <= b.bottom,
            ];
          })
        );
      });
      expect(inside).toEqual({ swatch: true, label: true, chevron: true });
      const label = page.locator(".theme-picker__label");
      expect(await label.evaluate(el => el.scrollHeight <= el.clientHeight + 1)).toBe(true);
    });
  }
});
