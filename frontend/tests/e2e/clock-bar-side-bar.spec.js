/**
 * The clock bar's size and what it does when its tiles do not all fit. Runs in
 * Chromium and in WebKit, the engine of the cog kiosks (CLV-596). Every route is
 * mocked. Swiping is in phone/clock-bar-sizing.spec.js.
 */
import { expect, test } from "@playwright/test";
import { MANY, TILES, openDashboard, unreadable } from "./fixtures/clock-bar.js";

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
});

const WALL = { width: 800, height: 480 };
const VIEW = ".clock-bar-vertical [data-tile-scroll]";

// The list as drawn: how many rows are whole, cut at the lower edge, or below it.
const listState = page =>
  page.evaluate(selector => {
    const view = document.querySelector(selector);
    const frame = view.getBoundingClientRect();
    const rows = [...view.querySelectorAll(".status__cell")].map(cell =>
      cell.getBoundingClientRect()
    );
    const more = view.parentElement.querySelector(".clock-bar-tiles__more");
    const shown =
      more.getClientRects().length > 0 && getComputedStyle(more).visibility !== "hidden";
    const last = rows[rows.length - 1];
    return {
      top: view.scrollTop,
      cut: rows.filter(r => r.top < frame.bottom - 1 && r.bottom > frame.bottom + 1).length,
      whole: rows.filter(r => r.top >= frame.top - 1 && r.bottom <= frame.bottom + 1).length,
      below: rows.filter(r => r.bottom > frame.bottom + 1).length,
      count: shown ? more.textContent.trim() : "",
      // What the list would need, and what it has with the count's own room.
      needs: last.bottom + view.scrollTop - frame.top,
      room: (shown ? more.getBoundingClientRect().bottom : frame.bottom) - frame.top,
      shade: view.classList.contains("calvin-plugin-scroll-shade--block"),
      cue: view.parentElement.classList.contains("is-scrolled"),
    };
  }, VIEW);

test.describe("a side bar too short for its tiles", () => {
  for (const [label, tiles, scale] of [
    ["the four sample tiles, text 1.15", TILES, 1.15],
    ["eighteen rows", MANY, 1],
  ]) {
    test(`${label}: says how many more, on whole rows`, async ({ page }) => {
      await page.setViewportSize(WALL);
      await openDashboard(page, { mode: "vertical", position: "left", tiles, shape: { scale } });
      const rest = await listState(page);
      expect(rest.below).toBeGreaterThan(0);
      expect(rest.whole).toBeGreaterThan(0);
      expect(rest.cut).toBe(0);
      expect(rest.count).toBe(`+${rest.below} more`);
      expect(rest.shade).toBe(true);
      expect(rest.cue).toBe(false);
      // The time and the menu keep their place on the screen.
      await expect(page.locator(".clock-bar-vertical .clock-time")).toBeInViewport({ ratio: 1 });
      await expect(page.locator(".clock-bar-vertical .bar-action-cluster")).toBeInViewport({
        ratio: 1,
      });
    });
  }

  test("a mouse wheel moves it, and the signs follow", async ({ page }) => {
    await page.setViewportSize(WALL);
    await openDashboard(page, { mode: "vertical", position: "left", shape: { scale: 1.15 } });
    await page.locator(VIEW).hover();
    await page.mouse.wheel(0, 2000);
    await expect.poll(async () => (await listState(page)).below).toBe(0);
    const end = await listState(page);
    expect(end.count).toBe("");
    expect(end.shade).toBe(false);
    expect(end.cue).toBe(true);
  });

  test("says nothing when every tile fits", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await openDashboard(page, { mode: "vertical", position: "left" });
    const state = await listState(page);
    expect(state).toMatchObject({ below: 0, count: "", shade: false, cue: false });
    await expect(page.locator(VIEW)).not.toHaveAttribute("tabindex");
  });

  test("the count never pushes out a tile that would fit in its place", async ({ page }) => {
    await openDashboard(page, { mode: "vertical", position: "left" });
    const seen = new Set();
    for (let height = 400; height <= 700; height += 7) {
      await page.setViewportSize({ width: 800, height });
      await page.waitForTimeout(60);
      const state = await listState(page);
      seen.add(state.count);
      expect(state.cut, `cut at ${height}`).toBe(0);
      if (state.count) {
        expect(state.count, `at ${height}`).toBe(`+${state.below} more`);
        // Whole rows leave slack the count may sit in, so compare the room the
        // bar gives the list, not the box it took.
        const free = await page.evaluate(selector => {
          const list = document.querySelector(selector).parentElement;
          const zone = list.closest(".clock-bar-zone");
          const bar = zone.closest(".clock-bar-vertical");
          const style = getComputedStyle(bar);
          const inner =
            bar.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
          const others = [...bar.querySelectorAll(".clock-bar-zone")]
            .filter(z => z !== zone)
            .reduce((sum, z) => {
              const kids = [...z.children].map(k => k.getBoundingClientRect());
              return sum + (kids.length ? kids[kids.length - 1].bottom - kids[0].top : 0);
            }, 0);
          const siblings = [...zone.children]
            .filter(el => el !== list)
            .reduce((sum, el) => sum + el.getBoundingClientRect().height + 12, 0);
          return inner - others - siblings - 2 * parseFloat(style.rowGap);
        }, VIEW);
        expect(state.needs, `needless count at ${height}`).toBeGreaterThan(free);
      } else {
        expect(state.below, `silent at ${height}`).toBe(0);
      }
    }
    expect(seen.has("")).toBe(true);
    expect(seen.size).toBeGreaterThan(2);
  });

  test("new values while it is scrolled leave it where it was", async ({ page }) => {
    await page.setViewportSize(WALL);
    await openDashboard(page, { mode: "vertical", position: "left", tiles: MANY });
    // By key, onto a row: WebKit snaps a synthetic wheel only at the next layout.
    await page.locator(VIEW).focus();
    for (let i = 0; i < 4; i += 1) await page.keyboard.press("ArrowDown");
    await expect.poll(async () => (await listState(page)).top).toBeGreaterThan(60);
    await page.waitForTimeout(300);
    const { top } = await listState(page);
    await page.evaluate(() => {
      document.querySelectorAll(".status__cell-part")[1].firstChild.data = "8 min";
    });
    await page.waitForTimeout(200);
    await expect(page.locator(".status__cell-value").first()).toHaveText("Buss 0 · 8 min");
    expect(Math.abs((await listState(page)).top - top)).toBeLessThanOrEqual(1);
  });
});

