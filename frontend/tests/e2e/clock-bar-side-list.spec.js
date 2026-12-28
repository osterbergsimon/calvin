/**
 * The side bar's tile list at every size it is drawn at (calvin-55o2,
 * calvin-hgfd, calvin-vk2g): on the dashboard and in the editor, few and many
 * tiles, a first or last tile with nothing to show. Runs in Chromium and WebKit;
 * every route is mocked.
 */
import { expect, test } from "@playwright/test";
import {
  EMPTY,
  MANY,
  OFFLINE,
  TILES,
  cellCount,
  openDashboard,
  openEditor,
  row,
} from "./fixtures/clock-bar.js";

const SIZES = [
  { width: 390, height: 844 },
  { width: 800, height: 480 },
  { width: 1280, height: 800 },
];
const WALL = SIZES[1];
const VIEW = ".clock-bar-vertical [data-tile-scroll]";

// The list as drawn, in the bar's own pixels (the editor scales its preview).
const measure = page =>
  page.evaluate(selector => {
    const view = document.querySelector(selector);
    const list = view.parentElement;
    const scale = view.getBoundingClientRect().width / view.offsetWidth;
    const frame = view.getBoundingClientRect();
    const at = element => {
      const box = element.getBoundingClientRect();
      return { top: (box.top - frame.top) / scale, bottom: (box.bottom - frame.top) / scale };
    };
    const rows = [...view.querySelectorAll(".status__cell")].map(at);
    const bottom = frame.height / scale;
    const more = list.querySelector(".clock-bar-tiles__more");
    const shown =
      more.getClientRects().length > 0 && getComputedStyle(more).visibility !== "hidden";
    // A name or value drawn past its own chip is drawn over the next one.
    const chips = [...view.querySelectorAll(".clock-bar-chip")]
      .filter(chip => chip.getClientRects().length)
      .map(chip => {
        const cells = [...chip.querySelectorAll(".status__cell")].map(at);
        return { ...at(chip), content: Math.max(...cells.map(cell => cell.bottom)) };
      });
    return {
      scrollTop: view.scrollTop,
      count: shown ? more.textContent.trim() : "",
      below: rows.filter(r => r.bottom > bottom + 1).length,
      cutBelow: rows.filter(r => r.top < bottom - 1 && r.bottom > bottom + 1).length,
      cutAbove: rows.filter(r => r.top < -1 && r.bottom > 1).length,
      first: rows[0].top,
      overlaps: rows.filter((r, i) => i && r.top < rows[i - 1].bottom - 0.6).length,
      squeezed: chips.filter(chip => chip.content > chip.bottom + 1).length,
      above: list.classList.contains("is-scrolled"),
    };
  }, VIEW);

const expectWholeAtRest = state => {
  expect(state).toMatchObject({
    scrollTop: 0,
    above: false,
    cutBelow: 0,
    overlaps: 0,
    squeezed: 0,
    count: state.below ? `+${state.below} more` : "",
  });
  // No slot and no gap above the first row that is drawn.
  expect(state.first).toBeLessThanOrEqual(5);
};

const scrollToEnd = async page => {
  await page.locator(VIEW).evaluate(view => view.scrollTo(0, view.scrollHeight));
  await page.waitForTimeout(250);
};

const SETS = [
  ["four tiles", TILES],
  ["nine tiles", MANY],
  ["an empty first tile", [EMPTY, ...TILES]],
  ["an offline first tile of many", [OFFLINE, ...MANY]],
  ["an empty last tile", [...TILES, EMPTY, { ...EMPTY, id: "empty2" }]],
];

