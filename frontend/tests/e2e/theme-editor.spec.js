/**
 * The theme editor (calvin-dugi.2): edit by role, preview, "Keep this look?",
 * save, save as a file and add from a file. The backend is mocked.
 */

import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { installApiMock } from "./phone/fixtures/api-mock.js";
import { gotoSettings, KIOSK } from "./phone/fixtures/navigation.js";

const json = (route, body, status = 200) =>
  route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

/** The theme routes, keeping what was saved so it can be listed and read. */
async function mockThemes(page, { installAnswers = [] } = {}) {
  const themes = new Map();
  const saved = [];
  const uploads = [];
  const store = (id, body) => {
    const theme = { ...body, id, theme_api: 3, selectable: true, made_here: { from: "calvin" } };
    themes.set(id, theme);
    return theme;
  };
  const mock = await installApiMock(page, {
    config: { themeMode: "light", selectedTheme: null },
    overrides: [
      [
        /^\/api\/themes\/custom(\/[^/]+)?$/,
        (route, { method }) => {
          const body = route.request().postDataJSON();
          saved.push({ method, body });
          return json(route, { theme: store("plum", body), warnings: [] }, 201);
        },
      ],
      [
        /^\/api\/themes\/install$/,
        route => {
          uploads.push(route.request().postData());
          const [body, status] = installAnswers.shift();
          return json(route, body, status);
        },
      ],
      [
        /^\/api\/plugins$/,
        (route, { url }) =>
          url.searchParams.get("plugin_type") === "theme"
            ? json(route, {
                plugins: [...themes.values()].map(t => ({
                  id: t.id,
                  name: t.name,
                  type: "theme",
                  made_here: true,
                })),
              })
            : false,
      ],
      [
        /^\/api\/plugins\/plum$/,
        route => json(route, themes.get("plum") ?? { detail: "not found" }),
      ],
    ],
  });
  return { mock, saved, uploads };
}

async function openPicker(page) {
  await page.locator(".theme-picker__trigger").scrollIntoViewIfNeeded();
  await page.locator(".theme-picker__trigger").click();
}

async function openLook(page) {
  await gotoSettings(page, "Screens");
  await page.locator('[data-test="screen-default-card"]').click();
  await expect(page.locator('[data-test="default-screen-page"]')).toBeVisible();
  await openPicker(page);
}

/** Type a colour code into one role's control. */
async function setColour(page, role, mode, code) {
  const cell = page.locator(`[data-role="${role}"] [data-mode="${mode}"]`);
  await cell.locator(".colour-field__trigger").click();
  const panel = page.locator(".colour-field__picker");
  await panel.getByRole("button", { name: "Custom…" }).click();
  await panel.getByLabel("Colour code").fill(code);
  await panel.getByLabel("Colour code").press("Enter");
  await expect(panel).toBeHidden();
}

const rootVar = (page, name) =>
  page.evaluate(n => document.documentElement.style.getPropertyValue(n), name);

async function makePlum(page) {
  await page.locator('[data-test="theme-make"]').click();
  await page.locator('[data-test="theme-name"]').fill("Plum");
  await setColour(page, "focus", "light", "#8a4fa3");
}

