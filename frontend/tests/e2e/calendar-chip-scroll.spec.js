/**
 * CLV-519: at the 800x480 week view a day cell clips its event list. A chip
 * focused at the bottom of that list used to stay partly under the clip: the
 * browser's focus scroll lands on a whole-pixel offset and the list's rounded
 * scroll height leave up to a couple of pixels (and with them the bottom of the
 * chip's inset focus ring) outside the cell. Every focused chip must end up
 * fully inside the list.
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
const dayEvents = () => {
  const day = localDay();
  return Array.from({ length: EVENT_COUNT }, (_, i) => ({
    id: `event-${i}`,
    title: `Event ${i + 1}`,
    start: `${day}T09:${pad(i)}:00`,
    end: `${day}T09:${pad(i)}:30`,
    all_day: false,
    source: "src-family",
  }));
};

test.describe("focused calendar chip in an overflowing day cell", () => {
  test.use({ viewport: { width: 800, height: 480 } });

  test("is kept fully inside the clipped event list", async ({ page }) => {
    const events = dayEvents();
    await installApiMock(page, {
      config: KIOSK_CONFIG,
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
    await expect(chips).toHaveCount(EVENT_COUNT);

    // Remote/keyboard navigation: the calendar's own focus walk, chip by chip.
    await page.locator(".calendar-view").focus();
    for (let i = 0; i < EVENT_COUNT; i += 1) {
      await page.keyboard.press("ArrowRight");
      await expect(chips.nth(i)).toBeFocused();

      const box = await chips.nth(i).evaluate(chip => {
        const list = chip.closest(".day-events");
        const c = chip.getBoundingClientRect();
        const l = list.getBoundingClientRect();
        return {
          chipTop: c.top,
          chipBottom: c.bottom,
          listTop: l.top,
          listBottom: l.bottom,
          scrollTop: list.scrollTop,
        };
      });
      expect(box.chipTop, `chip ${i} top inside the event list`).toBeGreaterThanOrEqual(
        box.listTop - 0.5
      );
      expect(box.chipBottom, `chip ${i} bottom inside the event list`).toBeLessThanOrEqual(
        box.listBottom + 0.5
      );
    }
  });
});
