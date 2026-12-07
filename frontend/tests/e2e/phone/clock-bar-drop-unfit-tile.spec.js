/**
 * CLV-514: a crowded clock bar drops a tile whose value cannot show a
 * readable fragment, and the editor says why instead of leaving a blank chip.
 *
 * The floor is about four characters of the value. A short value that shows
 * whole ("2°") must stay; a tile that is dropped takes its cell and its
 * divider with it. What is drawn depends only on what is on the bar and how
 * much room there is, never on what loaded first or on earlier sizes. Every
 * route is mocked; nothing reaches a real server.
 */
import { expect } from "@playwright/test";
import { test } from "./fixtures/phone-audit.js";
import { installApiMock } from "./fixtures/api-mock.js";
import {
  gotoSettings,
  expectSettingsReady,
  selectCategory,
  KIOSK_ID,
} from "./fixtures/navigation.js";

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

const NORMAL_TILES = [
  ALL_TILES[1],
  { id: "energy", name: "Energy", items: [row("Elpris", "148", "öre")] },
];

const outdoorTiles = count =>
  Array.from({ length: count }, (_, i) => ({
    id: `outdoor${i}`,
    name: `Outdoor ${i}`,
    items: [row("Outdoor", "21", "°")],
  }));

const json = (route, body) =>
  route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });

// `delay` and `items` are read at request time, so a test can change the order
// tiles arrive in between loads, or a tile's data between polls.
const tileOverrides = (tiles, { delay = () => 0, items = tile => tile.items, poll } = {}) => {
  const plugin = tile => {
    const base = tilePlugin(tile);
    if (poll) base.statusbar_schema = { ...base.statusbar_schema, poll_interval_ms: poll };
    return base;
  };
  return [
    [
      /^\/api\/plugins$/,
      async (route, { url }) => {
        if (url.searchParams.get("plugin_type") !== "service") return false;
        await json(route, { plugins: tiles.map(plugin) });
      },
    ],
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
                name: tile.name,
                enabled: true,
                running: true,
                display_order: 0,
                config: {},
              },
            ],
          }),
      ],
      [
        new RegExp(`^/api/plugins/${tile.id}/data$`),
        async route => {
          await new Promise(resolve => setTimeout(resolve, delay(tile)));
          await json(route, { items: items(tile) });
        },
      ],
    ]),
  ];
};

