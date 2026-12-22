/**
 * calvin-b898 — in the phone week view a chip's text starts at least 3px in on
 * every side, so the ring and its 1px band never touch it, focused or selected.
 * Columns wide enough to need no squeeze keep the usual spacing. In tests/e2e
 * so that it runs in Chromium and WebKit. Real week view, fixed data (the
 * week-chips gallery page).
 */

import { expect, test } from "@playwright/test";

const KINDS = {
  single: ".event-start.event-end",
  first: ".event-start:not(.event-end)",
  middle: ".event-middle",
  last: ".event-end:not(.event-start)",
};

const open = async (page, width, height) => {
  await page.setViewportSize({ width, height });
  await page.goto("/ui-gallery.html?section=week-chips");
  await expect(page.locator(".event-item").first()).toBeVisible();
};

/** Per side: how far in the text box starts, and how deep the ring is painted. */
const readSides = chip =>
  chip.evaluate(el => {
    const style = getComputedStyle(el);
    // Computed box-shadow is "rgb(…) 0px 0px 0px 1px inset": the 4th length is the spread.
    const band = Math.max(
      0,
      ...style.boxShadow
        .split(/,(?![^(]*\))/)
        .map(shadow => parseFloat(shadow.match(/-?[\d.]+px/g)?.[3] ?? "0"))
    );
    return ["Top", "Right", "Bottom", "Left"].map(side => {
      const border = parseFloat(style[`border${side}Width`]);
      return {
        side,
        text: border + parseFloat(style[`padding${side}`]),
        ring: band ? border + band : 0,
      };
    });
  });

for (const width of [320, 390]) {
  for (const [kind, selector] of Object.entries(KINDS)) {
    test(`a ${kind} chip's text stays inside its rings at ${width}px`, async ({ page }) => {
      await open(page, width, 844);
      const chip = page.locator(`.calendar-grid.agenda-view .event-item${selector}`).first();
      const failures = [];
      for (const state of ["rest", "focused", "selected"]) {
        await chip.evaluate((el, name) => {
          el.blur();
          el.classList.remove("focused", "selected");
          if (name !== "rest") el.classList.add(name);
        }, state);
        for (const { side, text, ring } of await readSides(chip)) {
          if (text < 3 || text < ring) failures.push({ state, side, text, ring });
        }
      }
      expect(failures).toEqual([]);
    });
  }
}

const spacing = page =>
  page.evaluate(() => {
    const read = (selector, property) =>
      parseFloat(getComputedStyle(document.querySelector(selector))[property]);
    const strip = ".calendar-grid.agenda-view .calendar-days";
    return {
      columnGap: read(strip, "columnGap"),
      weekdayGap: read(".calendar-grid.agenda-view .calendar-weekdays", "columnGap"),
      cellPadding: read(`${strip} .calendar-day`, "paddingLeft"),
      chipPadding: read(`${strip} .event-start.event-end`, "paddingLeft"),
    };
  });

test("narrow columns give their gap and padding to the text", async ({ page }) => {
  await open(page, 390, 844);
  expect(await spacing(page)).toEqual({
    columnGap: 0,
    weekdayGap: 0,
    cellPadding: 0,
    chipPadding: 2,
  });
});

// A phone on its side and an 800x480 browser without ?kiosk= match the phone
// rule too, but their columns have room.
for (const [width, height] of [
  [844, 390],
  [800, 480],
]) {
  test(`wide columns keep their spacing at ${width}x${height}`, async ({ page }) => {
    await open(page, width, height);
    const { columnGap, weekdayGap, cellPadding, chipPadding } = await spacing(page);
    for (const value of [columnGap, weekdayGap, cellPadding, chipPadding]) {
      expect(value).toBeGreaterThan(2);
    }
  });
}
