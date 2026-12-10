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
          const list = c.querySelector(".mv-timed").getBoundingClientRect();
          return {
            clip: last ? last.bottom - list.bottom : 0,
            day: Number(c.querySelector(".day-number").textContent),
            shown: rows.length,
            hidden: more ? Number(more.textContent.match(/\d+/)[0]) : 0,
            rowH: rows[0]?.height ?? 0,
            // The title clips its overflow for the ellipsis, so a short line
            // cuts the descenders (g, j, p, q, y). Its box and scroll heights
            // are both the line's, so the line itself is what to measure.
            titleLine: Math.min(
              ...[...c.querySelectorAll(".timed-title")].map(t => {
                const s = getComputedStyle(t);
                return parseFloat(s.lineHeight) / parseFloat(s.fontSize);
              })
            ),
            spare: last ? box.bottom - last.bottom : box.height,
            overflow: last ? last.bottom - box.bottom : 0,
          };
        })
    )
  );

// The count follows a ResizeObserver, which settles over a frame or two (more on
// WebKit): read the cells again until four reads 100ms apart agree. A test that
// waits for a particular state asserts it with expect.poll instead.
async function settledCells(page) {
  let last = JSON.stringify(await measureCells(page));
  let same = 0;
  for (let i = 0; i < 60 && same < 3; i++) {
    await page.waitForTimeout(100);
    const now = JSON.stringify(await measureCells(page));
    same = now === last ? same + 1 : 0;
    last = now;
  }
  return JSON.parse(last);
}

// Line height over font size under which the title's clip reaches the glyphs.
const MIN_TITLE_LINE = 1.15;