// What is actually painted inside the bar: a value clipped by a tile, a chip,
// the bar or the screen edge draws only the part inside all of them.
const report = (page, barSelector) =>
  page.evaluate(selector => {
    const bar = document.querySelector(selector);
    // Clipped by the bar, by every clipping box up to the page (the editor's
    // device frame included) and by the screen itself.
    const visible = el => {
      const box = el.getBoundingClientRect();
      const frame = bar.getBoundingClientRect();
      let left = Math.max(box.left, frame.left, 0);
      let right = Math.min(box.right, frame.right, document.documentElement.clientWidth);
      for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
        const style = getComputedStyle(a);
        if (!["hidden", "clip", "auto", "scroll"].includes(style.overflowX)) continue;
        const clip = a.getBoundingClientRect();
        left = Math.max(left, clip.left);
        right = Math.min(right, clip.right);
      }
      return Math.max(0, right - left);
    };
    // The painted width of the first `count` characters of a value.
    const charsWidth = (el, count) => {
      const range = document.createRange();
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      let left = count;
      let started = false;
      for (let node = walker.nextNode(); node && left > 0; node = walker.nextNode()) {
        const from = started ? 0 : node.data.length - node.data.trimStart().length;
        if (from >= node.data.length) continue;
        if (!started) range.setStart(node, from);
        started = true;
        const take = Math.min(left, node.data.length - from);
        range.setEnd(node, from + take);
        left -= take;
      }
      return range.getBoundingClientRect().width;
    };
    const scale = bar.getBoundingClientRect().width / bar.offsetWidth;
    const underFloor = [];
    const orphanDividers = [];
    const emptyBoxes = [];
    const tiles = [];
    const cutValues = [];
    const wholeNames = [];
    const rowsOutOfOrder = [];
    const nameSlivers = [];
    for (const rowEl of bar.querySelectorAll(".status--row")) {
      const drawnCells = [...rowEl.querySelectorAll(".status__cell")].filter(
        cell => cell.getClientRects().length > 0
      );
      if (!drawnCells.length) {
        if (rowEl.getClientRects().length && rowEl.getBoundingClientRect().width >= 1)
          emptyBoxes.push("a row with no cells has a box");
        const chip = rowEl.closest(".clock-bar-chip");
        if (chip && chip.getClientRects().length) emptyBoxes.push("an empty chip has a box");
        continue;
      }
      if (getComputedStyle(drawnCells[0]).borderLeftWidth !== "0px")
        orphanDividers.push(drawnCells[0].textContent.trim());
      const values = [];
      const cutBefore = cutValues.length;
      const namesBefore = wholeNames.length;
      for (const cell of drawnCells) {
        const value = cell.querySelector(".status__cell-value");
        const name = cell.querySelector(".status__cell-text");
        if (name && name.clientWidth > 2) wholeNames.push(name.textContent.trim());
        // A few pixels of a squeezed name are a stray mark, not a name.
        if (name && name.clientWidth > 0 && name.clientWidth < 4) {
          if (getComputedStyle(name).visibility !== "hidden") nameSlivers.push(name.textContent);
        }
        if (!value) continue;
        const text = value.textContent.trim();
        values.push(text);
        const natural = value.scrollWidth * scale;
        const drawn = visible(value);
        if (natural <= drawn + 1.5) continue;
        cutValues.push(text);
        // Four characters and the ellipsis after them.
        const floor = Math.min(natural, charsWidth(value, 4) + charsWidth(value, 1));
        if (drawn + 1.5 < floor)
          underFloor.push(`${text} drew ${Math.round(drawn)} of ${Math.round(natural)}px`);
      }
      tiles.push(values.join(" + "));
      if (cutValues.length > cutBefore && wholeNames.length > namesBefore)
        rowsOutOfOrder.push(values.join(" + "));
    }
    const unfit = [...document.querySelectorAll(".cbe-root .cbe-unfit-chip")].map(el => ({
      id: el.dataset.partId,
      text: el.querySelector(".cbe-unfit-why").textContent.trim(),
    }));
    return {
      underFloor,
      orphanDividers,
      emptyBoxes,
      nameSlivers,
      tiles,
      cutValues,
      wholeNames,
      rowsOutOfOrder,
      unfit,
    };
  }, barSelector);

const LIVE = ".clock-bar-horizontal";
const LIVE_SIDE = ".clock-bar-vertical";
const EDITOR = ".cbe-root .clock-bar-horizontal";

const expectReadable = (measured, { stacked = false } = {}) => {
  expect(measured.underFloor).toEqual([]);
  expect(measured.orphanDividers).toEqual([]);
  expect(measured.emptyBoxes).toEqual([]);
  expect(measured.nameSlivers).toEqual([]);
  // Names go before values: no value is cut while any name still shows.
  // On a side bar each row has the width to itself, so the order holds per row.
  if (stacked) expect(measured.rowsOutOfOrder).toEqual([]);
  else if (measured.cutValues.length) expect(measured.wholeNames).toEqual([]);
};

const rowsLoaded = async (page, count) => {
  await expect(page.locator(".plugin-statusbar-items .status--row")).toHaveCount(count);
  await page.waitForTimeout(500);
};

const openLive = async (page, tiles, options = {}) => {
  const { mode = "horizontal", kiosk = null, config = {}, ...overrides } = options;
  const api = await installApiMock(page, {
    overrides: tileOverrides(tiles, overrides),
    config: {
      clockBarMode: mode,
      clockBarPosition: mode === "horizontal" ? "top" : "left",
      clockBarShowInKiosk: true,
      ...config,
    },
  });
  await page.goto(kiosk ? `/?kiosk=${kiosk}` : "/");
  await rowsLoaded(page, tiles.length);
  return api;
};

const openEditor = async (page, tiles, { orientation, kiosk = null, shape, ...overrides } = {}) => {
  const api = await installApiMock(page, { overrides: tileOverrides(tiles, overrides) });
  await gotoSettings(page, undefined, { kiosk });
  await expectSettingsReady(page);
  await selectCategory(page, "Dashboard");
  const button = page.locator('[data-test="edit-clock-bar"]');
  await button.click();
  const editor = page.locator(".cbe-root");
  await expect(editor).toBeVisible();
  if (shape === "vertical") await editor.getByRole("radio", { name: "Side bar" }).click();
  const portrait = editor.getByRole("radio", { name: orientation || "Landscape" });
  if (await portrait.count()) await portrait.click();
  await expect(editor.locator(".plugin-statusbar-items .status--row")).toHaveCount(tiles.length);
  await page.waitForTimeout(600);
  return { api, editor };
};

