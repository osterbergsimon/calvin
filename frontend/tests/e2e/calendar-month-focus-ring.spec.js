/**
 * CLV-532: in the month view a ribbon or timed row paints its focus ring inside
 * its own box, and a ribbon that borrows room from the strip's gaps for it never
 * moves the strip, the week or its own text. `.calendar-weeks` clips the ribbons
 * and `.mv-timed` the timed rows, so each box must also stay inside its clip,
 * and a grown ribbon must not paint over another lane or a week's day row.
 */
import { expect } from "@playwright/test";
import { test } from "./phone/fixtures/phone-audit.js";
import { installApiMock } from "./phone/fixtures/api-mock.js";
import { gotoDashboard } from "./phone/fixtures/navigation.js";

const at = (offset, hour = 0) => {
  const date = new Date();
  date.setDate(date.getDate() + offset);
  date.setHours(hour, 0, 0, 0);
  return date.toISOString();
};

// An all-day event as the API sends it (backend/app/utils/ical_parser.py,
// calvin-w3v5): its first day at 00:00 UTC and an end inside its last day, at
// 23:59:59.999999 UTC, each the local date `offset` days from today.
const localDate = offset => {
  const date = new Date();
  date.setDate(date.getDate() + offset);
  const pad = n => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};
const day = offset => `${localDate(offset)}T00:00:00Z`;
const lastDay = offset => `${localDate(offset)}T23:59:59.999999Z`;

const EVENTS = [
  {
    id: "m1",
    title: "School holiday",
    start: day(-2),
    end: lastDay(5),
    all_day: true,
    color: "#26844e",
  },
  { id: "m2", title: "Visit", start: day(-1), end: lastDay(2), all_day: true, color: "#275f86" },
  { id: "m4", title: "Bins", start: day(0), end: lastDay(2), all_day: true, color: "#8a5a12" },
  {
    id: "m3",
    title: "Dentist",
    start: at(0, 10),
    end: at(0, 11),
    all_day: false,
    color: "#275f86",
  },
];

test.describe("month view focus ring", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("a focused ribbon or timed row stays in its clip and moves nothing", async ({ page }) => {
    await installApiMock(page, {});
    await page.route("**/api/calendar/events**", route =>
      route.fulfill({ json: { events: EVENTS } })
    );
    await gotoDashboard(page);

    const ribbons = page.locator(".ribbon");
    await expect(ribbons.nth(1)).toBeVisible();
    const weeks = page.locator(".calendar-weeks");
    const strip = page.locator(".mv-strip").first();
    const size = el => el.evaluate(node => node.getBoundingClientRect().height);
    const restWeeks = await size(weeks);
    const restStrip = await size(strip);

    // The lower of two lanes: the one whose growth lands on its neighbour.
    const ribbon = ribbons.nth(1);
    const title = ribbon.locator(".ribbon-title");
    const restTitle = await title.boundingBox();
    await ribbon.focus();
    await expect(ribbon).toHaveCSS("outline-style", "solid");
    await expect(ribbon).toHaveCSS("outline-offset", "-2px");

    expect(await size(strip), "focus moves the strip").toBeCloseTo(restStrip, 1);
    expect(await size(weeks), "focus moves the week").toBeCloseTo(restWeeks, 1);
    const focusedTitle = await title.boundingBox();
    expect(focusedTitle.x).toBeCloseTo(restTitle.x, 1);
    expect(focusedTitle.y).toBeCloseTo(restTitle.y, 1);

    // The ring is the ribbon's own box, which must stay inside the weeks' clip.
    const inside = async (el, clip) => {
      const box = await el.boundingBox();
      const bounds = await clip.boundingBox();
      return [
        box.x - bounds.x,
        bounds.x + bounds.width - (box.x + box.width),
        box.y - bounds.y,
        bounds.y + bounds.height - (box.y + box.height),
      ];
    };
    for (const gap of await inside(ribbon, weeks)) expect(gap).toBeGreaterThanOrEqual(-0.5);

    const timed = page.locator(".timed-event").first();
    await timed.focus();
    await expect(timed).toHaveCSS("outline-style", "solid");
    for (const gap of await inside(timed, timed.locator(".."))) {
      expect(gap).toBeGreaterThanOrEqual(-0.5);
    }
  });

  test("a focused or selected ribbon covers no other lane and no day row", async ({ page }) => {
    await installApiMock(page, {});
    await page.route("**/api/calendar/events**", route =>
      route.fulfill({ json: { events: EVENTS } })
    );
    await gotoDashboard(page);
    await expect(page.locator(".ribbon").nth(2)).toBeVisible();

    // How far each ribbon, focused in turn, reaches into anything beside it.
    const overlaps = () =>
      page.evaluate(() => {
        const found = [];
        const rect = node => node.getBoundingClientRect();
        let lanes = 0;
        for (const strip of document.querySelectorAll(".mv-strip")) {
          const ribbons = [...strip.querySelectorAll(".ribbon")];
          lanes = Math.max(lanes, new Set(ribbons.map(el => Math.round(rect(el).top))).size);
          for (const el of ribbons) {
            el.focus();
            const box = rect(el);
            const name = el.getAttribute("aria-label");
            for (const other of ribbons.filter(node => node !== el)) {
              const o = rect(other);
              const x = Math.min(box.right, o.right) - Math.max(box.left, o.left);
              const y = Math.min(box.bottom, o.bottom) - Math.max(box.top, o.top);
              if (x > 0.1 && y > 0.1) found.push(`${name} covers a lane by ${y.toFixed(1)}px`);
            }
            const below = box.bottom - rect(strip.nextElementSibling).top;
            if (below > 0.1)
              found.push(`${name} covers the day row below by ${below.toFixed(1)}px`);
            const prev = strip.previousElementSibling;
            const above = prev ? rect(prev).bottom - box.top : 0;
            if (above > 0.1)
              found.push(`${name} covers the day row above by ${above.toFixed(1)}px`);
            el.blur();
          }
        }
        return { lanes, found };
      });

    const { lanes, found } = await overlaps();
    expect(lanes, "the fixture needs a middle lane").toBeGreaterThanOrEqual(3);
    expect(found).toEqual([]);
  });
});
