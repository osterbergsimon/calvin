/**
 * How big a clock bar may get.
 *
 * calvin-p2g5: the side bar is capped, so wide tiles wrap (and scroll) inside
 * it instead of covering the dashboard. calvin-n12y: a top or bottom bar with
 * a large clock stays inside its own box on a phone. Every route is mocked.
 */
import { expect } from "@playwright/test";
import { test } from "./fixtures/phone-audit.js";
import { installApiMock } from "./fixtures/api-mock.js";
import { gotoSettings, expectSettingsReady, selectCategory } from "./fixtures/navigation.js";

const row = (label, value, unit) => ({ label, value, ...(unit ? { unit } : {}) });

const TILES = [
  { id: "sl", items: [row("Tappström", "176·5' · 176·9'")] },
  { id: "yr", items: [row("Yr", "2", "°")] },
  {
    id: "trafik",
    items: [row("Stockholms central", "Pendeltåg 41 · 3 min"), row("Slussen", "Buss 53 · 7 min")],
  },
  {
    id: "energy",
    items: [row("Elpris just nu", "148,2 öre/kWh"), row("Solceller idag", "12,4 kWh")],
  },
];
const CELLS = TILES.reduce((sum, tile) => sum + tile.items.length, 0);

const plugin = tile => ({
  id: tile.id,
  name: tile.id,
  type: "service",
  version: "1.0.0",
  enabled: true,
  description: tile.id,
  instance_config_schema: {},
  display_schema: null,
  statusbar_schema: {
    kind: "status",
    layout: "row",
    data_path: "items",
    item: { label_path: "label", value_path: "value", unit_path: "unit" },
  },
});

const json = (route, body) =>
  route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });

const overrides = (tiles, theme) => [
  [
    /^\/api\/plugins$/,
    async (route, { url }) => {
      if (url.searchParams.get("plugin_type") !== "service") return false;
      await json(route, { plugins: tiles.map(plugin) });
    },
  ],
  [/^\/api\/plugins\/test-shape$/, route => json(route, theme)],
  ...tiles.flatMap(tile => [
    [new RegExp(`^/api/plugins/${tile.id}$`), route => json(route, plugin(tile))],
    [
      new RegExp(`^/api/plugins/${tile.id}/instances$`),
      route =>
        json(route, {
          instances: [
            {
              id: tile.id,
              plugin_id: tile.id,
              name: tile.id,
              enabled: true,
              running: true,
              display_order: 0,
              config: {},
            },
          ],
        }),
    ],
    [new RegExp(`^/api/plugins/${tile.id}/data$`), route => json(route, { items: tile.items })],
  ]),
];

const shapeTheme = ({ scale = 1, font = null }) => ({
  id: "test-shape",
  type: "theme",
  theme_api: 3,
  selectable: true,
  variables: {},
  text_scale: scale,
  ...(font ? { font } : {}),
});

const openDashboard = async (page, { mode, position, design, tiles = TILES, shape = {} }) => {
  await installApiMock(page, {
    overrides: overrides(tiles, shapeTheme(shape)),
    config: {
      clockBarMode: mode,
      clockBarPosition: position,
      clockBarShowInKiosk: true,
      selectedTheme: "test-shape",
      ...(design ? { clockBarDesign: design } : {}),
    },
  });
  await page.goto("/");
  await expect(page.locator(`.clock-bar-${mode}`).first()).toBeVisible();
  if (tiles.length) await expect(page.locator(".status__cell")).toHaveCount(CELLS);
  await expect
    .poll(() => page.evaluate(() => document.documentElement.style.cssText))
    .toContain("--theme-text-scale");
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(400);
};

// Each piece of text must be drawn whole, inside the bar and the screen, once
// whatever scrolls has been scrolled to it; anything scrolled away must sit in a
// box a finger can scroll.
const unreadable = (page, barSelector) =>
  page.evaluate(selector => {
    const bar = document.querySelector(selector);
    const bad = [];
    const walker = document.createTreeWalker(bar, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.data.trim();
      const element = node.parentElement;
      if (!text || !element.getClientRects().length) continue;
      if (element.closest(".sr-only, [role='tooltip']")) continue;
      element.scrollIntoView({ block: "nearest", inline: "nearest" });
      const range = document.createRange();
      range.selectNodeContents(node);
      const boxes = [...range.getClientRects()];
      const clips = [];
      for (let a = element; a && a !== document.body; a = a.parentElement) {
        const style = getComputedStyle(a);
        if (a === bar || style.overflowX !== "visible" || style.overflowY !== "visible") {
          clips.push(a);
        }
        if (a.scrollTop > 0 && !["auto", "scroll"].includes(style.overflowY)) {
          bad.push(`${text}: only a script can scroll to it`);
        }
      }
      for (const box of boxes) {
        const inside = [
          { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight },
          ...clips.map(clip => clip.getBoundingClientRect()),
        ].every(
          frame =>
            box.left >= frame.left - 0.6 &&
            box.right <= frame.right + 0.6 &&
            // Line boxes may stand a hair taller than the glyphs' own frame.
            box.top >= frame.top - 2 &&
            box.bottom <= frame.bottom + 2
        );
        if (!inside) {
          bad.push(`${text}: ${Math.round(box.left)}..${Math.round(box.right)} is cut`);
        }
      }
    }
    return bad;
  }, barSelector);