function checkDensity(cells) {
  const all = cells.flat();
  for (const c of all) {
    expect(c.shown + c.hidden, `day ${c.day}: shown + hidden is what it has`).toBe(
      COUNTS[c.day] ?? 0
    );
    expect(c.overflow, `day ${c.day}: its rows fit the cell`).toBeLessThanOrEqual(0.5);
    // calvin-fi4p: the list clips what overflows it, so a row that ends below
    // the list loses its bottom (the today cell's title was cut in half).
    expect(
      c.clip,
      `day ${c.day}: its last row ends ${c.clip}px below its list`
    ).toBeLessThanOrEqual(0.5);
    // A cell with no rows has no title: Infinity, which JSON turns into null.
    if (c.shown > 0) {
      expect(c.titleLine, `day ${c.day}: its title keeps its descenders`).toBeGreaterThanOrEqual(
        MIN_TITLE_LINE
      );
    }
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
  // A wall a little narrower than 800 (a scrollbar, another font): the day
  // number and its "+N more" no longer share a line, the header is 12px
  // taller and the list has room for 16px of rows.
  ["760x480 (a narrower wall)", { width: 760, height: 480 }],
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

// calvin-fi4p, the wall in both themes: no cell clips its row, today included.
for (const scheme of ["light", "dark"]) {
  test.describe(`800x480 ${scheme}`, () => {
    test.use({ viewport: KIOSK, colorScheme: scheme });

    test("no busy cell clips its row, today included", async ({ page }) => {
      await openMonth(page);
      const cells = (await settledCells(page)).flat();
      const today = cells.find(c => c.day === 9);
      expect(today.shown, "today shows its row").toBeGreaterThan(0);
      for (const c of cells) expect(c.clip, `day ${c.day}`).toBeLessThanOrEqual(0.5);
    });
  });
}

// calvin-fi4p m1: with every rendered day a holiday there was no cell to
// measure, and Auto kept the one row it starts with however roomy the cells.
test.describe("a month that is all holidays", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("Auto still follows the cell height", async ({ page }) => {
    const screens = structuredClone(sampleConfig.dashboardScreens);
    screens.screens[0].layout.regions[0].view = { mode: "month", rolling: false };
    await page.clock.setFixedTime(new Date("2021-02-10T11:00:00Z"));
    await installApiMock(page, { config: { holidaysCountry: "SE", dashboardScreens: screens } });
    await page.route("**/api/holidays**", route => {
      const u = new URL(route.request().url());
      const out = [];
      for (let d = new Date(`${u.searchParams.get("start")}T12:00:00Z`); ; ) {
        const date = d.toISOString().slice(0, 10);
        if (date > u.searchParams.get("end")) break;
        out.push({ date, name: "Holiday", local_name: "Holiday", types: ["Public"] });
        d.setUTCDate(d.getUTCDate() + 1);
      }
      return route.fulfill({ json: out });
    });
    const events = Array.from({ length: 6 }, (_, i) => ({
      id: `f${i}`,
      title: `Event ${i + 1}`,
      start: new Date(Date.UTC(2021, 1, 10, 6 + i)).toISOString(),
      end: new Date(Date.UTC(2021, 1, 10, 7 + i)).toISOString(),
      all_day: false,
      color: "#275f86",
    }));
    await page.route("**/api/calendar/events**", route => route.fulfill({ json: { events } }));
    await page.goto(`/?kiosk=${KIOSK_ID}`);
    await expect(page.locator(".calendar-day.red-day").first()).toBeVisible();
    await expect(page.locator(".calendar-weeks .timed-event").first()).toBeVisible();
    // The count follows the cell's height over several frames (WebKit shows a
    // clipped row on the way): wait for the state, not for a quiet moment.
    const day10 = async () => (await measureCells(page)).flat().find(c => c.day === 10);
    await expect
      .poll(async () => {
        const c = await day10();
        return c.shown > 1 && c.clip <= 0.5;
      })
      .toBe(true);
    const cells = (await settledCells(page)).flat();
    const busy = cells.find(c => c.day === 10);
    expect(busy.shown + busy.hidden).toBe(6);
    expect(busy.shown, "a roomy cell shows more than the one starting row").toBeGreaterThan(1);
    for (const c of cells) expect(c.clip, `day ${c.day}`).toBeLessThanOrEqual(0.5);
  });
});

// calvin-fi4p m2: the gallery's fixed 66x58 cells give a list of about 14.5px,
// today included, whatever the font, so these fail before the fix on any machine, which
// the 760/800 viewports above only do where the header happens to wrap.
test.describe("the gallery's narrow wall cells", () => {
  for (const scheme of ["light", "dark"]) {
    test(`row and title fit the list, the focus ring clears the title (${scheme})`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.goto("/ui-gallery.html?section=month-busy");
      const ids = [
        "wall-narrow",
        "wall-narrow-today",
        "wall-narrow-focus",
        "wall-narrow-today-focus",
      ];
      await expect(page.locator(`[data-test="gallery-month-busy-${ids[0]}"]`)).toBeVisible();
      for (const id of ids) {
        const m = await page.evaluate(id => {
          const item = document.querySelector(`[data-test="gallery-month-busy-${id}"]`);
          const list = item.querySelector(".month-busy-gallery__timed").getBoundingClientRect();
          const row = item.querySelector(".timed-event");
          const r = row.getBoundingClientRect();
          const t = item.querySelector(".timed-title");
          return {
            listH: list.height,
            rowH: r.height,
            over: r.bottom - list.bottom,
            titleLine:
              parseFloat(getComputedStyle(t).lineHeight) / parseFloat(getComputedStyle(t).fontSize),
            ring: parseFloat(getComputedStyle(row).outlineWidth) || 0,
            focused: row.matches(":focus, .focused"),
          };
        }, id);
        expect(m.listH, id).toBeLessThan(24);
        expect(m.over, `${id}: row ends inside its list`).toBeLessThanOrEqual(0.5);
        expect(m.rowH, `${id}: the row takes the list's height`).toBeGreaterThanOrEqual(
          m.listH - 0.5
        );
        expect(m.titleLine, `${id}: the title keeps its descenders`).toBeGreaterThanOrEqual(
          MIN_TITLE_LINE
        );
        if (m.focused) expect(m.ring, `${id}: a 1px ring`).toBeLessThanOrEqual(1);
      }
    });
  }

  // calvin-ohmr: a real 800x480 holiday cell (days 25 and 26) has a list of
  // 27.8px under its two-line header, so its row is the full 24px one. Its red
  // number and name are there whatever the width the gallery is viewed at.
  for (const width of [1280, 390]) {
    test(`the wall's holiday cells are the real ones, viewed at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.goto("/ui-gallery.html?section=month-busy");
      for (const id of ["wall-holiday", "wall-holiday-long"]) {
        const item = page.locator(`[data-test="gallery-month-busy-${id}"]`);
        await expect(item).toBeVisible();
        await expect(item.locator(".holiday-name"), id).toBeVisible();
        const m = await item.evaluate(el => {
          const number = getComputedStyle(el.querySelector(".month-busy-gallery__number"));
          const name = getComputedStyle(el.querySelector(".holiday-name"));
          return {
            listH: el.querySelector(".month-busy-gallery__timed").getBoundingClientRect().height,
            rowH: el.querySelector(".timed-event").getBoundingClientRect().height,
            numberInk: number.color,
            numberWeight: Number(number.fontWeight),
            holidayInk: name.color,
          };
        });
        expect(m.listH, id).toBeGreaterThan(27);
        expect(m.listH, id).toBeLessThan(28.5);
        expect(m.rowH, id).toBeCloseTo(24, 0);
        expect(m.numberInk, `${id}: the number is in the holiday ink`).toBe(m.holidayInk);
        expect(m.numberWeight, `${id}: at the title weight`).toBeGreaterThanOrEqual(600);
      }
    });
  }

  test("forced colours: a focused squeezed row keeps a thin ring", async ({ page }) => {
    await page.emulateMedia({ forcedColors: "active" });
    await page.goto("/ui-gallery.html?section=month-busy");
    const row = page
      .locator(`[data-test="gallery-month-busy-wall-narrow-focus"]`)
      .locator(".timed-event");
    await expect(row).toBeVisible();
    const ring = await row.evaluate(e => parseFloat(getComputedStyle(e).outlineWidth));
    expect(ring, "the Highlight band is no thicker than 1px").toBeLessThanOrEqual(1);
  });
});
