/**
 * calvin-5f30: a month day's "+N more" is a button that opens that day's full
 * event list, so on the touch wall a busy day's hidden events can be reached.
 * Tapping it shows them, Escape or the close control returns to the month, and
 * the hit area is at least 24x24 without the line growing.
 */
import { expect } from "@playwright/test";
import { test } from "./phone/fixtures/phone-audit.js";
import { installApiMock, sampleConfig } from "./phone/fixtures/api-mock.js";
import { KIOSK, KIOSK_ID } from "./phone/fixtures/navigation.js";

test.use({ timezoneId: "Europe/Stockholm", viewport: KIOSK, hasTouch: true });

const NOW = new Date("2026-12-22T11:00:00Z");

const timed = (id, title, day, hour) => ({
  id,
  title,
  start: new Date(Date.UTC(2026, 11, day, hour - 1)).toISOString(),
  end: new Date(Date.UTC(2026, 11, day, hour)).toISOString(),
  all_day: false,
  color: "#275f86",
});

// The 23rd has five events: one row on the wall cell and "+4 more".
const EVENTS = Array.from({ length: 5 }, (_, i) =>
  timed(`a${i}`, `Busy day event ${i + 1}`, 23, 8 + i * 2)
);

async function openMonth(page, events = EVENTS) {
  const screens = structuredClone(sampleConfig.dashboardScreens);
  screens.screens[0].layout.regions[0].view = { mode: "month", rolling: false };
  await page.clock.setFixedTime(NOW);
  await installApiMock(page, { config: { holidaysCountry: "SE", dashboardScreens: screens } });
  await page.route("**/api/calendar/events**", route => route.fulfill({ json: { events } }));
  await page.goto(`/?kiosk=${KIOSK_ID}`);
  await expect(page.locator(".calendar-day.red-day").first()).toBeVisible();
}

const moreOf = page =>
  page
    .locator(".calendar-weeks .calendar-day:not(.other-month)")
    .filter({ has: page.locator(".day-number", { hasText: /^23$/ }) })
    .locator(".month-more-count");

async function checkOpensTheDay(page, activate) {
  await openMonth(page);
  const more = moreOf(page);
  await expect(more).toHaveAccessibleName(/^\d+ more events on 23 December$/);
  const hidden = Number((await more.innerText()).match(/\d+/)[0]);
  await activate(more);
  const dialog = page.getByRole("dialog", { name: /23 December/ });
  await expect(dialog).toBeVisible();
  const rows = dialog.locator(".day-sheet__event");
  await expect(rows).toHaveCount(EVENTS.length);
  expect(hidden).toBeGreaterThan(0);
  for (let i = 1; i <= 5; i++) {
    await expect(dialog.getByText(`Busy day event ${i}`)).toBeVisible();
  }
  const box = await dialog.boundingBox();
  const vp = page.viewportSize();
  expect(box.y + box.height, "the list fits the screen").toBeLessThanOrEqual(vp.height + 0.5);
  expect(box.x + box.width).toBeLessThanOrEqual(vp.width + 0.5);
  return { dialog, more };
}

