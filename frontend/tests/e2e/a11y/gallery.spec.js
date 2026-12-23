/**
 * Accessibility audit for the UI gallery (docs/design/frontend-doctrine.md §3).
 *
 * The gallery is the reference every builder copies from, so every block state
 * it renders — including the open dialog — must pass the same axe gate as the
 * app screens. Colour contrast is on for all of it (calvin-ibd0): the theme
 * token specs measure pairs, and only a browser composites a faded or tinted
 * one as it is drawn.
 */
import { expect } from "@playwright/test";
import { expectAccessible, test } from "./fixtures/axe-audit.js";
import { PHONE, THEMES, VIEWPORTS } from "./fixtures/viewports.js";

const AUDIT = { colorContrast: true };

for (const viewport of VIEWPORTS) {
  for (const theme of THEMES) {
    test.describe(`${viewport.name} · ${theme}: ui gallery`, () => {
      test.use({ viewport: viewport.size });

      test("every block and the dialog are accessible", async ({
        page,
        consoleErrors,
      }, testInfo) => {
        await page.goto(`/ui-gallery.html?theme=${theme}`);
        await expect(page.locator('[data-test="ui-gallery"]')).toBeVisible();

        await expectAccessible(page, testInfo, `${viewport.name}/${theme}: ui gallery`, AUDIT);

        // The new floating blocks in their open states: menu, explainer and
        // the compact ColourField picker.
        await page.locator('[data-test="gallery-menu-trigger"]').click();
        await expect(page.getByRole("menu")).toBeVisible();
        await expectAccessible(page, testInfo, `${viewport.name}/${theme}: ui gallery menu`, AUDIT);
        await page.keyboard.press("Escape");

        await page.locator('[data-test="gallery-popover-trigger"]').click();
        await expect(page.getByRole("dialog")).toBeVisible();
        await expectAccessible(
          page,
          testInfo,
          `${viewport.name}/${theme}: ui gallery popover`,
          AUDIT
        );
        await page.keyboard.press("Escape");

        await page.locator('[data-test="gallery-colour-field"] .colour-field__trigger').click();
        await expect(page.getByRole("dialog")).toBeVisible();
        await expectAccessible(
          page,
          testInfo,
          `${viewport.name}/${theme}: ui gallery colour field`,
          AUDIT
        );
        await page.keyboard.press("Escape");

        await page.locator('[data-test="open-dialog"]').click();
        await expect(page.getByRole("dialog")).toBeVisible();
        await expectAccessible(
          page,
          testInfo,
          `${viewport.name}/${theme}: ui gallery dialog`,
          AUDIT
        );

        await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
        await page.locator('[data-test="open-confirm"]').click();
        await expect(page.getByRole("dialog")).toBeVisible();
        await expectAccessible(
          page,
          testInfo,
          `${viewport.name}/${theme}: ui gallery confirm`,
          AUDIT
        );

        expect(consoleErrors).toEqual([]);
      });
    });
  }
}

/**
 * The calendar chip's text is painted on the event's own runtime colour (and
 * until CLV-530 dimmed itself with opacity). Audit its section at the phone size
 * and the 800×480 wall kiosk too, and hovered, which the pass above never does.
 */
const CHIP_CONTRAST_VIEWPORTS = [
  { name: "phone", size: PHONE },
  { name: "kiosk 800x480", size: { width: 800, height: 480 } },
];

for (const viewport of CHIP_CONTRAST_VIEWPORTS) {
  for (const theme of THEMES) {
    test.describe(`${viewport.name} · ${theme}: ui gallery calendar chip contrast`, () => {
      test.use({ viewport: viewport.size });

      test("every calendar chip keeps its text readable", async ({ page }, testInfo) => {
        await page.goto(`/ui-gallery.html?theme=${theme}`);
        const section = page.locator('[data-test="gallery-calendar-chip"]');
        await expect(section).toBeVisible();

        // The continuation states put text on the event fill, which is where
        // the dimmed ink used to fail; make sure axe sees one.
        await expect(section.locator(".continuation-text").first()).toBeVisible();

        await expectAccessible(page, testInfo, `${viewport.name}/${theme}: calendar chip`, {
          include: ['[data-test="gallery-calendar-chip"]'],
          colorContrast: true,
        });
      });

      test("a hovered continuation chip keeps its text readable", async ({ page }, testInfo) => {
        await page.goto(`/ui-gallery.html?theme=${theme}`);
        const section = page.locator('[data-test="gallery-calendar-chip"]');
        const chip = section.locator(".event-item:has(.continuation-text)").first();

        await chip.hover();
        // Wait for the hover lift to finish, so axe measures the settled state.
        await chip.evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)));
        expect(await chip.evaluate(el => el.matches(":hover"))).toBe(true);

        await expectAccessible(page, testInfo, `${viewport.name}/${theme}: hovered chip`, {
          include: ['[data-test="gallery-calendar-chip"] .event-item:hover'],
          colorContrast: true,
        });
      });
    });
  }
}