test.describe("a side bar's tiles from a keyboard or a remote", () => {
  const mappings = { KEY_DOWN: "mode_settings", KEY_UP: "mode_settings" };

  test("Tab reaches the list, Up and Down walk every tile", async ({ page }) => {
    await page.setViewportSize(WALL);
    await openDashboard(page, {
      mode: "vertical",
      position: "left",
      shape: { scale: 1.15 },
      mappings,
    });
    const view = page.locator(VIEW);
    const focused = () => view.evaluate(el => el === document.activeElement);
    for (let i = 0; i < 12 && !(await focused()); i += 1) await page.keyboard.press("Tab");
    expect(await focused()).toBe(true);
    await expect(view).toHaveAccessibleName(/^Clock bar tiles, \d+ more rows? below$/);
    const ring = await view.evaluate(el => getComputedStyle(el.parentElement).outlineStyle);
    expect(ring).toBe("solid");

    const seen = new Set();
    const note = async () => {
      const names = await view.evaluate(el => {
        const frame = el.getBoundingClientRect();
        return [...el.querySelectorAll(".status__cell")]
          .filter(cell => {
            const box = cell.getBoundingClientRect();
            return box.top >= frame.top - 1 && box.bottom <= frame.bottom + 1;
          })
          .map(cell => cell.textContent.trim());
      });
      names.forEach(name => seen.add(name));
    };
    await note();
    for (let i = 0; i < 6; i += 1) {
      await page.keyboard.press("ArrowDown");
      await page.waitForTimeout(80);
      await note();
    }
    expect(seen.size).toBe(6);
    expect((await listState(page)).below).toBe(0);
    for (let i = 0; i < 6; i += 1) await page.keyboard.press("ArrowUp");
    await expect.poll(async () => (await listState(page)).top).toBe(0);
    expect(new URL(page.url()).pathname).toBe("/");
  });

  test("a mapped key keeps its dashboard action elsewhere", async ({ page }) => {
    await page.setViewportSize(WALL);
    await openDashboard(page, {
      mode: "vertical",
      position: "left",
      shape: { scale: 1.15 },
      mappings,
    });
    await page.keyboard.press("ArrowDown");
    await expect(page).toHaveURL(/settings/);
  });
});

test.describe("the date beside tiles in a crowded top bar", () => {
  const part = sizePx => ({ visible: true, size: "m", sizePx });
  const tiles = TILES.map(tile => `tile:${tile.id}`);
  for (const [zone, zones] of [
    ["Centre", { left: ["logo"], center: ["time", "date", ...tiles], right: ["status"] }],
    ["Right", { left: ["logo"], center: ["time"], right: ["date", ...tiles, "status"] }],
  ]) {
    test(`${zone}: the date stays on one line`, async ({ page }) => {
      await page.setViewportSize(WALL);
      await openDashboard(page, {
        mode: "horizontal",
        position: "top",
        design: { horizontal: { zones, parts: { time: part(16), date: part(14) } } },
      });
      const lines = await page.locator(".clock-bar-horizontal .clock-date").evaluate(date => {
        const range = document.createRange();
        range.selectNodeContents(date);
        return new Set([...range.getClientRects()].map(box => Math.round(box.top))).size;
      });
      expect(lines).toBe(1);
    });
  }
});
