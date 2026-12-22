/**
 * E2E tests for background (backend-type) plugins.
 *
 * The plugin type is still "backend" in the API; the UI and its filter call the
 * kind "Background" (CLV-63). The filter only appears when a background plugin
 * is installed, so these tests serve one from the mocked backend.
 *
 * Everything is answered by the mocked backend, so the suite runs without a
 * Calvin server and never reaches a real one.
 */

import { test, expect } from "@playwright/test";
import { installApiMock, samplePlugins } from "./phone/fixtures/api-mock.js";
import { gotoSettings, selectCategory } from "./phone/fixtures/navigation.js";

const backgroundPlugin = {
  id: "imap-background",
  name: "Mail watcher",
  type: "backend",
  version: "1.0.0",
  enabled: true,
  description: "Checks a mailbox in the background and posts new mail as events.",
  display_schema: null,
};

/** Serve the sample plugin catalogue plus one background plugin. */
const withBackgroundPlugin = [
  [
    /^\/api\/plugins$/,
    (route, { method, url }) => {
      if (method !== "GET") return false;
      const type = url.searchParams.get("plugin_type");
      const plugins = [...samplePlugins, backgroundPlugin].filter(
        plugin => !type || plugin.type === type
      );
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ plugins }),
      });
    },
  ],
];