for (const size of SIZES) {
  for (const scale of [1, 1.15]) {
    for (const [label, tiles] of SETS) {
      test(`dashboard ${size.width}x${size.height}, text ${scale}, ${label}`, async ({ page }) => {
        await page.setViewportSize(size);
        await openDashboard(page, { mode: "vertical", position: "left", tiles, shape: { scale } });
        const rest = await measure(page);
        expectWholeAtRest(rest);
        await scrollToEnd(page);
        const end = await measure(page);
        expect(end).toMatchObject({ below: 0, count: "", cutAbove: 0, above: rest.below > 0 });
      });
    }

    test(`editor at ${size.width}, text ${scale}: the preview draws whole tiles`, async ({
      page,
    }) => {
      await page.setViewportSize(size);
      const editor = await openEditor(page, { side: true, tiles: [OFFLINE, ...MANY], scale });
      const rest = await measure(page);
      expectWholeAtRest(rest);
      expect(rest.below).toBeGreaterThan(0);

      const note = editor.locator('[data-test="clock-bar-unfit"]');
      await expect(note.locator('[data-part-id="tile:offline"]')).toHaveCount(0);
      await note.locator('[data-part-id="tile:many8"]').click();
      await expect
        .poll(async () => {
          const { scrollTop, below, overlaps, squeezed } = await measure(page);
          return { moved: scrollTop > 0, below, overlaps, squeezed };
        })
        .toEqual({ moved: true, below: 0, overlaps: 0, squeezed: 0 });
    });
  }
}

for (const [when, scrolls] of [
  ["never scrolled", []],
  ["scrolled and back", [400, -800]],
]) {
  test(`a first tile whose data comes late is in view, the list ${when}`, async ({ page }) => {
    let answer;
    const late = { id: "late", items: [row("Late", "now")], after: new Promise(r => (answer = r)) };
    await page.setViewportSize(WALL);
    await openDashboard(page, { mode: "vertical", position: "left", tiles: [late, ...MANY] });
    if (scrolls.length) await page.locator(VIEW).hover();
    for (const distance of scrolls) {
      await page.mouse.wheel(0, distance);
      await page.waitForTimeout(400);
    }
    expectWholeAtRest(await measure(page));
    answer();
    await expect(page.locator(".status__cell").first()).toContainText("Late");
    await page.waitForTimeout(300);
    expectWholeAtRest(await measure(page));
  });
}

// Reduced motion leaves every property a transition of a thousandth of a millisecond,
// and WebKit then answers a fit pass with the padding of the pass before it
// (calvin-2dzd). Motion changes no size, so the first load is the yardstick.
test.describe("the same tiles give the same list", () => {
  for (const [label, tiles] of [
    ["four tiles", TILES],
    ["nine tiles", MANY],
  ]) {
    test(`${label}, text 1.15: data at once or late, motion reduced or not`, async ({ page }) => {
      // Three page loads.
      test.slow();
      await page.setViewportSize(WALL);
      const drawn = async () => {
        const { below, count } = await measure(page);
        const height = await page.locator(VIEW).evaluate(view => view.offsetHeight);
        return { below, count, height };
      };
      const load = async (reducedMotion, late) => {
        let answer;
        const after = late ? new Promise(done => (answer = done)) : undefined;
        await page.unrouteAll({ behavior: "ignoreErrors" });
        await page.emulateMedia({ reducedMotion });
        await openDashboard(page, {
          mode: "vertical",
          position: "left",
          tiles: tiles.map(tile => ({ ...tile, after })),
          shape: { scale: 1.15 },
        });
        answer?.();
        await expect(page.locator(".status__cell")).toHaveCount(cellCount(tiles));
        await page.waitForTimeout(400);
        return drawn();
      };

      const expected = await load("no-preference", false);
      expect(expected.below).toBeGreaterThan(0);
      expect(await load("reduce", true), "late data").toEqual(expected);
      expect(await load("reduce", false), "a normal load").toEqual(expected);
      // Further passes over the same bar: there and back, each once it is fitted.
      for (const height of [WALL.height + 1, WALL.height]) {
        const fitted = await page.evaluateHandle(target => {
          const pass = new Promise(done => {
            const seen = () => {
              if (window.innerHeight !== target) return;
              document.removeEventListener("clock-bar-side-fit", seen, true);
              done();
            };
            document.addEventListener("clock-bar-side-fit", seen, true);
          });
          return { pass };
        }, height);
        await page.setViewportSize({ ...WALL, height });
        await fitted.evaluate(({ pass }) => pass);
      }
      expect(await drawn(), "a later pass").toEqual(expected);
    });
  }
});

