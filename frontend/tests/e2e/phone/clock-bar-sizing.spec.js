/**
 * How big a clock bar may get.
 *
 * calvin-p2g5: the side bar is capped, so wide tiles wrap (and scroll) inside
 * it instead of covering the dashboard; those cases are in
 * ../clock-bar-side-bar.spec.js, which also runs in WebKit. Here: the swipe,
 * which only Chromium can be sent. calvin-n12y: a top or bottom bar with
 * a large clock stays inside its own box on a phone. Every route is mocked.
 */
import { expect } from "@playwright/test";
import { test } from "./fixtures/phone-audit.js";
import { installApiMock } from "./fixtures/api-mock.js";
import {
  TILES,
  cellCount,
  openDashboard,
  overrides,
  shapeTheme,
  unreadable,
} from "../fixtures/clock-bar.js";
import { gotoSettings, expectSettingsReady, selectCategory } from "./fixtures/navigation.js";

test.describe("side clock bar with four wide tiles", () => {
  test("a finger can scroll to the last tile on the wall panel", async ({ page }) => {
    await page.setViewportSize({ width: 800, height: 480 });
    await openDashboard(page, { mode: "vertical", position: "left", shape: { scale: 1.15 } });
    const last = page.locator(".status__cell").last();
    await expect(last).not.toBeInViewport({ ratio: 1 });
    const box = await page.locator(".clock-bar-vertical [data-tile-scroll]").boundingBox();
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
    await expect(editor.locator(".status__cell")).toHaveCount(cellCount(TILES));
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

  test("names the side bar's tiles that are out of view, and brings one in", async ({ page }) => {
    const editor = await openEditor(page, true);
    const hidden = await editor.locator(".clock-bar-vertical [data-tile-scroll]").evaluate(view => {
      const bottom = view.getBoundingClientRect().bottom + 1;
      return [...view.querySelectorAll("[data-part-id]")]
        .filter(chip =>
          [...chip.querySelectorAll(".status__cell")].some(
            cell => cell.getBoundingClientRect().bottom > bottom
          )
        )
        .map(chip => chip.dataset.partId);
    });
    expect(hidden.length).toBeGreaterThan(0);
    const note = editor.locator('[data-test="clock-bar-unfit"]');
    await expect(note).toContainText("Out of view until you scroll");
    const named = await note
      .locator("[data-part-id]")
      .evaluateAll(chips => chips.map(chip => chip.dataset.partId));
    expect(named).toEqual(hidden);
    await expect(editor.locator(".clock-bar-vertical .clock-bar-tiles__more")).toHaveText(
      /^\+\d+ more$/
    );

    const last = hidden[hidden.length - 1];
    await note.locator(`[data-part-id="${last}"]`).click();
    const inView = () =>
      editor.locator(`.clock-bar-chip[data-part-id="${last}"]`).evaluate(chip => {
        const box = chip.getBoundingClientRect();
        const view = chip.closest("[data-tile-scroll]").getBoundingClientRect();
        return box.top >= view.top - 1 && box.bottom <= view.bottom + 1;
      });
    await expect.poll(inView).toBe(true);
  });

  test("the side bar's scrolling list leaves room for a chip's outline", async ({ page }) => {
    const editor = await openEditor(page, true);
    const room = await editor.locator(".clock-bar-vertical [data-tile-scroll]").evaluate(view => {
      const scale = view.getBoundingClientRect().width / view.offsetWidth;
      const frame = view.getBoundingClientRect();
      const boxes = [...view.querySelectorAll("[data-part-id]")].map(c =>
        c.getBoundingClientRect()
      );
      return {
        left: Math.min(...boxes.map(box => box.left - frame.left)) / scale,
        right: Math.min(...boxes.map(box => frame.right - box.right)) / scale,
        top: (boxes[0].top - frame.top) / scale,
      };
    });
    // A selected or focused chip draws 2px of outline, 2px outside its box.
    for (const side of ["left", "right", "top"]) expect(room[side]).toBeGreaterThanOrEqual(3.9);
  });

  test("the top bar with a large clock stays inside its box", async ({ page }) => {
    const editor = await openEditor(page, false);
    const over = await editor
      .locator(".clock-bar-horizontal .clock-bar-outer")
      .evaluate(line => line.scrollWidth - line.clientWidth);
    expect(over).toBeLessThanOrEqual(0);
  });
});