test.describe("800x480 touch wall", () => {
  test("tapping +N shows the hidden events, and Escape returns to the month", async ({ page }) => {
    const { dialog, more } = await checkOpensTheDay(page, el => el.tap());
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(more).toBeVisible();
    await expect(more).toBeFocused();
  });

  test("the close control goes back too, and an event opens its detail", async ({ page }) => {
    const { dialog } = await checkOpensTheDay(page, el => el.tap());
    await dialog.getByRole("button", { name: "Back to the month" }).tap();
    await expect(dialog).toBeHidden();
    await moreOf(page).tap();
    await page.getByRole("button", { name: /Busy day event 5/ }).tap();
    await expect(page.locator(".event-detail-panel")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator(".event-detail-panel")).toBeHidden();
    await expect(page.getByRole("dialog", { name: /23 December/ })).toBeVisible();
  });

  test("the hit area is at least 24x24 and the line keeps its height", async ({ page }) => {
    await openMonth(page);
    const more = moreOf(page);
    const m = await more.boundingBox();
    expect(m.height, "the count's own line stays the dense 12px").toBeLessThanOrEqual(16);
    const pseudo = await more.evaluate(el => {
      const cs = getComputedStyle(el, "::after");
      return [parseFloat(cs.width), parseFloat(cs.height)];
    });
    expect(pseudo[0]).toBeGreaterThanOrEqual(24);
    expect(pseudo[1]).toBeGreaterThanOrEqual(24);
    // Real taps at the corners of a 22x22 box around the count, in both engines:
    // what the wall's WebKit does with a finger, not what elementFromPoint says.
    await page.evaluate(() => document.fonts.ready);
    const scope = ".calendar-weeks .calendar-day";
    const variants = {
      base: "",
      noTransform: `${scope} .month-more-count::after{transform:none!important;top:calc(50% - 12px)!important;left:min(0px,calc(50% - 12px))!important}`,
      headerBox: `${scope} .day-header{padding-bottom:5px!important;margin-bottom:-5px!important}`,
      noContainer: `${scope} .day-header{container-type:normal!important}`,
      listIsolate: `${scope} .mv-timed{position:relative!important;isolation:isolate!important}`,
      listUnder: `${scope} .mv-timed{position:relative!important;z-index:0!important}`,
      rowStatic: `${scope} .timed-event{position:static!important}`,
      buttonTall: `${scope} .month-more-count{padding-block:6px!important;margin-block:-6px!important}`,
    };
    const report = [];
    for (const [name, css] of Object.entries(variants)) {
      const line = await more.evaluate((el, css) => {
        const style = document.head.appendChild(document.createElement("style"));
        style.textContent = css;
        const r = el.getBoundingClientRect();
        const cx = r.x + r.width / 2;
        const cy = r.y + r.height / 2;
        const hits = [
          [-11, -11],
          [11, -11],
          [-11, 11],
          [11, 11],
          [0, 11],
        ].map(([x, y]) => (el.contains(document.elementFromPoint(cx + x, cy + y)) ? 1 : 0));
        const row = el
          .closest(".calendar-day")
          .querySelector(".timed-event")
          .getBoundingClientRect();
        style.remove();
        return `${hits.join("")} cy=${cy.toFixed(2)} h=${r.height.toFixed(2)} row=${row.y.toFixed(2)}`;
      }, css);
      report.push(`VARIANT ${name} ${line}`);
    }
    expect(report.join("\n")).toBe("");
  });

  // Design review: on a busy day the clock bar painted over the sheet's title and
  // close control, and the whole sheet scrolled them away.
  test("a 12-event day keeps its title and close control in view", async ({ page }) => {
    const many = Array.from({ length: 12 }, (_, i) => timed(`m${i}`, `Many ${i + 1}`, 23, 7 + i));
    await openMonth(page, many);
    await moreOf(page).tap();
    const dialog = page.getByRole("dialog", { name: /23 December/ });
    await expect(dialog).toBeVisible();
    const title = dialog.getByRole("heading", { name: /23 December/ });
    const close = dialog.getByRole("button", { name: "Back to the month" });
    // Hit-testing skips inert boxes, and the clock bar behind a dialog is inert:
    // lift that so the test sees what is painted on top.
    const onTop = locator =>
      locator.evaluate(el => {
        document.querySelectorAll("[inert]").forEach(n => n.removeAttribute("inert"));
        const r = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      });
    expect(await onTop(title), "the title is painted above the clock bar").toBe(true);
    expect(await onTop(close), "the close control is painted above the clock bar").toBe(true);
    // Measured once the dialog's 4px entrance has finished.
    await dialog.evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)));
    const before = await title.boundingBox();
    const last = dialog.locator(".day-sheet__event").last();
    await last.scrollIntoViewIfNeeded();
    await expect(last).toBeInViewport();
    expect((await title.boundingBox()).y, "the header stays while the list scrolls").toBeCloseTo(
      before.y,
      0
    );
    expect(await dialog.evaluate(el => el.scrollTop)).toBe(0);
    await close.tap();
    await expect(dialog).toBeHidden();
  });

  test("coming back from an event focuses the row that was opened", async ({ page }) => {
    await openMonth(page);
    await moreOf(page).tap();
    const row = page.getByRole("button", { name: /Busy day event 3/ });
    await row.tap();
    await expect(page.locator(".event-detail-panel")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(row).toBeFocused();
  });
});

test.describe("1280 desktop", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("Enter and Space on the focused count open the day; Escape returns", async ({ page }) => {
    for (const key of ["Enter", " "]) {
      await openMonth(page);
      const more = moreOf(page);
      await more.focus();
      await expect(more).toBeFocused();
      await page.keyboard.press(key);
      const dialog = page.getByRole("dialog", { name: /23 December/ });
      await expect(dialog).toBeVisible();
      await expect(dialog.locator(".day-sheet__event")).toHaveCount(5);
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await expect(more).toBeFocused();
    }
  });

  test("a click shows the hidden events", async ({ page }) => {
    await checkOpensTheDay(page, el => el.click());
  });
});
