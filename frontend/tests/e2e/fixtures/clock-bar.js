/**
 * The clock bar on a mocked dashboard, shared by the phone suite and by the
 * desktop specs that also run in WebKit (calvin-p2g5, calvin-n12y).
 */
import { expect } from "@playwright/test";
import { installApiMock } from "../phone/fixtures/api-mock.js";

export const row = (label, value, unit) => ({ label, value, ...(unit ? { unit } : {}) });

export const TILES = [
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
export const cellCount = tiles => tiles.reduce((sum, tile) => sum + tile.items.length, 0);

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

export const overrides = (tiles, theme) => [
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

export const shapeTheme = ({ scale = 1, font = null }) => ({
  id: "test-shape",
  type: "theme",
  theme_api: 3,
  selectable: true,
  variables: {},
  text_scale: scale,
  ...(font ? { font } : {}),
});

export const openDashboard = async (
  page,
  { mode, position, design, tiles = TILES, shape = {}, mappings = {} }
) => {
  await installApiMock(page, {
    overrides: [
      ...overrides(tiles, shapeTheme(shape)),
      [/^\/api\/keyboard\/mappings$/, route => json(route, { mappings })],
    ],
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
  if (tiles.length) await expect(page.locator(".status__cell")).toHaveCount(cellCount(tiles));
  await expect
    .poll(() => page.evaluate(() => document.documentElement.style.cssText))
    .toContain("--theme-text-scale");
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(400);
};

// Each piece of text must be drawn whole, inside the bar and the screen, once
// whatever scrolls has been scrolled to it; anything scrolled away must sit in a
// box a finger can scroll.
export const unreadable = (page, barSelector) =>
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
