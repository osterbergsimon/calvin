/**
 * CLV-514: a crowded clock bar drops a tile whose value cannot show a
 * readable fragment, and the editor says why instead of leaving a blank chip.
 *
 * The floor is about four characters of the value. A short value that shows
 * whole ("2°") must stay; a tile that is dropped takes its cell and its
 * divider with it. Every route is mocked; nothing reaches a real server.
 */
import { expect } from "@playwright/test";
import { test } from "./fixtures/phone-audit.js";
import { installApiMock } from "./fixtures/api-mock.js";
import { gotoSettings, expectSettingsReady, selectCategory } from "./fixtures/navigation.js";

const row = (label, value, unit) => ({ label, value, ...(unit ? { unit } : {}) });

const ALL_TILES = [
  { id: "sl", name: "SL departures", items: [row("Tappström", "176·5' · 176·9'")] },
  { id: "yr", name: "Yr weather", items: [row("Yr", "2", "°")] },
  {
    id: "trafik",
    name: "Traffic",
    items: [row("Stockholms central", "Pendeltåg 41 · 3 min"), row("Slussen", "Buss 53 · 7 min")],
  },
  {
    id: "energy",
    name: "Energy",
    items: [row("Elpris just nu", "148,2 öre/kWh"), row("Solceller idag", "12,4 kWh")],
  },
];

const tilePlugin = tile => ({
  id: tile.id,
  name: tile.name,
  type: "service",
  version: "1.0.0",
  enabled: true,
  description: tile.name,
  instance_config_schema: { display_order: { type: "integer", default: 0, hidden: true } },
  display_schema: null,
  statusbar_schema: {
    kind: "status",
    layout: "row",
    data_path: "items",
    item: { label_path: "label", value_path: "value", unit_path: "unit" },
  },
});

const tileOverrides = [
  [
    /^\/api\/plugins$/,
    async (route, { url }) => {
      if (url.searchParams.get("plugin_type") !== "service") return false;
      await route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({ plugins: ALL_TILES.map(tilePlugin) }),
      });
    },
  ],
  ...ALL_TILES.flatMap(tile => [
    [
      new RegExp(`^/api/plugins/${tile.id}$`),
      route =>
        route.fulfill({ contentType: "application/json", body: JSON.stringify(tilePlugin(tile)) }),
    ],
    [
      new RegExp(`^/api/plugins/${tile.id}/instances$`),
      route =>
        route.fulfill({
          contentType: "application/json",
          body: JSON.stringify({
            instances: [
              {
                id: tile.id,
                plugin_id: tile.id,
                name: tile.name,
                enabled: true,
                running: true,
                display_order: 0,
                config: {},
              },
            ],
          }),
        }),
    ],
    [
      new RegExp(`^/api/plugins/${tile.id}/data$`),
      route =>
        route.fulfill({
          contentType: "application/json",
          body: JSON.stringify({ items: tile.items }),
        }),
    ],
  ]),
];