const SIZES = [
  { width: 390, height: 844 },
  { width: 800, height: 480 },
  { width: 1280, height: 800 },
];
const cap = width => Math.min(width * 0.4, 288);

test.describe("side clock bar with four wide tiles", () => {
  for (const size of SIZES) {
    for (const position of ["left", "right", "between"]) {
      for (const scale of [0.9, 1, 1.15]) {
        test(`${position}, ${size.width}x${size.height}, text ${scale}`, async ({ page }) => {
          await page.setViewportSize(size);
          await openDashboard(page, { mode: "vertical", position, shape: { scale } });
          const bar = page.locator(".clock-bar-vertical");
          expect((await bar.boundingBox()).width).toBeLessThanOrEqual(cap(size.width) + 0.5);
          await expect(page.locator(".status__cell[data-fit-dropped]")).toHaveCount(0);
          expect(await unreadable(page, ".clock-bar-vertical")).toEqual([]);
        });
      }
    }
  }

  test("a finger can scroll to the last tile on the wall panel", async ({ page }) => {
    await page.setViewportSize({ width: 800, height: 480 });
    await openDashboard(page, { mode: "vertical", position: "left", shape: { scale: 1.15 } });
    const last = page.locator(".status__cell").last();
    await expect(last).not.toBeInViewport({ ratio: 1 });
    const box = await page.locator(".clock-bar-vertical .plugin-statusbar-items").boundingBox();
    // Real touch events: CDP's synthesizeScrollGesture moves nothing in CI's
    // headless Chromium, not even a plain scrolling div.
    const cdp = await page.context().newCDPSession(page);
    const touch = (type, y) =>
      cdp.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: y === undefined ? [] : [{ x: box.x + box.width / 2, y }],
      });
    let y = box.y + box.height - 8;
    await touch("touchStart", y);
    while (y > box.y + 8) {
      y -= 12;
      await touch("touchMove", y);
      await page.waitForTimeout(16);
    }
    await touch("touchEnd");
    await expect(last).toBeInViewport({ ratio: 1 });
  });
});

// The issue's sizes: clock 32, date 18.
const LARGE = {
  horizontal: {
    parts: { time: { size: "xl", sizePx: 32 }, date: { size: "l", sizePx: 18 } },
  },
};

test.describe("top and bottom bar with a large clock on a phone", () => {
  for (const position of ["top", "bottom"]) {
    for (const [label, shape] of [
      ["text 0.9", { scale: 0.9 }],
      ["text 1", { scale: 1 }],
      ["text 1.15", { scale: 1.15 }],
      ["Marquee, text 1.15", { scale: 1.15, font: "marquee" }],
    ]) {
      test(`${position}, ${label}`, async ({ page }) => {
        await openDashboard(page, {
          mode: "horizontal",
          position,
          design: LARGE,
          tiles: [],
          shape,
        });
        const bar = page.locator(".clock-bar-horizontal");
        const past = await bar.evaluate(element => {
          const frame = element.getBoundingClientRect();
          return [...element.querySelectorAll("*")]
            .filter(child => {
              const box = child.getBoundingClientRect();
              return box.width && (box.left < frame.left - 0.5 || box.right > frame.right + 0.5);
            })
            .map(child => child.className.toString());
        });
        expect(past).toEqual([]);
        expect(await unreadable(page, ".clock-bar-horizontal")).toEqual([]);
      });
    }
  }
});

test.describe("clock bar editor preview", () => {
  const openEditor = async (page, side) => {
    await installApiMock(page, {
      overrides: overrides(TILES, shapeTheme({ scale: 1.15 })),
      config: { selectedTheme: "test-shape", ...(side ? {} : { clockBarDesign: LARGE }) },
    });
    await gotoSettings(page);
    await expectSettingsReady(page);
    await selectCategory(page, "Dashboard");
    await page.locator('[data-test="edit-clock-bar"]').click();
    const editor = page.locator(".cbe-root");
    await expect(editor).toBeVisible();
    if (side) await editor.getByRole("radio", { name: "Side bar" }).click();
    await expect(editor.locator(".status__cell")).toHaveCount(CELLS);
    await page.waitForTimeout(400);
    return editor;
  };

  test("the side bar is capped as on the dashboard", async ({ page }) => {
    const editor = await openEditor(page, true);
    const share = await editor
      .locator(".clock-bar-vertical")
      .evaluate(bar => bar.offsetWidth / bar.parentElement.clientWidth);
    expect(share).toBeLessThanOrEqual(0.405);
    await expect(editor.locator(".status__cell[data-fit-dropped]")).toHaveCount(0);
  });

  test("the top bar with a large clock stays inside its box", async ({ page }) => {
    const editor = await openEditor(page, false);
    const over = await editor
      .locator(".clock-bar-horizontal .clock-bar-outer")
      .evaluate(line => line.scrollWidth - line.clientWidth);
    expect(over).toBeLessThanOrEqual(0);
  });
});
