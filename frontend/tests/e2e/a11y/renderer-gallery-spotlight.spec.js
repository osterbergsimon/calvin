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

// Design review, fix round 1: the layout at the reviewers' own region sizes.
// Each stage's renderer box is the reviewer's region (gallery stages
// week-panorama 1856x593, long-wall 736x329, week-pocket and long-pocket
// 292x321). The renderer box is what clips, so nothing may run past it.
const rect = locator =>
  locator.evaluate(el => {
    const r = el.getBoundingClientRect();
    return { top: r.top, bottom: r.bottom, height: r.height };
  });

test.describe("spotlight fits its region at the reviewers' sizes", () => {
  test.use({ viewport: { width: 1920, height: 1080 } });

  for (const id of ["week-panorama", "long-wall", "week-pocket", "long-pocket"]) {
    test(`${id}: the whole hero, meta line included, stays inside the region`, async ({ page }) => {
      await page.goto("/renderer-gallery.html?theme=light");
      const box = await rect(stage(page, id).locator(".spotlight"));
      const hero = await rect(stage(page, id).locator(".spotlight__hero"));
      const meta = await rect(stage(page, id).locator(".spotlight__meta"));
      expect(hero.bottom, `${id}: hero`).toBeLessThanOrEqual(box.bottom + 0.5);
      expect(meta.height, `${id}: meta drawn`).toBeGreaterThan(0);
      expect(meta.bottom, `${id}: meta`).toBeLessThanOrEqual(box.bottom + 0.5);
    });
  }

  test("a 110-character name is clamped, not cut mid-line", async ({ page }) => {
    await page.goto("/renderer-gallery.html?theme=light");
    for (const id of ["long-wall", "long-pocket"]) {
      const title = stage(page, id).locator(".spotlight__title");
      const lines = await title.evaluate(el => {
        const s = getComputedStyle(el);
        return Math.round(el.clientHeight / parseFloat(s.lineHeight));
      });
      expect(lines, `${id}: whole lines`).toBeLessThanOrEqual(3);
    }
  });

  test("a short narrow split keeps whole rows of the week under the hero", async ({ page }) => {
    await page.goto("/renderer-gallery.html?theme=light");
    for (const id of ["week-pocket", "long-pocket"]) {
      const rows = await rect(stage(page, id).locator(".spotlight__rows-box"));
      expect(rows.height, `${id}: room for two rows`).toBeGreaterThanOrEqual(2 * TOUCH_TARGET);
      await expect(stage(page, id).locator(".spotlight__more").first()).toBeHidden();
    }
  });
});

test.describe("a wall with no pointer: the list keeps whole rows", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("no row is sliced at the list's end", async ({ page }) => {
    // Neither a mouse nor touch: the list clamps to whole rows instead of scrolling.
    await page.addInitScript(() => {
      const real = window.matchMedia.bind(window);
      window.matchMedia = query =>
        /pointer/.test(query)
          ? { matches: false, media: query, addEventListener() {}, removeEventListener() {} }
          : real(query);
    });
    await page.goto("/renderer-gallery.html?theme=light");
    for (const id of ["week-wall", "week-narrow", "week-pocket", "long-wall", "noimage-wall"]) {
      const list = stage(page, id).locator(".spotlight__rows");
      await expect(list).toHaveCSS("overflow-y", "hidden");
      const room = await rect(stage(page, id).locator(".spotlight__rows-box"));
      const clip = await rect(list);
      expect(clip.bottom, `${id}: the list ends inside its room`).toBeLessThanOrEqual(
        room.bottom + 0.5
      );
      for (const item of await list.locator(".spotlight__item").all()) {
        const r = await rect(item);
        const whole = r.bottom <= clip.bottom + 0.5 || r.top >= clip.bottom - 0.5;
        expect(whole, `${id}: a row is whole or hidden`).toBe(true);
      }
    }
  });
});

test.describe("spotlight focus and whole-panel states", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  for (const theme of THEMES) {
    test(`${theme}: the hero's ring is inset, clear of the photo`, async ({ page }) => {
      await page.goto(`/renderer-gallery.html?theme=${theme}`);
      const hero = stage(page, "week-wall").locator("button.spotlight__hero");
      await hero.focus();
      await page.keyboard.press("Shift+Tab");
      await page.keyboard.press("Tab");
      await expect(hero).toBeFocused();
      const ring = await hero.evaluate(el => {
        const s = getComputedStyle(el);
        return {
          offset: parseFloat(s.outlineOffset),
          width: parseFloat(s.outlineWidth),
          gap: el.querySelector("img").getBoundingClientRect().top - el.getBoundingClientRect().top,
        };
      });
      expect(ring.offset).toBeLessThan(0);
      // The ring is drawn inside the box, and the photo starts below it.
      expect(ring.gap).toBeGreaterThanOrEqual(-ring.offset + ring.width - 0.5);
    });
  }

  test("the failure and empty-payload statements fill the region, centred", async ({ page }) => {
    await page.goto("/renderer-gallery.html?theme=light");
    for (const id of ["error-wall", "nothing-wall"]) {
      const box = await rect(stage(page, id).locator(".spotlight"));
      const state = await rect(stage(page, id).locator(".spotlight__state"));
      expect(state.height, id).toBeGreaterThanOrEqual(box.height - 0.5);
      await expect(stage(page, id).locator(".spotlight__state")).toHaveCSS("align-items", "center");
    }
  });

  test("a photo that fails to load leaves a type-only hero", async ({ page }) => {
    await page.goto("/renderer-gallery.html?theme=light");
    await expect(stage(page, "badphoto-wall").locator("img")).toHaveCount(0);
    await expect(stage(page, "badphoto-wall").locator(".spotlight")).toHaveClass(
      /spotlight--noimage/
    );
  });
});
