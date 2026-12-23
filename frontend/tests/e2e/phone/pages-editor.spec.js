/**
 * CLV-66 — the pages editor on a phone (CLV-47).
 *
 * The editor is the densest screen in Settings: page tabs, a scaled device
 * preview, and an inspector that becomes a bottom sheet. This walks it at
 * 390x844 and audits the stage, the open sheet and an added page.
 */

import { expect } from "@playwright/test";
import { test, expectPhoneLayout } from "./fixtures/phone-audit.js";
import { installApiMock, sampleConfig } from "./fixtures/api-mock.js";
import {
  PHONE,
  expectSettingsReady,
  gotoSettings,
  openSection,
  selectCategory,
} from "./fixtures/navigation.js";

test.use({ viewport: PHONE, hasTouch: true, isMobile: true });

test("phone: pages editor opens, edits a region and adds a page", async ({
  page,
  consoleErrors,
}) => {
  const api = await installApiMock(page);
  await gotoSettings(page);
  await expectSettingsReady(page);
  await selectCategory(page, "Screens");
  await page.locator('[data-test="screen-default-card"]').click();
  await openSection(page, "default-pages");
  await page.locator('[data-test="default-edit-pages-btn"]').click();

  const editor = page.locator(".sre-root");
  await expect(editor).toBeVisible();
  await expect(editor.getByRole("tab")).toHaveCount(2);
  await expect(editor.getByRole("tab", { name: /Home/ })).toHaveAttribute("aria-selected", "true");
  // The phone layout uses the sheet peek, not the desktop rail.
  await expect(editor.locator('[data-test="sheet-peek"]')).toBeVisible();
  await expectPhoneLayout(page, "pages editor", { settleMs: 2000 });

  // Tapping a region opens the inspector sheet for it.
  await editor.locator(".sre-region").first().click();
  const sheet = editor.locator(".sre-rail.is-open");
  await expect(sheet).toBeVisible();
  await expect(editor.locator('[data-test="sheet-selection"]')).toContainText("Region");
  await expectPhoneLayout(page, "region inspector sheet", { scope: ".sre-rail.is-open" });

  // Collapsing the sheet returns the full stage, all still reachable.
  await editor.locator('[data-test="sheet-peek"]').click();
  await expect(editor.locator(".sre-rail.is-open")).toHaveCount(0);
  await expect(editor.locator(".sre-rail.is-sheet")).toHaveCSS("height", "64px");
  await expectPhoneLayout(page, "pages editor with the sheet collapsed", { settleMs: 2000 });

  // Switch pages, then add one; both keep the strip usable on a phone.
  await editor.getByRole("tab", { name: /Kitchen/ }).click();
  await expect(editor.getByRole("tab", { name: /Kitchen/ })).toHaveAttribute(
    "aria-selected",
    "true"
  );
  await expectPhoneLayout(page, "pages editor on the Kitchen page", { settleMs: 2000 });

  await editor.getByRole("button", { name: "Add page" }).click();
  await expect(editor.getByRole("tab")).toHaveCount(3);
  await expect(editor.locator(".sre-rail.is-sheet")).toHaveCSS("height", "64px");
  await expectPhoneLayout(page, "pages editor after adding a page", { settleMs: 2000 });
  await expect.poll(() => api.requests).toContain("POST /api/config");

  // Previewing on a screen is a phone-relevant control in the context strip.
  await editor.getByRole("button", { name: "Preview on screen" }).click();
  await expect(page.locator(".pill__panel")).toBeVisible();
  await expectPhoneLayout(page, "preview-on chooser", { scope: ".pill__panel" });
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "Close editor" }).click();
  await expect(editor).toBeHidden();

  expect(api.unmatched).toEqual([]);
  expect(consoleErrors).toEqual([]);
});