// Every tile the design puts on the bar is either drawn or named, never both.
const expectUnfitMatchesBar = async (page, tiles, barSelector = EDITOR) => {
  const measured = await report(page, barSelector);
  const gone = await page.evaluate(selector => {
    return [...document.querySelectorAll(`${selector} .clock-bar-chip[data-part-id^="tile:"]`)]
      .filter(chip => !chip.getClientRects().length)
      .map(chip => chip.dataset.partId);
  }, barSelector);
  const named = measured.unfit
    .filter(entry => entry.text === "Doesn't fit at this size")
    .map(entry => entry.id);
  expect(named.filter(id => id.startsWith("tile:")).sort()).toEqual(gone.sort());
  return measured;
};

test.describe("the live bar", () => {
  for (const [width, count] of [
    [480, 2],
    [480, 3],
    [800, 8],
    [390, 4],
  ]) {
    test(`${count} short tiles at ${width} px: every drawn value is whole`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      const api = await openLive(page, outdoorTiles(count));
      const measured = await report(page, LIVE);
      expectReadable(measured);
      expect(measured.cutValues).toEqual([]);
      // As many as fit stay; two fit at 480.
      if (count <= 3 && width === 480) expect(measured.tiles.length).toBeGreaterThanOrEqual(2);
      expect(measured.tiles.length).toBeGreaterThan(0);
      expect(api.hostActions).toEqual([]);
    });
  }

  for (const width of [390, 480, 800]) {
    test(`crowded at ${width} px: the same tiles whatever arrives first`, async ({ page }) => {
      test.setTimeout(90_000);
      await page.setViewportSize({ width, height: 480 });
      let load = 0;
      await installApiMock(page, {
        overrides: tileOverrides(ALL_TILES, {
          delay: tile => ((ALL_TILES.findIndex(t => t.id === tile.id) * 3 + load * 5) % 7) * 60,
        }),
        config: { clockBarMode: "horizontal", clockBarPosition: "top", clockBarShowInKiosk: true },
      });
      const seen = new Set();
      for (load = 0; load < 5; load += 1) {
        await page.goto("/");
        await rowsLoaded(page, ALL_TILES.length);
        const measured = await report(page, LIVE);
        expectReadable(measured);
        expect(measured.tiles).toContain("2°");
        seen.add(JSON.stringify(measured.tiles));
      }
      expect([...seen]).toHaveLength(1);

      // A resize round trip, in one jump and in small steps, ends where it began.
      for (const other of [1920, width]) {
        await page.setViewportSize({ width: other, height: 480 });
        await page.waitForTimeout(500);
      }
      expect(JSON.stringify((await report(page, LIVE)).tiles)).toBe([...seen][0]);
      for (let w = width; w <= width + 320; w += 16) {
        await page.setViewportSize({ width: w, height: 480 });
        await page.waitForTimeout(40);
      }
      await page.waitForTimeout(400);
      const stepped = await report(page, LIVE);
      await page.reload();
      await rowsLoaded(page, ALL_TILES.length);
      expect(stepped.tiles).toEqual((await report(page, LIVE)).tiles);
    });
  }

  test("a sibling that gets shorter brings the dropped tiles back", async ({ page }) => {
    await page.setViewportSize({ width: 480, height: 800 });
    let short = false;
    await openLive(page, ALL_TILES, {
      poll: 400,
      items: tile => (short && tile.id === "trafik" ? [row("Slussen", "3m")] : tile.items),
    });
    const before = await report(page, LIVE);
    short = true;
    await page.waitForTimeout(1500);
    const after = await report(page, LIVE);
    expectReadable(after);
    await page.reload();
    await rowsLoaded(page, ALL_TILES.length);
    const fresh = await report(page, LIVE);
    expect(after.tiles).toEqual(fresh.tiles);
    expect(before.tiles.length).toBeLessThan(ALL_TILES.length);
    expect(after.tiles.length).toBeGreaterThan(before.tiles.length);
  });
});

