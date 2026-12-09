/**
 * calvin-49ev: Auto density fits as many event rows as a month cell has room
 * for. It used to stay at one row: the density observer watched a day's
 * self-sized `.mv-timed` (0px on an empty day, one row on a busy one), so a
 * roomy cell showed one event and "+N more" above empty space.
 *
 * Measured, not asserted from the code: a cell with a "+N more" has no room
 * left for one more row, a week's busy cells show the same number of rows, and
 * shown + hidden is what the day has.
 */
import { expect } from "@playwright/test";
import { test } from "./phone/fixtures/phone-audit.js";
import { installApiMock, sampleConfig } from "./phone/fixtures/api-mock.js";
import { KIOSK, KIOSK_ID, PHONE } from "./phone/fixtures/navigation.js";

test.use({ timezoneId: "Europe/Stockholm" });

const NOW = new Date("2026-12-09T11:00:00Z");

// Dec 2026: days with 0 / 1 / 2 / 3 / 5 events, one of them a holiday (25).
const COUNTS = { 2: 1, 3: 2, 4: 3, 7: 5, 8: 3, 9: 2, 10: 5, 15: 4, 23: 6, 25: 5, 26: 3 };

const EVENTS = Object.entries(COUNTS).flatMap(([day, n]) =>
  Array.from({ length: n }, (_, i) => ({
    id: `e${day}-${i}`,
    title: `Event ${day}.${i + 1}`,
    start: new Date(Date.UTC(2026, 11, Number(day), 6 + i * 2)).toISOString(),
    end: new Date(Date.UTC(2026, 11, Number(day), 7 + i * 2)).toISOString(),
    all_day: false,
    color: "#275f86",
  }))
);

async function openMonth(page) {
  const screens = structuredClone(sampleConfig.dashboardScreens);
  screens.screens[0].layout.regions[0].view = { mode: "month", rolling: false };
  await page.clock.setFixedTime(NOW);
  await installApiMock(page, { config: { holidaysCountry: "SE", dashboardScreens: screens } });
  await page.route("**/api/calendar/events**", route =>
    route.fulfill({ json: { events: EVENTS } })
  );
  await page.goto(`/?kiosk=${KIOSK_ID}`);
  await expect(page.locator(".calendar-day.red-day").first()).toBeVisible();
  await expect(page.locator(".calendar-weeks .timed-event").first()).toBeVisible();
}

// What each current-month cell shows, measured in the browser.
const measureCells = page =>
  page.evaluate(() =>
    [...document.querySelectorAll(".calendar-weeks .week-days")].map(week =>
      [...week.querySelectorAll(".calendar-day")]
        .filter(c => !c.classList.contains("other-month"))
        .map(c => {
          const box = c.getBoundingClientRect();
          const rows = [...c.querySelectorAll(".timed-event")].map(r => r.getBoundingClientRect());
          const more = c.querySelector(".month-more-count");
          const last = rows.at(-1);
          return {
            day: Number(c.querySelector(".day-number").textContent),
            shown: rows.length,
            hidden: more ? Number(more.textContent.match(/\d+/)[0]) : 0,
            rowH: rows[0]?.height ?? 0,
            spare: last ? box.bottom - last.bottom : box.height,
            overflow: last ? last.bottom - box.bottom : 0,
          };
        })
    )
  );

// The count follows a ResizeObserver, which settles over a frame or two (more on
// WebKit): read the cells again until two reads agree.
async function settledCells(page) {
  let last = JSON.stringify(await measureCells(page));
  for (let i = 0; i < 40; i++) {
    await page.waitForTimeout(100);
    const now = JSON.stringify(await measureCells(page));
    if (now === last) break;
    last = now;
  }
  return JSON.parse(last);
}

function checkDensity(cells) {
  const all = cells.flat();
  for (const c of all) {
    expect(c.shown + c.hidden, `day ${c.day}: shown + hidden is what it has`).toBe(
      COUNTS[c.day] ?? 0
    );
    expect(c.overflow, `day ${c.day}: its rows fit the cell`).toBeLessThanOrEqual(0.5);
    if (c.hidden > 0) {
      // No room left for one more row (plus its 2px gap and the cell's padding).
      expect(c.spare, `day ${c.day}: ${c.hidden} hidden above ${c.spare}px free`).toBeLessThan(
        c.rowH + 2 + 8
      );
    }
  }
  // A week's cells that have more than the fit show the same number of rows.
  for (const week of cells) {
    const full = week.filter(c => c.hidden > 0 && c.day !== 25).map(c => c.shown);
    expect(new Set(full).size, `rows across a week: ${full}`).toBeLessThanOrEqual(1);
  }
}

for (const [label, viewport] of [
  ["1280x800", { width: 1280, height: 800 }],
  ["800x480 (the wall)", KIOSK],
  ["390x844", PHONE],
]) {
  test.describe(label, () => {
    test.use({ viewport });

    test("each cell shows as many rows as fit, and the count matches what is hidden", async ({
      page,
    }) => {
      await openMonth(page);
      const cells = await settledCells(page);
      checkDensity(cells);
      const busy = cells.flat().find(c => c.day === 7);
      if (viewport.width === 1280) {
        expect(busy.shown, "a roomy 1280 cell shows more than one row").toBeGreaterThan(1);
      }
    });
  });
}
