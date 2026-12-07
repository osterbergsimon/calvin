/**
 * The spotlight renderer in the renderer gallery (calvin-ze3p, Mealie direction
 * C, docs/design/2026-12-06-mealie-card-directions.md §5).
 *
 * Every state the gallery draws (week, no photo, nothing planned, empty
 * payload, failure) passes axe in both themes at phone and kiosk size. The
 * layout follows each stage's own size, never the viewport. Rows are 44px
 * targets with a visible focus ring, and forced colours keep the lamp and the
 * ring. Forced colours are Chromium-only, as the a11y project is.
 */
import { expect } from "@playwright/test";
import { expectAccessible, test } from "./fixtures/axe-audit.js";
import { THEMES, VIEWPORTS } from "./fixtures/viewports.js";

const TOUCH_TARGET = 44;
const SECTION = '[data-test="gallery-spotlight"]';
const stage = (page, id) => page.locator(`[data-test="gallery-spotlight-${id}"]`);

for (const viewport of VIEWPORTS) {
  for (const theme of THEMES) {
    test.describe(`${viewport.name} · ${theme}: renderer gallery spotlight`, () => {
      test.use({ viewport: viewport.size });

      test("every spotlight state is accessible", async ({ page, consoleErrors }, testInfo) => {
        await page.goto(`/renderer-gallery.html?theme=${theme}`);
        await expect(page.locator(SECTION)).toBeVisible();
        await expectAccessible(page, testInfo, `${viewport.name}/${theme}: spotlight`, {
          include: [SECTION],
          colorContrast: true,
        });

        // Every visible row is a whole touch target.
        for (const row of await page.locator(`${SECTION} .spotlight__row`).all()) {
          if (!(await row.isVisible())) continue;
          const box = await row.boundingBox();
          if (!box || box.height === 0) continue;
          expect(box.height).toBeGreaterThanOrEqual(TOUCH_TARGET - 0.5);
        }

        // The failure is one sentence; the plugin's own message never shows.
        const failed = stage(page, "error-wall");
        await expect(failed.locator('[role="status"]')).toContainText("Couldn't get the meal plan");
        await expect(failed).not.toContainText("API token");

        expect(consoleErrors).toEqual([]);
      });
    });
  }
}

test.describe("kiosk: spotlight layout follows its region, not the viewport", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("wide and wall regions are two columns, a narrow one stacks", async ({ page }) => {
    await page.goto("/renderer-gallery.html?theme=light");
    const box = async (id, part) =>
      stage(page, id).locator(`.spotlight__${part}`).first().boundingBox();

    for (const id of ["week-wide", "week-wall", "noimage-wall", "empty-wall"]) {
      // The hero, or the statement that stands in its place.
      const hero = await stage(page, id)
        .locator(".spotlight__hero, .spotlight__layout > .spotlight__state")
        .first()
        .boundingBox();
      const list = await box(id, "list");
      expect(list.x, `${id}: the list sits right of the hero`).toBeGreaterThan(hero.x + hero.width);
    }
    for (const id of ["week-narrow", "noimage-narrow"]) {
      const hero = await box(id, "hero");
      const list = await box(id, "list");
      expect(list.y, `${id}: the list sits under the hero`).toBeGreaterThanOrEqual(
        hero.y + hero.height
      );
    }
  });

  test("the short wall drops second lines and widens the photo; a tall region keeps them", async ({
    page,
  }) => {
    await page.goto("/renderer-gallery.html?theme=light");
    await expect(stage(page, "week-wall").locator(".spotlight__more").first()).toBeHidden();
    await expect(stage(page, "week-wide").locator(".spotlight__more").first()).toBeVisible();

    const ratio = async id => {
      const b = await stage(page, id).locator(".spotlight__img").boundingBox();
      return b.width / b.height;
    };
    expect(await ratio("week-wall")).toBeCloseTo(2, 1);
    expect(await ratio("week-wide")).toBeCloseTo(1.6, 1);
  });

  test("with no photo the hero is type only and the name grows", async ({ page }) => {
    await page.goto("/renderer-gallery.html?theme=light");
    await expect(stage(page, "noimage-wall").locator("img")).toHaveCount(0);
    const size = id =>
      stage(page, id)
        .locator(".spotlight__title")
        .evaluate(el => parseFloat(getComputedStyle(el).fontSize));
    expect(await size("noimage-wall")).toBeGreaterThan(await size("week-wall"));
  });

  test("text never sits on the photo", async ({ page }) => {
    await page.goto("/renderer-gallery.html?theme=light");
    const img = await stage(page, "week-wide").locator(".spotlight__img").boundingBox();
    const text = await stage(page, "week-wide").locator(".spotlight__hero-text").boundingBox();
    expect(text.y).toBeGreaterThanOrEqual(img.y + img.height);
  });

  test("a focused row shows a ring inside the list", async ({ page }) => {
    await page.goto("/renderer-gallery.html?theme=light");
    const row = stage(page, "week-wall").locator("button.spotlight__row").first();
    await row.focus();
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Tab");
    await expect(row).toBeFocused();
    const outline = await row.evaluate(el => {
      const s = getComputedStyle(el);
      return { style: s.outlineStyle, width: parseFloat(s.outlineWidth), offset: s.outlineOffset };
    });
    expect(outline.style).toBe("solid");
    expect(outline.width).toBeGreaterThanOrEqual(2);
    expect(outline.offset).toBe("-2px");
  });
});

test.describe("forced colours: spotlight", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("the failure lamp and the focus ring stay visible", async ({ page }, testInfo) => {
    await page.emulateMedia({ forcedColors: "active", colorScheme: "dark" });
    await page.goto("/renderer-gallery.html?theme=dark");
    const lamp = stage(page, "error-wall").locator(".spotlight__lamp");
    const colours = await lamp.evaluate(el => ({
      lamp: getComputedStyle(el).backgroundColor,
      page: getComputedStyle(el.closest(".spotlight")).backgroundColor,
    }));
    expect(colours.lamp).not.toBe(colours.page);
    expect(colours.lamp).not.toBe("rgba(0, 0, 0, 0)");

    const row = stage(page, "week-wall").locator("button.spotlight__row").first();
    await row.focus();
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Tab");
    const outline = await row.evaluate(el => getComputedStyle(el).outlineStyle);
    expect(outline).toBe("solid");

    await testInfo.attach("spotlight-forced-colours", {
      body: await page.locator(SECTION).screenshot(),
      contentType: "image/png",
    });
  });
});