test.describe("Backend Plugins", () => {
  test.beforeEach(async ({ page }) => {
    await installApiMock(page, { overrides: withBackgroundPlugin });
    await gotoSettings(page, "Plugins");
    await expect(page.locator(".plugins-category")).toBeVisible();
  });

  const kindFilter = page => page.locator('[role="tablist"][aria-label="Plugin kind"]');

  test("should display background tab in plugin manager", async ({ page }) => {
    await expect(
      kindFilter(page).getByRole("tab", { name: "Background", exact: true })
    ).toBeVisible();
  });

  test("should show background plugins when background tab is active", async ({ page }) => {
    await kindFilter(page).getByRole("tab", { name: "Background", exact: true }).click();

    const card = page.locator('[data-plugin-id="imap-background"]');
    await expect(card).toBeVisible();
    await expect(card).toContainText("Works in the background");
    // Only background plugins remain in the list.
    await expect(page.locator('[data-plugin-id="mealie"]')).toHaveCount(0);
  });

  test("should label the background kind in plain words", async ({ page }) => {
    await kindFilter(page).getByRole("tab", { name: "Background", exact: true }).click();

    const card = page.locator('[data-plugin-id="imap-background"]');
    await expect(card.locator(".pc-badge")).toHaveText("Background");
    await expect(card).not.toContainText("backend");
  });

  test("should filter plugins by background type", async ({ page }) => {
    const filter = kindFilter(page);
    await filter.getByRole("tab", { name: "All", exact: true }).click();
    await expect(page.locator('[data-plugin-id="imap-background"]')).toBeVisible();
    await expect(page.locator('[data-plugin-id="mealie"]')).toBeVisible();

    await filter.getByRole("tab", { name: "Background", exact: true }).click();
    await expect(page.locator('[data-plugin-id="imap-background"]')).toBeVisible();
    await expect(page.locator('[data-plugin-id="mealie"]')).toHaveCount(0);
  });

  test("should keep the chosen kind when the page finishes loading", async ({ page }) => {
    // Reopen Plugins with the photo list held back, as on a slow server.
    await gotoSettings(page);
    let release;
    const released = new Promise(resolve => (release = resolve));
    await page.route(
      url => url.pathname === "/api/images/list",
      async route => {
        await released;
        await route.fallback();
      }
    );
    const photosRequested = page.waitForRequest(
      request => new URL(request.url()).pathname === "/api/images/list"
    );
    await selectCategory(page, "Plugins");
    await photosRequested;

    const filter = kindFilter(page);
    const all = filter.getByRole("tab", { name: "All", exact: true });
    const background = filter.getByRole("tab", { name: "Background", exact: true });
    await expect(all).toHaveAttribute("aria-selected", "true");
    await background.click();
    await expect(page.locator('[data-plugin-id="mealie"]')).toHaveCount(0);

    // The catalog is listed as the last loading step, after the photos.
    const catalogRequested = page.waitForRequest(
      request => new URL(request.url()).pathname === "/api/plugins/github/enumerate"
    );
    release();
    await catalogRequested;

    await expect(background).toHaveAttribute("aria-selected", "true");
    await expect(page.locator('[data-plugin-id="imap-background"]')).toBeVisible();
    await expect(page.locator('[data-plugin-id="mealie"]')).toHaveCount(0);
  });

  test.describe("when the last background plugin is gone", () => {
    /** Serve a list that loses the background plugin on uninstall or on request. */
    const serveRemovablePlugin = async page => {
      let removed = false;
      const serve = plugins => route =>
        route.request().method() === "GET"
          ? route.fulfill({
              json: { plugins: removed ? plugins : [...plugins, backgroundPlugin] },
            })
          : route.fallback();
      await page.route(url => url.pathname === "/api/plugins", serve(samplePlugins));
      await page.route(url => url.pathname === "/api/plugins/installed", serve(samplePlugins));
      await page.route(
        url => url.pathname === `/api/plugins/installed/${backgroundPlugin.id}`,
        route => {
          removed = true;
          return route.fulfill({ json: { ok: true } });
        }
      );
      return () => (removed = true);
    };

    /** Hold back GET responses for a path until the returned function runs. */
    const hold = async (page, pathname) => {
      let release;
      const released = new Promise(resolve => (release = resolve));
      await page.route(
        url => url.pathname === pathname,
        async route => {
          await released;
          await route.fallback();
        }
      );
      return release;
    };

    const requestTo = (page, pathname) =>
      page.waitForRequest(request => new URL(request.url()).pathname === pathname);

    const chooseBackground = async page => {
      const tab = kindFilter(page).getByRole("tab", { name: "Background", exact: true });
      await tab.click();
      await expect(tab).toHaveAttribute("aria-selected", "true");
    };

    const uninstallBackground = async page => {
      await page
        .locator('[data-plugin-id="imap-background"]')
        .getByRole("button", { name: "Uninstall" })
        .click();
      await page.locator('[data-test="confirm-accept"]').click();
    };

    const expectAllPlugins = async page => {
      const filter = kindFilter(page);
      await expect(filter.getByRole("tab", { name: "Background", exact: true })).toHaveCount(0);
      await expect(filter.getByRole("tab", { name: "All", exact: true })).toHaveAttribute(
        "aria-selected",
        "true"
      );
      await expect(page.locator(".pm-list [data-plugin-id]")).toHaveCount(samplePlugins.length);
    };

    test("should show all plugins after an uninstall while the page loads", async ({ page }) => {
      await serveRemovablePlugin(page);
      await gotoSettings(page);
      const release = await hold(page, "/api/images/list");
      const photosRequested = requestTo(page, "/api/images/list");
      await selectCategory(page, "Plugins");
      await photosRequested;

      await chooseBackground(page);
      await uninstallBackground(page);
      const catalogRequested = requestTo(page, "/api/plugins/github/enumerate");
      release();
      await catalogRequested;

      await expectAllPlugins(page);
    });

    test("should show all plugins when the loaded list lacks the chosen kind", async ({ page }) => {
      const removeElsewhere = await serveRemovablePlugin(page);
      await gotoSettings(page, "Plugins");
      await expect(page.locator('[data-plugin-id="imap-background"]')).toBeVisible();
      await selectCategory(page, "Security");
      removeElsewhere();
      const release = await hold(page, "/api/plugins");
      const listRequested = requestTo(page, "/api/plugins");
      await selectCategory(page, "Plugins");
      await listRequested;

      await chooseBackground(page);
      release();

      await expectAllPlugins(page);
    });

    test("should show all plugins after an uninstall once loaded", async ({ page }) => {
      await serveRemovablePlugin(page);
      await gotoSettings(page, "Plugins");
      await chooseBackground(page);
      await uninstallBackground(page);

      await expectAllPlugins(page);
    });
  });
});