test("phone: Swap with… trades two regions and keeps the sheet open", async ({
  page,
  consoleErrors,
}) => {
  const api = await installApiMock(page);
  await gotoSettings(page);
  await expectSettingsReady(page);
  await selectCategory(page, "Screens");
  await page.locator('[data-test="screen-default-card"]').click();
  await openSection(page, "default-pages");
  await page.locator('[data-test="default-edit-pages-btn"]').click();

  const editor = page.locator(".sre-root");
  const order = () =>
    editor
      .locator(".sre-regions > .sre-region")
      .evaluateAll(nodes => nodes.map(node => node.dataset.regionId));
  expect(await order()).toEqual(["region-1", "region-2"]);
  await editor.locator('[data-region-id="region-1"]').click();
  const sheet = editor.locator(".sre-rail.is-open");
  const swap = sheet.getByRole("button", { name: "Swap with…" });

  // Escape closes the menu only; the editor stays.
  await swap.click();
  await expect(page.getByRole("menuitem", { name: /Photos/ })).toBeFocused();
  await expect(editor.locator('[data-region-id="region-2"]')).toHaveClass(/is-swap-target/);
  await expectPhoneLayout(page, "swap menu", { scope: ".popover__panel" });
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(editor).toBeVisible();
  await expect(swap).toBeFocused();

  const posts = api.configPosts.length;
  await swap.click();
  await page.getByRole("menuitem", { name: /Photos/ }).click();

  await expect.poll(order).toEqual(["region-2", "region-1"]);
  await expect(sheet).toBeVisible();
  await expect(swap).toBeFocused();
  await expect(editor.locator('[data-test="swap-status"]')).toHaveText(
    "Swapped Calendar and Photos."
  );
  await expect.poll(() => api.configPosts.length).toBe(posts + 1);
  const saved = api.configPosts.at(-1).dashboardScreens.screens[0].layout.regions;
  expect(saved.map(region => [region.id, region.kind, region.size])).toEqual([
    ["region-2", "photos", 65],
    ["region-1", "calendar", 35],
  ]);

  // A swap into a split adds the Split group above Arrange; the button that
  // reverses the swap stays in the sheet's view.
  const inside = id => editor.locator(`[data-region-id="${id}"]`);
  await inside("region-2").click();
  await sheet.getByRole("button", { name: "Split region" }).click();
  await inside("region-1").click();
  await swap.click();
  await page.getByRole("menuitem").first().click();
  await expect(sheet.getByText("one cell of a split")).toBeAttached();
  await expect(swap).toBeFocused();
  await expect(swap).toBeInViewport({ ratio: 1 });

  expect(api.unmatched).toEqual([]);
  expect(consoleErrors).toEqual([]);
});

test("phone: changing Shows keeps the settings, with Undo", async ({ page, consoleErrors }) => {
  const api = await installApiMock(page);
  await gotoSettings(page);
  await expectSettingsReady(page);
  await selectCategory(page, "Screens");
  await page.locator('[data-test="screen-default-card"]').click();
  await openSection(page, "default-pages");
  await page.locator('[data-test="default-edit-pages-btn"]').click();

  const editor = page.locator(".sre-root");
  await editor.locator('[data-region-id="region-1"]').click();
  const sheet = editor.locator(".sre-rail.is-open");
  const shows = sheet.locator(".picker-trigger");
  const saved = () => api.configPosts.at(-1)?.dashboardScreens.screens[0].layout.regions[0];
  const change = async name => {
    await shows.click();
    await page.getByRole("menuitem", { name, exact: true }).click();
  };

  await sheet.getByRole("switch", { name: "Week numbers" }).click();
  await expect.poll(() => saved()?.view?.weekNumbers).toBe(true);
  const original = saved();

  await change("Photos");
  const note = sheet.locator('[data-test="shows-undo"]');
  await expect(note).toContainText("Calendar settings were reset.");
  await expectPhoneLayout(page, "shows note", { scope: ".sre-rail.is-open" });
  await note.getByRole("button", { name: "Undo" }).click();
  await expect(shows).toBeFocused();
  await expect(note).toHaveCount(0);
  await expect.poll(saved).toEqual(original);

  await change("Photos");
  await change("Calendar");
  await expect(note).toContainText("Calendar settings are back.");
  await expect.poll(saved).toEqual(original);
  expect(consoleErrors).toEqual([]);
});

