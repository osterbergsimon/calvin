/**
 * CLV-519: at the 800x480 week view a day cell clips its event list. A chip
 * focused at the bottom of that list used to stay partly under the clip: the
 * browser's focus scroll lands on a whole-pixel offset and the list's rounded
 * scroll height leave up to a couple of pixels (and with them the bottom of the
 * chip's inset focus ring) outside the cell. Every focused chip must end up
 * fully inside the list, also with effects=full (what Auto gives a plain
 * browser), where long titles used to rewrap while the chips' focus styles
 * were still transitioning. A tap or click must not scroll the list at all: it
 * is `overflow: hidden`, so touch cannot scroll it back.
 */

import { expect } from "@playwright/test";
import { test } from "./phone/fixtures/phone-audit.js";
import { installApiMock } from "./phone/fixtures/api-mock.js";
import { gotoDashboard } from "./phone/fixtures/navigation.js";

const KIOSK_CONFIG = {
  dashboardScreens: {
    version: 2,
    activeScreenId: "kiosk",
    screens: [
      {
        id: "kiosk",
        name: "Kiosk",
        layout: {
          version: 1,
          preset: "single",
          regions: [
            {
              id: "region-1",
              kind: "calendar",
              instanceIds: [],
              size: 100,
              view: { mode: "week", rolling: false, weeks: 4, days: 7 },
            },
          ],
        },
        activeRegionId: "region-1",
      },
    ],
  },
  availableScreens: ["kiosk"],
  defaultScreenId: "kiosk",
};

const pad = n => String(n).padStart(2, "0");
const localDay = () => {
  const now = new Date();
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
};

// More events than a 800x480 day cell can show, so the list has to clip.
const EVENT_COUNT = 20;
const SHORT_TITLES = Array.from({ length: EVENT_COUNT }, (_, i) => `Event ${i + 1}`);
// Titles of different lengths, so a chip whose text box narrows even by a
// fraction of a pixel mid-transition can wrap onto another line.
const LONG_TITLES = Array.from(
  { length: 16 },
  (_, i) =>
    [
      "Quarterly planning review with the whole family and the neighbours",
      "Gym",
      "Dentist appointment downtown",
    ][i % 3]
);

const dayEvents = titles => {
  const day = localDay();
  return titles.map((title, i) => ({
    id: `event-${i}`,
    title,
    start: `${day}T09:${pad(i)}:00`,
    end: `${day}T09:${pad(i)}:30`,
    all_day: false,
    source: "src-family",
  }));
};

/** Open the week view with one overflowing day and return its chips. */
const openOverflowingDay = async (page, { titles = SHORT_TITLES, effects } = {}) => {
  const events = dayEvents(titles);
  await installApiMock(page, {
    config: effects ? { ...KIOSK_CONFIG, effectsLevel: effects } : KIOSK_CONFIG,
    overrides: [
      [
        /^\/api\/calendar\/events$/,
        (route, { method }) => (method === "GET" ? route.fulfill({ json: { events } }) : false),
      ],
    ],
  });
  await gotoDashboard(page);

  const cell = page.locator(".calendar-day", { has: page.locator(".event-item") }).first();
  await expect(cell).toBeVisible();
  const chips = cell.locator(".event-item");
  await expect(chips).toHaveCount(titles.length);
  return { list: cell.locator(".day-events"), chips };
};

/**
 * The focused chip must be fully inside the list once its styles have settled.
 * Which frames a transition gets painted on depends on the machine, so the
 * spec steps through them itself, laying the list out on each: a layout that
 * shrinks mid-transition clamps the scroll offset for good.
 */
const expectChipRevealed = async (chip, label) => {
  await expect(chip, `${label} focused`).toBeFocused();
  const box = await chip.evaluate(async node => {
    const list = node.closest(".day-events");
    const animations = list.getAnimations({ subtree: true });
    animations.forEach(animation => animation.pause());
    for (const progress of [0.25, 0.5, 0.75]) {
      for (const animation of animations) {
        animation.currentTime = progress * animation.effect.getComputedTiming().duration;
      }
      list.getBoundingClientRect();
      void list.scrollTop;
    }
    animations.forEach(animation => animation.finish());
    // transitionend is delivered with the next rendered frame.
    const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
    await frame();
    await frame();
    const c = node.getBoundingClientRect();
    const l = list.getBoundingClientRect();
    return { chipTop: c.top, chipBottom: c.bottom, listTop: l.top, listBottom: l.bottom };
  });
  expect(box.chipTop, `${label} top inside the event list`).toBeGreaterThanOrEqual(
    box.listTop - 0.5
  );
  expect(box.chipBottom, `${label} bottom inside the event list`).toBeLessThanOrEqual(
    box.listBottom + 0.5
  );
};