test.describe("the live side bar", () => {
  for (const width of [390, 480]) {
    test(`crowded at ${width} px: nothing runs off the screen`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      const api = await openLive(page, ALL_TILES, { mode: "vertical" });
      const measured = await report(page, LIVE_SIDE);
      expectReadable(measured, { stacked: true });
      expect(measured.tiles).toContain("2°");
      const box = await page.locator(LIVE_SIDE).boundingBox();
      expect(box.x + box.width).toBeLessThanOrEqual(width + 0.5);
      expect(api.hostActions).toEqual([]);
    });
  }
});

test.describe("the cost of the fit", () => {
  // A resize is fitted before the frame that shows it is painted: an observer
  // made after the bar's own already sees the fitted bar.
  test("a narrower bar is fitted in the same frame", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await openLive(page, ALL_TILES);
    const seen = await page.evaluate(
      () =>
        new Promise(resolve => {
          const bar = document.querySelector(".clock-bar-horizontal");
          const drawn = () =>
            [...bar.querySelectorAll(".status__cell")].filter(c => c.getClientRects().length)
              .length;
          const before = drawn();
          let first = true;
          const observer = new ResizeObserver(() => {
            if (first) {
              first = false;
              // The bar's box changes from outside: nothing inside it does.
              bar.parentElement.style.maxWidth = "480px";
              return;
            }
            observer.disconnect();
            resolve({ before, after: drawn() });
          });
          observer.observe(bar);
        })
    );
    expect(seen.after).toBeLessThan(seen.before);
  });

  test("a ticking clock does not refit the bar", async ({ page }) => {
    await page.setViewportSize({ width: 800, height: 480 });
    const tiles = [...ALL_TILES, ...outdoorTiles(8)];
    await openLive(page, tiles, {
      config: { clockBarDesign: { horizontal: { parts: { time: { seconds: true } } } } },
    });
    await expect(page.locator(".clock-time")).toHaveText(/\d\d:\d\d:\d\d/);
    await page.waitForTimeout(1500);
    const session = await page.context().newCDPSession(page);
    await session.send("Performance.enable");
    const layouts = async () =>
      (await session.send("Performance.getMetrics")).metrics.find(m => m.name === "LayoutCount")
        .value;
    const start = await layouts();
    await page.waitForTimeout(5000);
    // About one layout a tick: the browser's own for the new digits.
    expect((await layouts()) - start).toBeLessThanOrEqual(12);
  });
});