test.describe("Theme editor", () => {
  test.beforeEach(async ({ page }) => {
    await page.clock.install();
  });

  test("previews a change, and goes back by itself after 15 s", async ({ page }) => {
    const { saved, mock } = await mockThemes(page);
    await openLook(page);
    await makePlum(page);

    // Only the stage changes while editing.
    await expect(page.locator('[data-test="theme-preview-light"]')).toHaveCSS("--focus", "#8a4fa3");
    expect(await rootVar(page, "--focus")).toBe("");

    await page.locator('[data-test="theme-try"]').click();
    await expect(page.locator('[data-test="keep-look-bar"]')).toBeVisible();
    await expect.poll(() => rootVar(page, "--focus")).toBe("#8a4fa3");

    await page.clock.runFor(15_000);
    await expect(page.locator('[data-test="keep-look-bar"]')).toBeHidden();
    await expect.poll(() => rootVar(page, "--focus")).toBe("");
    // Nothing was written, and the work is still in the editor.
    expect(saved).toEqual([]);
    expect(mock.configPosts).toEqual([]);
    await expect(page.locator('[data-test="theme-name"]')).toHaveValue("Plum");
  });

  test("Keep saves the theme and chooses it", async ({ page }) => {
    const { saved, mock } = await mockThemes(page);
    await openLook(page);
    await makePlum(page);
    await page.locator('[data-test="theme-try"]').click();
    await page.locator('[data-test="keep-look-keep"]').click();

    await expect(page.locator('[data-test="keep-look-bar"]')).toBeHidden();
    await expect.poll(() => mock.configPosts.at(-1)?.selectedTheme).toBe("plum");
    expect(saved).toHaveLength(1);
    expect(saved[0].method).toBe("POST");
    expect(saved[0].body.variables.focus).toBe("#8a4fa3");
    await expect.poll(() => rootVar(page, "--focus")).toBe("#8a4fa3");
  });

  test("says why an unnamed theme cannot be saved", async ({ page }) => {
    await mockThemes(page);
    await openLook(page);
    await page.locator('[data-test="theme-make"]').click();
    await expect(page.locator('[data-test="theme-save"]')).toBeDisabled();
    await expect(page.getByText("Give it a name to save it.")).toBeVisible();
  });

  test("any other key goes back", async ({ page }) => {
    await mockThemes(page);
    await openLook(page);
    await makePlum(page);
    await page.locator('[data-test="theme-try"]').click();
    await expect(page.locator('[data-test="keep-look-keep"]')).toBeFocused();
    await page.keyboard.press("ArrowLeft");
    await expect(page.locator('[data-test="keep-look-bar"]')).toBeHidden();
  });

  test("holds Save while text is too faint, and can fix it", async ({ page }) => {
    await mockThemes(page);
    await openLook(page);
    await makePlum(page);
    await setColour(page, "ink-3", "light", "#c0c4c8");

    await expect(page.locator('[data-test="theme-save"]')).toBeDisabled();
    await expect(page.locator('[data-test="theme-try"]')).toBeDisabled();
    await page.locator('[data-test="theme-make-readable"]').click();
    await expect(page.locator('[data-test="theme-save"]')).toBeEnabled();
    await expect(page.getByText("Easy to read")).toBeVisible();
  });

  test("saves, then offers the theme as a file", async ({ page }) => {
    const { saved } = await mockThemes(page);
    await openLook(page);
    await makePlum(page);
    await page.locator('[data-test="theme-save"]').click();
    await expect(page.locator('[data-test="theme-editor"]')).toBeHidden();
    expect(saved).toHaveLength(1);

    await openPicker(page);
    const link = page.getByRole("link", { name: "Save Plum as a file" });
    await expect(link).toHaveAttribute("href", "/api/themes/plum/export");
    await expect(link).toHaveAttribute("download", "plum.zip");
  });

  test("adds a theme from a file, asking about a name already here", async ({ page }) => {
    const { uploads } = await mockThemes(page, {
      installAnswers: [
        [
          {
            detail: {
              code: "theme_exists",
              message: "A theme called Plum is already here.",
              name: "Plum",
              suggested_name: "Plum 2",
              can_replace: true,
            },
          },
          409,
        ],
        [{ theme: { id: "plum-2", name: "Plum 2" } }, 201],
      ],
    });
    await openLook(page);
    await page.locator('[data-test="theme-file-input"]').setInputFiles({
      name: "plum.zip",
      mimeType: "application/zip",
      buffer: Buffer.from("PK"),
    });
    await expect(page.locator('[data-test="theme-file-problem"]')).toContainText("already here");
    // The message is set in the app's font, like the title above it.
    const font = selector => page.locator(selector).evaluate(el => getComputedStyle(el).fontFamily);
    expect(await font('[data-test="theme-file-problem"]')).toBe(await font(".dialog__title"));
    await page.getByRole("button", { name: "Add Plum 2" }).click();
    await expect(page.getByText("Plum 2 is added.", { exact: false })).toBeVisible();
    expect(uploads).toHaveLength(2);
    expect(uploads[1]).toContain('name="on_clash"');
  });

  /** Make and save Plum, leaving the picker closed. */
  async function savePlum(page) {
    await makePlum(page);
    await page.locator('[data-test="theme-save"]').click();
    await expect(page.locator('[data-test="theme-editor"]')).toBeHidden();
  }

  test("tries a picked theme, and Keep writes it", async ({ page }) => {
    const { mock } = await mockThemes(page);
    await openLook(page);
    await savePlum(page);
    await openPicker(page);
    await page.locator('[data-theme-id="plum"]').click();
    await expect(page.locator('[data-test="keep-look-bar"]')).toContainText("for Default");
    await expect.poll(() => rootVar(page, "--focus")).toBe("#8a4fa3");
    expect(mock.configPosts).toEqual([]);
    await page.locator('[data-test="keep-look-keep"]').click();
    await expect.poll(() => mock.configPosts.at(-1)?.selectedTheme).toBe("plum");
    await expect(page.locator(".theme-picker__trigger")).toBeFocused();
  });

  test("another screen's Look has no trial", async ({ page }) => {
    const { saved } = await mockThemes(page);
    await gotoSettings(page, "Screens");
    await page.locator('[data-test="screen-card"]', { hasText: "Hallway" }).click();
    await openPicker(page);
    await makePlum(page);
    await expect(page.locator('[data-test="theme-try"]')).toHaveCount(0);
    await page.locator('[data-test="theme-use"]').filter({ hasText: "Use on Hallway" }).click();
    await expect(page.locator('[data-test="theme-editor"]')).toBeHidden();
    await expect(page.locator('[data-test="keep-look-bar"]')).toHaveCount(0);
    expect(saved).toHaveLength(1);
  });

  test("gives focus back to the picker when the editor closes", async ({ page }) => {
    await mockThemes(page);
    await openLook(page);
    const trigger = page.locator(".theme-picker__trigger");
    await page.locator('[data-test="theme-make"]').click();
    await expect(page.locator('[data-test="theme-name"]')).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();

    await openPicker(page);
    await savePlum(page);
    await expect(trigger).toBeFocused();

    // After a trial that ran out, too.
    await openPicker(page);
    await page.locator('[data-test="theme-make"]').click();
    await page.locator('[data-test="theme-name"]').fill("Plum two");
    await page.locator('[data-test="theme-try"]').click();
    await page.clock.runFor(15_000);
    await expect(page.locator('[data-test="theme-name"]')).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
  });

  test("keeps the picker accessible with buttons under a card", async ({ page }) => {
    await mockThemes(page);
    await openLook(page);
    await savePlum(page);
    await openPicker(page);
    await expect(page.getByRole("button", { name: "Change Plum" })).toBeVisible();
    // The open animation would wash the colours out.
    await page.clock.runFor(1000);
    const axe = await new AxeBuilder({ page })
      .include(".popover__panel")
      // The export link's longer name predates the move onto the card.
      .disableRules(["color-contrast", "label-content-name-mismatch"])
      .analyze();
    expect(axe.violations.map(v => `${v.id}: ${v.nodes[0].target}`)).toEqual([]);
  });

  test("shows a whole theme in the picker at 800x480", async ({ page }) => {
    await page.setViewportSize(KIOSK);
    await mockThemes(page);
    await gotoSettings(page, "Screens", { kiosk: "wall" });
    await page.locator('[data-test="screen-default-card"]').click();
    await openPicker(page);
    const card = page.locator(".theme-selection-item").first();
    await expect(card).toBeVisible();
    await expect(card).toBeInViewport({ ratio: 1 });
  });

  test("scrolls the card in use into view when the picker opens at 800x480", async ({ page }) => {
    await page.setViewportSize(KIOSK);
    await mockThemes(page);
    await gotoSettings(page, "Screens", { kiosk: "wall" });
    await page.locator('[data-test="screen-default-card"]').click();
    await openPicker(page);
    await savePlum(page);

    // Plum is listed first, so Calvin, which is in use, starts below the fold.
    await openPicker(page);
    const inUse = page.locator('.popover__panel [role="radio"][tabindex="0"]');
    await expect(inUse).toBeFocused();
    await expect(inUse).toContainText("Calvin");
    // Whole, give or take the fraction of a pixel a whole scrollTop leaves.
    await expect(inUse).toBeInViewport({ ratio: 0.99 });
  });

  for (const [name, viewport, query] of [
    ["390", { width: 390, height: 844 }, ""],
    ["a short browser", KIOSK, ""],
    ["the 800x480 wall", KIOSK, "&kiosk=1"],
    ["1280", { width: 1280, height: 800 }, ""],
  ]) {
    test(`shows every colour code whole at ${name}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await mockThemes(page);
      await page.goto(`/ui-gallery.html?section=theme-editor${query}`);
      await expect(page.locator('[data-test="theme-editor"]')).toBeVisible();
      const cut = await page
        .locator(".theme-editor__role .colour-field__trigger-label")
        .evaluateAll(
          labels => labels.filter(label => label.scrollWidth > label.clientWidth).length
        );
      expect(cut).toBe(0);
    });
  }

  test("says the preview follows forced colours", async ({ page }) => {
    await mockThemes(page);
    await page.goto("/ui-gallery.html?section=theme-editor");
    const note = page.locator('[data-test="theme-forced-note"]');
    await expect(note).toBeHidden();
    await page.emulateMedia({ forcedColors: "active" });
    await expect(note).toBeVisible();
  });

  test("applies the draft's text size once in the preview", async ({ page }) => {
    await mockThemes(page);
    await page.goto("/ui-gallery.html?section=theme-editor");
    const preview = page.locator('[data-test="theme-preview-light"]');
    const size = () => preview.evaluate(el => parseFloat(getComputedStyle(el).fontSize));
    const before = await size();
    await page.evaluate(() =>
      document.documentElement.style.setProperty("--theme-text-scale", "1.1")
    );
    expect(await size()).toBeCloseTo(before, 1);
  });

  for (const [name, viewport] of [
    ["390", { width: 390, height: 844 }],
    ["800x480", KIOSK],
    ["1280", { width: 1280, height: 800 }],
  ]) {
    for (const mode of ["light", "dark"]) {
      test(`fits at ${name}, ${mode}`, async ({ page }, testInfo) => {
        await page.setViewportSize(viewport);
        await mockThemes(page);
        // Still pictures: the dialog's fade-in would wash the colours out.
        await page.emulateMedia({ colorScheme: mode, reducedMotion: "reduce" });
        const kiosk = name === "800x480" ? "&kiosk=1" : "";
        await page.goto(`/ui-gallery.html?section=theme-editor&mode=${mode}${kiosk}`);
        await expect(page.locator('[data-test="theme-editor"]')).toBeVisible();
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth
        );
        expect(overflow).toBeLessThanOrEqual(0);
        const axe = await new AxeBuilder({ page }).include('[role="dialog"]').analyze();
        expect(axe.violations.map(v => `${v.id}: ${v.nodes[0].target}`)).toEqual([]);
        await expect(page.locator('[data-test="theme-try"]')).toBeInViewport();
        if (process.env.THEME_SHOTS) {
          await page.screenshot({
            path: `${process.env.THEME_SHOTS}/editor--${name}--${mode}.png`,
          });
        } else {
          await testInfo.attach("editor", { body: await page.screenshot() });
        }
      });
    }
  }
});