// calvin-7at6.4: an app's name on a preview face must read at least as well as
// the word "Service" would in the same cell, down to the shortest cells.
test("phone: a short preview cell still says which app it shows", async ({
  page,
  consoleErrors,
}) => {
  const app = (id, size, instanceId) => ({
    id,
    size,
    kind: "service",
    instanceIds: instanceId ? [instanceId] : [],
  });
  const dashboardScreens = JSON.parse(JSON.stringify(sampleConfig.dashboardScreens));
  const [stacked, split] = dashboardScreens.screens;
  stacked.layout.direction = "column";
  stacked.layout.regions = [
    app("region-1", 20, "svc-recipes"),
    { id: "region-2", size: 20, kind: "calendar", instanceIds: [] },
    app("region-3", 60, "svc-recipes"),
  ];
  split.layout.direction = "row";
  split.layout.regions = [
    { id: "region-1", size: 40, kind: "calendar", instanceIds: [] },
    {
      ...app("region-2", 30),
      split: {
        direction: "column",
        regions: [app("region-2-a", 50, "svc-recipes"), app("region-2-b", 50)],
      },
    },
    { id: "region-3", size: 30, kind: "photos", instanceIds: [] },
  ];
  const api = await installApiMock(page, { config: { dashboardScreens } });
  const recipes = Object.values(api.instances)
    .flat()
    .find(instance => instance.id === "svc-recipes");
  recipes.name = "Recipes and the weekly shopping list";
  await gotoSettings(page);
  await expectSettingsReady(page);
  await selectCategory(page, "Screens");
  await page.locator('[data-test="screen-default-card"]').click();
  await openSection(page, "default-pages");
  await page.locator('[data-test="default-edit-pages-btn"]').click();
  const editor = page.locator(".sre-root");
  await expect(editor.locator(".sre-clockbar").first()).toBeVisible();

  for (const [tab, names] of [
    [/Home/, 3],
    [/Kitchen/, 4],
  ]) {
    await editor.getByRole("tab", { name: tab }).click();
    await expect(editor.locator(".sre-region-name")).toHaveCount(names);
    await expect(editor.getByText(recipes.name).first()).toBeAttached();
    // How much of each name shows, and how much "Service" would show there.
    const short = await editor.evaluate(root =>
      [...root.querySelectorAll(".sre-region-name.is-app-name")].flatMap(name => {
        const cell = name.closest("[data-region-id]");
        const seen = () => {
          const range = document.createRange();
          range.selectNodeContents(name);
          let { left, right, top, bottom } = range.getBoundingClientRect();
          for (let el = name; el !== cell.parentElement; el = el.parentElement) {
            if (getComputedStyle(el).overflow === "visible") continue;
            const clip = el.getBoundingClientRect();
            left = Math.max(left, clip.left);
            right = Math.min(right, clip.right);
            top = Math.max(top, clip.top);
            bottom = Math.min(bottom, clip.bottom);
          }
          return { width: Math.max(0, right - left), height: Math.max(0, bottom - top) };
        };
        const text = name.firstChild.data;
        const app = seen();
        name.firstChild.data = "Service";
        name.classList.remove("is-app-name");
        const word = seen();
        name.firstChild.data = text;
        name.classList.add("is-app-name");
        return app.width >= word.width - 1 && app.height >= word.height - 1
          ? []
          : [{ region: cell.dataset.regionId, app, word }];
      })
    );
    expect(short, `${tab}`).toEqual([]);
  }
  expect(consoleErrors).toEqual([]);
});