test.describe("the editor", () => {
  test.use({ viewport: { width: 480, height: 800 } });

  test("no value under the floor, the short Yr tile stays, drops are named", async ({ page }) => {
    const { api } = await openEditor(page, ALL_TILES, { orientation: "Portrait" });
    const measured = await expectUnfitMatchesBar(page, ALL_TILES);
    expectReadable(measured);
    expect(measured.tiles).toContain("2°");
    expect(measured.unfit.length).toBeGreaterThan(0);
    expect(api.hostActions).toEqual([]);
  });

  test("the note sits above the bar and is in view without scrolling", async ({ page }) => {
    await openEditor(page, ALL_TILES, { orientation: "Portrait" });
    const note = page.locator('[data-test="clock-bar-unfit"]');
    await expect(note).toBeInViewport({ ratio: 1 });
    // On a phone it is one scrolling line; what does not fit leads it.
    const first = note.locator(".cbe-unfit-chip").first();
    await expect(first).toBeInViewport({ ratio: 1 });
    await expect(first).toHaveAttribute("data-part-id", /^tile:/);
    const noteBox = await note.boundingBox();
    const barBox = await page.locator(EDITOR).boundingBox();
    expect(noteBox.y + noteBox.height).toBeLessThanOrEqual(barBox.y);
  });

  test("a dropped tile moves with the arrow keys", async ({ page }) => {
    await openEditor(page, ALL_TILES, { orientation: "Portrait" });
    const chip = page.locator('.cbe-unfit-chip[data-part-id^="tile:"]').first();
    const id = await chip.getAttribute("data-part-id");
    await chip.focus();
    await page.keyboard.press("ArrowLeft");
    await expect(page.locator('[data-test="clock-bar-announcer"]')).toContainText("moved to");
    await expect(page.locator(`.cbe-root [data-part-id="${id}"]:focus`)).toHaveCount(1);
  });

  test("a dropped tile can be dragged to Not shown", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await openEditor(page, ALL_TILES, { orientation: "Landscape" });
    const chip = page.locator('.cbe-unfit-chip[data-part-id^="tile:"]').first();
    const id = await chip.getAttribute("data-part-id");
    const from = await chip.boundingBox();
    const to = await page.locator(".cbe-shelf").boundingBox();
    await page.mouse.move(from.x + 10, from.y + 10);
    await page.mouse.down();
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 });
    await page.mouse.up();
    await expect(page.locator(`.cbe-shelf-chip[data-part-id="${id}"]`)).toBeVisible();
  });

  test("hiding the other tiles brings a dropped one back", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const { editor } = await openEditor(page, ALL_TILES, { orientation: "Portrait" });
    const hide = async id => {
      const target = editor.locator(`[data-part-id="${id}"]:visible`).first();
      await target.click();
      await editor
        .getByRole("switch", { name: /^Show / })
        .first()
        .click();
    };
    for (const id of ["tile:trafik", "tile:energy", "tile:yr", "date"]) await hide(id);
    await page.waitForTimeout(500);
    const measured = await expectUnfitMatchesBar(page, ALL_TILES);
    expect(measured.tiles).toHaveLength(1);
    expect(measured.tiles[0]).toContain("176");
  });

  test("switching the bar shape leaves no stale names", async ({ page }) => {
    const { editor } = await openEditor(page, ALL_TILES, { orientation: "Portrait" });
    await editor.getByRole("radio", { name: "Side bar" }).click();
    await page.waitForTimeout(600);
    await expectUnfitMatchesBar(page, ALL_TILES, ".cbe-root .clock-bar-vertical");
    await editor.getByRole("radio", { name: "Top / bottom bar" }).click();
    await page.waitForTimeout(600);
    await expectUnfitMatchesBar(page, ALL_TILES);
  });

  test("orientation round trips end where they began", async ({ page }) => {
    const { editor } = await openEditor(page, ALL_TILES, { orientation: "Portrait" });
    const first = await report(page, EDITOR);
    for (const name of ["Landscape", "Portrait"]) {
      await editor.getByRole("radio", { name }).click();
      await page.waitForTimeout(500);
    }
    expect(await report(page, EDITOR)).toEqual(first);
  });

  for (const [width, height] of [
    [390, 844],
    [480, 800],
  ]) {
    test(`side bar preview at ${width} px: nothing is cut by the frame`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await openEditor(page, ALL_TILES, { shape: "vertical", orientation: "Portrait" });
      expectReadable(await report(page, ".cbe-root .clock-bar-vertical"), { stacked: true });
    });

    for (const part of ["tile:yr", "tile:sl", "time"]) {
      test(`phone sheet at ${width} px: ${part} stays above it`, async ({ page }) => {
        await page.setViewportSize({ width, height });
        await openEditor(page, ALL_TILES, { orientation: "Portrait" });
        await page.locator(`.cbe-root .clock-bar-chip[data-part-id="${part}"]`).click();
        await page.waitForTimeout(600);
        const sheet = await page.locator(".cbe-rail.is-sheet").boundingBox();
        const bar = await page.locator(EDITOR).boundingBox();
        expect(bar.y + bar.height).toBeLessThanOrEqual(sheet.y + 0.5);
        const onTop = await page.evaluate(
          ([x, y]) => Boolean(document.elementFromPoint(x, y)?.closest(".cbe-rail")),
          [sheet.x + sheet.width / 2, sheet.y + 8]
        );
        expect(onTop).toBe(true);
        // The list of what is left out takes one line.
        const note = await page.locator('[data-test="clock-bar-unfit"]').boundingBox();
        expect(note.height).toBeLessThan(60);
      });
    }
  }

  test("the phone sheet stacks over the bar even where the bar reaches it", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 500 });
    await openEditor(page, ALL_TILES, { orientation: "Portrait" });
    await page.locator('.cbe-root .clock-bar-chip[data-part-id="tile:yr"]').click();
    await page.waitForTimeout(600);
    const hidden = await page.evaluate(() => {
      const rail = document.querySelector(".cbe-rail.is-sheet").getBoundingClientRect();
      const bad = [];
      for (let x = rail.left + 5; x < rail.right; x += 20) {
        for (const y of [rail.top + 6, rail.top + 24, rail.top + 60]) {
          if (!document.elementFromPoint(x, y)?.closest(".cbe-rail")) bad.push([x, y]);
        }
      }
      return bad;
    });
    expect(hidden).toEqual([]);
  });

  for (const [id, label] of [
    ["tile:sl", "SL departures"],
    ["tile:yr", "Yr weather"],
  ]) {
    test(`${label} shown again goes back where it was`, async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 800 });
      const { editor } = await openEditor(page, ALL_TILES, { orientation: "Portrait" });
      const before = await report(page, EDITOR);
      await editor.locator(`.clock-bar-chip[data-part-id="${id}"]`).click();
      const toggle = editor.getByRole("switch", { name: `Show ${label}` });
      await toggle.click();
      await page.waitForTimeout(400);
      await toggle.click();
      await page.waitForTimeout(600);
      expect((await report(page, EDITOR)).tiles).toEqual(before.tiles);
    });
  }

  test("a tile that shows only some of its rows says so", async ({ page }) => {
    // The short row is kept as long as any long value can give way instead.
    const mixed = {
      id: "energy",
      name: "Energy",
      items: [row("Elpris just nu", "148,2 öre/kWh"), row("Ute", "5", "°")],
    };
    const tiles = [...ALL_TILES.slice(0, 3), mixed];
    await openEditor(page, tiles, { orientation: "Portrait" });
    const measured = await expectUnfitMatchesBar(page, tiles);
    expectReadable(measured);
    expect(measured.tiles).toContain("5°");
    expect(measured.unfit).toContainEqual({
      id: "tile:energy",
      text: "Shows 1 of 2 at this size",
    });
  });
});

