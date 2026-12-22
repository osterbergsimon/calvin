/**
 * calvin-9gjp.1: after Hide, a searchable SelectPill's list stays open. The
 * floating Keyboard button (the way back to the keyboard) must not sit on the
 * list's last row, and tapping it brings the keyboard back without closing the
 * list.
 *
 * calvin-3geo: the button stays off the row of the list's trigger, a list keeps
 * its side while the keyboard comes and goes, and an unrelated <body> child
 * does not move a list the user scrolled.
 *
 * Runs in `osk-webkit` and `osk-chromium`, both with touch. The gallery page
 * needs no backend.
 */

import { expect, test } from "@playwright/test";

test.use({ viewport: { width: 800, height: 480 }, hasTouch: true });

const overlap = (a, b) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

const openAndHide = async (page, at = "top") => {
  await page.goto(`/ui-gallery.html?section=osk-select&at=${at}`);
  const panel = page.locator(".pill__panel");
  await expect(panel).toBeVisible();
  const keyboard = page.locator(".osk.osk--shown");
  await expect(keyboard).toBeVisible();
  await keyboard.locator('.hg-button[data-skbtn="{hide}"]').tap();
  await expect(keyboard).toHaveCount(0);
  const button = page.locator(".osk-open");
  await expect(button).toBeVisible();
  return { panel, button, keyboard };
};

test("after Hide the Keyboard button covers none of the list", async ({ page }) => {
  const { panel, button } = await openAndHide(page);
  await expect(panel).toBeVisible();
  // Let the placement settle after the keyboard went away.
  await page.waitForTimeout(300);
  const buttonBox = await button.boundingBox();
  const panelBox = await panel.boundingBox();
  expect(overlap(buttonBox, panelBox)).toBe(false);
  // The list's last row (the selected country, Sweden) is fully reachable.
  const last = page.locator(".pill__opt").last();
  await last.scrollIntoViewIfNeeded();
  const lastBox = await last.boundingBox();
  expect(overlap(buttonBox, lastBox)).toBe(false);
});

test("tapping the Keyboard button keeps the list open and brings the keyboard back", async ({
  page,
}) => {
  const { panel, button, keyboard } = await openAndHide(page);
  await button.tap();
  await expect(keyboard).toBeVisible();
  await expect(panel).toBeVisible();
  await expect(page.locator(".pill__search-input")).toBeFocused();
});

for (const width of [800, 390]) {
  test(`at ${width}px the Keyboard button stays off the bottom list's row and the list`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: width === 800 ? 480 : 844 });
    const { panel, button } = await openAndHide(page, "bottom");
    const trigger = page.locator(".osk-select-gallery .pill");
    const label = page.locator(".osk-select-gallery__row > span");
    // The whole row (label and trigger) and the list, once the list has re-placed.
    for (const other of [trigger, label, panel]) {
      await expect
        .poll(async () => overlap(await button.boundingBox(), await other.boundingBox()))
        .toBe(false);
    }
    // A real tap reaches the trigger, which closes its list.
    await trigger.tap();
    await expect(panel).toHaveCount(0);
  });
}

test("a middle list stays on its side while the keyboard hides and returns", async ({ page }) => {
  await page.goto("/ui-gallery.html?section=osk-select&at=middle");
  const panel = page.locator(".pill__panel");
  const trigger = page.locator(".osk-select-gallery .pill");
  const keyboard = page.locator(".osk.osk--shown");
  await expect(panel).toBeVisible();
  await expect(keyboard).toBeVisible();
  const above = async () => {
    const [p, t] = await Promise.all([panel.boundingBox(), trigger.boundingBox()]);
    return p.y + p.height <= t.y;
  };
  await expect.poll(above).toBe(true);
  await keyboard.locator('.hg-button[data-skbtn="{hide}"]').tap();
  await expect(keyboard).toHaveCount(0);
  // Let the placement settle after the keyboard went away.
  await page.waitForTimeout(300);
  expect(await above()).toBe(true);
  await page.locator(".osk-open").tap();
  await expect(keyboard).toBeVisible();
  await page.waitForTimeout(300);
  expect(await above()).toBe(true);
});

test("something else joining <body> leaves a scrolled list where it is", async ({ page }) => {
  await page.goto("/ui-gallery.html?section=osk-select&at=top");
  const list = page.locator(".pill__menu");
  await expect(page.locator(".osk.osk--shown")).toBeVisible();
  // The chosen row is last, so the list opened scrolled to its end.
  await expect.poll(() => list.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
  await page.waitForTimeout(300);
  await list.evaluate(el => (el.scrollTop = 0));
  await page.evaluate(() => document.body.appendChild(document.createElement("div")).remove());
  await page.waitForTimeout(100);
  expect(await list.evaluate(el => el.scrollTop)).toBe(0);
});

// calvin-osbe: with a list open, the button never sits part-way on another
// row's control either, and never costs the list room to get clear of one.
for (const [width, height] of [
  [800, 480],
  [390, 844],
]) {
  for (const [at, others] of [
    ["bottom", "1"],
    ["middle", "1"],
    ["middle", "stack"],
  ]) {
    test(`at ${width}px the Keyboard button clears the other controls (${at}, ${others})`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height });
      const { button, panel } = await openAndHide(page, `${at}&others=${others}`);
      const controls = page.locator(
        ".osk-select-gallery__other-above button, .osk-select-gallery__other-below button, .osk-select-gallery__stack button, .osk-select-gallery .pill"
      );
      await expect(controls).not.toHaveCount(1);
      await expect
        .poll(async () => {
          const box = await button.boundingBox();
          const boxes = await Promise.all((await controls.all()).map(c => c.boundingBox()));
          const list = await panel.boundingBox();
          return [...boxes, list].filter(other => overlap(box, other)).length;
        })
        .toBe(0);
    });
  }

  for (const others of ["1", "stack"]) {
    test(`at ${width}px a control at home leaves the list as it was (middle, ${others})`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height });
      const settled = async query => {
        const { button, panel } = await openAndHide(page, query);
        await page.waitForTimeout(300);
        return { button: await button.boundingBox(), panel: await panel.boundingBox() };
      };
      const plain = await settled("middle");
      const crowded = await settled(`middle&others=${others}`);
      expect(crowded.panel).toEqual(plain.panel);
      // Not lifted: moved to the bottom left corner.
      expect(crowded.button.y).toBe(plain.button.y);
      expect(crowded.button.x).toBeLessThan(width / 2);
    });
  }
}