// What is actually painted inside the bar: a value clipped by a tile, a chip
// or the bar itself draws only the part inside every overflow-hidden ancestor.
const report = (page, barSelector) =>
  page.evaluate(selector => {
    const visible = el => {
      const box = el.getBoundingClientRect();
      let left = box.left;
      let right = box.right;
      for (let a = el.parentElement; a; a = a.parentElement) {
        const style = getComputedStyle(a);
        if (!["hidden", "clip", "auto", "scroll"].includes(style.overflowX)) continue;
        const clip = a.getBoundingClientRect();
        left = Math.max(left, clip.left);
        right = Math.min(right, clip.right);
      }
      return Math.max(0, right - left);
    };
    const floor = (natural, chars) => (chars > 0 ? natural * (Math.min(4, chars) / chars) : 0);
    const scaleOf = el => {
      let scale = 1;
      for (let a = el; a; a = a.parentElement) {
        const zoom = parseFloat(getComputedStyle(a).zoom);
        if (Number.isFinite(zoom) && zoom > 0 && zoom !== 1) scale *= zoom;
      }
      return scale;
    };
    const underFloor = [];
    const emptyCells = [];
    const orphanDividers = [];
    let yrWhole = false;
    for (const cell of document.querySelectorAll(`${selector} .status__cell`)) {
      if (cell.getBoundingClientRect().width < 1) continue;
      const text = cell.textContent.trim();
      if (!text) {
        emptyCells.push("a drawn cell with no text");
        continue;
      }
      if (getComputedStyle(cell).borderLeftWidth !== "0px") {
        const previous = cell.previousElementSibling;
        if (!previous || previous.getBoundingClientRect().width < 1) {
          orphanDividers.push(text);
        }
      }
      const value = cell.querySelector(".status__cell-value");
      if (!value) continue;
      const valueText = value.textContent.trim();
      const natural = value.scrollWidth * scaleOf(value);
      const drawn = visible(value);
      if (valueText === "2°" && natural <= drawn + 1) yrWhole = true;
      if (natural <= drawn + 1) continue;
      if (drawn + 1 < floor(natural, valueText.length)) {
        underFloor.push(`${valueText} drew ${Math.round(drawn)} of ${natural}px`);
      }
    }
    const blankChips = [];
    for (const chip of document.querySelectorAll(
      `${selector} .clock-bar-chip[data-part-id^="tile:"]`
    )) {
      if (getComputedStyle(chip).display === "none") continue;
      if (chip.getBoundingClientRect().width < 1) continue;
      if (!chip.textContent.trim()) blankChips.push(chip.dataset.partId);
    }
    const unfit = [...document.querySelectorAll(".cbe-root .cbe-unfit-why")].map(el =>
      el.textContent.trim()
    );
    return { underFloor, emptyCells, orphanDividers, yrWhole, blankChips, unfit };
  }, barSelector);

const openEditor = async page => {
  await gotoSettings(page);
  await expectSettingsReady(page);
  await selectCategory(page, "Dashboard");
  await page.locator('[data-test="edit-clock-bar"]').click();
  const editor = page.locator(".cbe-root");
  await expect(editor).toBeVisible();
  // The 480 px kiosk is the portrait preview, the case the design lead saw.
  await editor.getByRole("radio", { name: "Portrait" }).click();
  await expect(editor.locator(".plugin-statusbar-items .status--row").first()).toBeAttached();
  await page.waitForTimeout(600);
  return editor;
};

test.use({ viewport: { width: 480, height: 800 } });

test("editor at 480 px: no value under the floor, the short Yr tile stays whole", async ({
  page,
}) => {
  const api = await installApiMock(page, { overrides: tileOverrides });
  await openEditor(page);
  const measured = await report(page, ".cbe-root .clock-bar-horizontal");

  expect(measured.blankChips).toEqual([]);
  expect(measured.underFloor).toEqual([]);
  expect(measured.emptyCells).toEqual([]);
  expect(measured.orphanDividers).toEqual([]);
  expect(measured.yrWhole).toBe(true);
  expect(api.hostActions).toEqual([]);
});

test("editor at 480 px: a dropped tile says it doesn't fit instead of an empty chip", async ({
  page,
}) => {
  await installApiMock(page, { overrides: tileOverrides });
  await openEditor(page);
  const measured = await report(page, ".cbe-root .clock-bar-horizontal");

  expect(measured.unfit.length).toBeGreaterThan(0);
  for (const message of measured.unfit) expect(message).toBe("Doesn't fit at this size");
  // The message is a chip you can still select, not a silent empty box.
  expect(measured.blankChips).toEqual([]);
});

test("live bar at 480 px: dropped cells take their dividers with them", async ({ page }) => {
  const api = await installApiMock(page, {
    overrides: tileOverrides,
    config: {
      clockBarMode: "horizontal",
      clockBarPosition: "top",
      clockBarShowInKiosk: true,
    },
  });
  await page.goto("/");
  const bar = page.locator(".clock-bar-horizontal").first();
  await expect(bar).toBeVisible();
  await expect(page.locator(".plugin-statusbar-items .status--row").first()).toBeAttached();
  await page.waitForTimeout(600);

  const measured = await report(page, ".clock-bar-horizontal");
  expect(measured.underFloor).toEqual([]);
  expect(measured.emptyCells).toEqual([]);
  expect(measured.orphanDividers).toEqual([]);
  expect(measured.yrWhole).toBe(true);
  expect(measured.blankChips).toEqual([]);
  expect(api.hostActions).toEqual([]);
});