// The preview is the previewed screen, whatever the editor itself is shown on.
test("a crowded 480 px preview matches the live bar from any editor width", async ({ browser }) => {
  const open = async (width, run) => {
    const context = await browser.newContext({ viewport: { width, height: 844 } });
    const result = await run(await context.newPage());
    await context.close();
    return result;
  };
  const live = await open(480, async page => {
    await openLive(page, ALL_TILES);
    return (await report(page, LIVE)).tiles;
  });
  for (const width of [390, 430, 480, 600, 1280]) {
    const preview = await open(width, async page => {
      await openEditor(page, ALL_TILES, { orientation: "Portrait" });
      return (await report(page, EDITOR)).tiles;
    });
    expect({ width, tiles: preview }).toEqual({ width, tiles: live });
  }
});

// The preview tells the truth: with the owner's normal bar, what the editor
// draws is what the live bar draws at that size.
test.describe("editor and live bar agree on a normal bar", () => {
  for (const scenario of [
    { name: "480x800 portrait", width: 480, height: 800, orientation: "Portrait" },
    { name: "390x844 portrait", width: 390, height: 844, orientation: "Portrait" },
    {
      name: "800x480 kiosk, side bar",
      width: 800,
      height: 480,
      kiosk: KIOSK_ID,
      shape: "vertical",
    },
    { name: "800x480 kiosk, top bar", width: 800, height: 480, kiosk: KIOSK_ID },
  ]) {
    test(scenario.name, async ({ browser }) => {
      const context = () =>
        browser.newContext({ viewport: { width: scenario.width, height: scenario.height } });
      const shape = scenario.shape || "horizontal";
      const liveContext = await context();
      const live = await liveContext.newPage();
      await openLive(live, NORMAL_TILES, { mode: shape, kiosk: scenario.kiosk });
      const liveMeasured = await report(live, `.clock-bar-${shape}`);
      await liveContext.close();

      const editorContext = await context();
      const editorPage = await editorContext.newPage();
      await openEditor(editorPage, NORMAL_TILES, scenario);
      const editorMeasured = await report(editorPage, `.cbe-root .clock-bar-${shape}`);
      await editorContext.close();

      expect(liveMeasured.tiles).toEqual(["2°", "148öre"]);
      expect(editorMeasured.tiles).toEqual(liveMeasured.tiles);
      expect(editorMeasured.unfit.filter(entry => entry.id.startsWith("tile:"))).toEqual([]);
    });
  }
});