test("the editable bar alone on a page fits its tiles as they arrive", async ({ page }) => {
  await page.setViewportSize(WALL);
  // Nothing else on this page makes the browser restyle the chips.
  await page.goto(
    "/ui-gallery.html?section=clock-bar&bar=left&tiles=6&wall=1&editable=1&scale=1.15"
  );
  await page.locator("[data-gallery-ready]").waitFor({ state: "attached" });
  const rest = await measure(page);
  expectWholeAtRest(rest);
  expect(rest.below).toBeGreaterThan(0);
  const chips = page.locator(`${VIEW} .clock-bar-chip`);
  expect(await chips.evaluateAll(all => all.every(chip => chip.offsetHeight > 20))).toBe(true);
});

test("a height gives the same list whether the bar grew or shrank to it", async ({ page }) => {
  test.slow();
  await page.setViewportSize({ width: 800, height: 720 });
  await openDashboard(page, {
    mode: "vertical",
    position: "left",
    tiles: [...TILES, EMPTY],
    shape: { scale: 1.15 },
  });
  const heights = Array.from({ length: 17 }, (_, i) => 720 - i * 20);
  const sweep = async order => {
    const seen = {};
    for (const height of order) {
      await page.setViewportSize({ width: 800, height });
      await expect.poll(() => page.evaluate(() => window.innerHeight)).toBe(height);
      // Two frames: one to lay the bar out, one for its size observer.
      await page.evaluate(
        () => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))
      );
      await page.waitForTimeout(150);
      const { below, count } = await measure(page);
      const box = await page.locator(VIEW).evaluate(view => view.getBoundingClientRect().height);
      seen[height] = `${count || "all"} ${below} ${box.toFixed(1)}`;
    }
    return seen;
  };
  const shrinking = await sweep(heights);
  expect(await sweep([...heights].reverse())).toEqual(shrinking);
});

test("the count is no smaller than the tile names", async ({ page }) => {
  await page.setViewportSize(WALL);
  await openDashboard(page, { mode: "vertical", position: "left", tiles: MANY });
  const px = selector =>
    page
      .locator(selector)
      .first()
      .evaluate(element => parseFloat(getComputedStyle(element).fontSize));
  expect(await px(".clock-bar-tiles__more")).toBe(12);
  expect(await px(".clock-bar-tiles__more")).toBeGreaterThanOrEqual(await px(".status__cell-text"));
});

test("a value breaks after its separator dot, not before it", async ({ page }) => {
  await page.setViewportSize(SIZES[0]);
  await openDashboard(page, { mode: "vertical", position: "left" });
  const lines = await page.locator(".status__cell-value").evaluateAll(values =>
    values.flatMap(value => {
      // The text of each drawn line, read a character at a time.
      const found = [];
      const walker = document.createTreeWalker(value, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        for (let i = 0; i < node.data.length; i += 1) {
          const range = document.createRange();
          range.setStart(node, i);
          range.setEnd(node, i + 1);
          const box = range.getBoundingClientRect();
          if (!box.width) continue;
          const middle = (box.top + box.bottom) / 2;
          const line = found.find(l => Math.abs(l.middle - middle) < 4);
          if (line) line.text += node.data[i];
          else found.push({ middle, text: node.data[i] });
        }
      }
      return found.map(line => line.text.trim());
    })
  );
  expect(lines.filter(line => line.startsWith("·"))).toEqual([]);
  expect(lines).toEqual(expect.arrayContaining(["Buss 53 ·", "7 min"]));
});