/** Walk the calendar's own focus order (remote/keyboard), both ways and by jumps. */
const walkChips = async (page, chips, count) => {
  await page.locator(".calendar-view").focus();
  for (let i = 0; i < count; i += 1) {
    await page.keyboard.press("ArrowRight");
    await expectChipRevealed(chips.nth(i), `ArrowRight chip ${i}`);
  }
  for (let i = count - 2; i >= 0; i -= 1) {
    await page.keyboard.press("ArrowLeft");
    await expectChipRevealed(chips.nth(i), `ArrowLeft chip ${i}`);
  }
  await page.keyboard.press("End");
  await expectChipRevealed(chips.nth(count - 1), "End");
  await page.keyboard.press("Home");
  await expectChipRevealed(chips.nth(0), "Home");
};

test.describe("focused calendar chip in an overflowing day cell", () => {
  test.use({ viewport: { width: 800, height: 480 } });

  test("is kept fully inside the clipped event list", async ({ page }) => {
    const { chips } = await openOverflowingDay(page);
    await walkChips(page, chips, EVENT_COUNT);
  });

  test("stays inside the list with long titles and full effects", async ({ page }) => {
    const { chips } = await openOverflowingDay(page, { titles: LONG_TITLES, effects: "full" });
    await expect(page.locator("html")).toHaveAttribute("data-effects", "full");
    await walkChips(page, chips, LONG_TITLES.length);
  });

  test("is revealed when Tab moves the focus", async ({ page }) => {
    const { chips } = await openOverflowingDay(page);
    await chips.nth(0).focus();
    for (let i = 1; i < EVENT_COUNT; i += 1) {
      await page.keyboard.press("Tab");
      await expectChipRevealed(chips.nth(i), `Tab chip ${i}`);
    }
  });
});

test.describe("pointer activation of a clipped calendar chip", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  /**
   * Scroll the list so the first chip reaching past its bottom edge is cut off
   * by 10px, and give the visible middle of that chip. Locator click/tap would
   * scroll it into view first, so the specs press coordinates.
   */
  const HIDDEN = 10;
  const clipChip = async list => {
    const target = await list.evaluate((node, hidden) => {
      const chips = [...node.querySelectorAll(".event-item")];
      const past = chip =>
        chip.getBoundingClientRect().bottom - node.getBoundingClientRect().bottom;
      const index = chips.findIndex(chip => past(chip) >= hidden);
      if (index === -1) return null;
      node.scrollTop += Math.round(past(chips[index]) - hidden);
      const l = node.getBoundingClientRect();
      const c = chips[index].getBoundingClientRect();
      return {
        index,
        scrollTop: node.scrollTop,
        cut: c.bottom - l.bottom,
        x: c.left + c.width / 2,
        y: (c.top + l.bottom) / 2,
      };
    }, HIDDEN);
    expect(target?.cut, "a chip cut off at the bottom of the list").toBeGreaterThan(HIDDEN / 2);
    return target;
  };

  for (const pointer of ["tap", "click"]) {
    test(`a ${pointer} opens the event and leaves the list where it was`, async ({ page }) => {
      const { list } = await openOverflowingDay(page);
      const target = await clipChip(list);

      if (pointer === "tap") await page.touchscreen.tap(target.x, target.y);
      else await page.mouse.click(target.x, target.y);
      const panel = page.locator(".event-detail-panel");
      await expect(panel).toBeVisible();
      await expect(panel).toContainText(`Event ${target.index + 1}`);
      await panel.getByRole("button", { name: "Close", exact: true }).click();
      await expect(panel).toBeHidden();

      expect(await list.evaluate(node => node.scrollTop)).toBe(target.scrollTop);
    });
  }

  test("a remote still reveals chips after a tap", async ({ page }) => {
    const { list, chips } = await openOverflowingDay(page);
    const target = await clipChip(list);
    await page.touchscreen.tap(target.x, target.y);
    const panel = page.locator(".event-detail-panel");
    await panel.getByRole("button", { name: "Close", exact: true }).tap();
    await expect(panel).toBeHidden();

    await page.keyboard.press("End");
    await expectChipRevealed(chips.nth(EVENT_COUNT - 1), "End after a tap");
    await page.keyboard.press("ArrowLeft");
    await expectChipRevealed(chips.nth(EVENT_COUNT - 2), "ArrowLeft after a tap");
    await page.keyboard.press("Home");
    await expectChipRevealed(chips.nth(0), "Home after a tap");
  });
});