test.describe("a tap or click on the list", () => {
  test.use({ hasTouch: true });
  for (const press of ["tap", "click"]) {
    test(`${press}: a mapped Down keeps its dashboard action`, async ({ page }) => {
      await page.setViewportSize(WALL);
      await openDashboard(page, {
        mode: "vertical",
        position: "left",
        tiles: MANY,
        mappings: { KEY_DOWN: "mode_settings" },
      });
      await page.locator(".status__cell").first()[press]();
      await expect(page.locator(VIEW)).not.toBeFocused();
      await page.keyboard.press("ArrowDown");
      await expect(page).toHaveURL(/settings/);
    });
  }
});

const part = (size, sizePx) => ({ visible: true, size, sizePx });
const ids = TILES.map(tile => `tile:${tile.id}`);
const ZONES = {
  "Centre with the tiles": {
    left: ["logo"],
    center: ["time", "date", ...ids],
    right: ["status"],
  },
  "Right with the tiles": { left: ["logo"], center: ["time"], right: ["date", ...ids, "status"] },
  "Right with the time": { left: ["logo"], center: [], right: ["time", "date", ...ids, "status"] },
  "Left with the time": { left: ["logo", "time", "date"], center: [], right: [...ids, "status"] },
};

test.describe("a large clock on a phone: the date in", () => {
  for (const position of ["top", "bottom"]) {
    for (const [zone, zones] of Object.entries(ZONES)) {
      for (const scale of [1, 1.15]) {
        test(`${zone}, ${position}, text ${scale}: the menu stays on the screen`, async ({
          page,
        }) => {
          await page.setViewportSize(SIZES[0]);
          await openDashboard(page, {
            mode: "horizontal",
            position,
            shape: { scale },
            design: { horizontal: { zones, parts: { time: part("xl", 32), date: part("l", 18) } } },
          });
          const past = await page.locator(".clock-bar-horizontal").evaluate(bar => {
            const frame = bar.getBoundingClientRect();
            return [...bar.querySelectorAll("*")]
              .filter(child => {
                const box = child.getBoundingClientRect();
                return box.width && (box.left < frame.left - 0.5 || box.right > frame.right + 0.5);
              })
              .map(child => child.className.toString());
          });
          expect(past).toEqual([]);
          const px = await page
            .locator(".clock-bar-horizontal .clock-time")
            .evaluate(time => parseFloat(getComputedStyle(time).fontSize));
          expect(px).toBeCloseTo(32 * scale, 0);
          // In Centre the date goes under the time; the menu keeps its place
          // beside a date in its own zone, so the bar stays low.
          const box = part => page.locator(`.clock-bar-horizontal ${part}`).boundingBox();
          const [time, date, menu] = await Promise.all(
            [".clock-time", ".clock-date", ".bar-action-cluster"].map(box)
          );
          if (zones.center.includes("date")) {
            expect(date.y).toBeGreaterThanOrEqual(time.y + time.height - 1);
          } else {
            const middle = menu.y + menu.height / 2;
            expect(middle).toBeGreaterThan(date.y);
            expect(middle).toBeLessThan(date.y + date.height);
          }
          for (const drawn of [".clock-time", ".clock-date", ".bar-action-cluster"]) {
            await expect(page.locator(`.clock-bar-horizontal ${drawn}`)).toBeInViewport({
              ratio: 1,
            });
          }
        });
      }
    }
  }
});

test("a retry or a placeholder still counts as a row", async ({ page }) => {
  await page.setViewportSize(WALL);
  await openDashboard(page, {
    mode: "vertical",
    position: "left",
    tiles: [...MANY, { id: "long", items: [row("Last", "one")] }],
  });
  // What PluginStatusbarItems draws when a tile's code did not load.
  await page.locator("[data-fit-tile='long']").evaluate(tile => {
    const retry = document.createElement("button");
    retry.textContent = "↻";
    retry.dataset.fitTile = "long";
    retry.style.minHeight = "44px";
    tile.replaceWith(retry);
  });
  await page.waitForTimeout(200);
  await expect(page.locator(".clock-bar-tiles__more")).toHaveText(
    `+${(await measure(page)).below + 1} more`
  );
});
