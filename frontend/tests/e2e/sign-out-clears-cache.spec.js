/**
 * calvin-47jr — signing out deletes the API answers the service worker stored,
 * and nothing else. The caches are the browser's real ones, filled by the test:
 * the dev server registers no worker. Every route is mocked.
 */

import { expect } from "@playwright/test";
import { test } from "./phone/fixtures/phone-audit.js";
import { installApiMock } from "./phone/fixtures/api-mock.js";

test("signing out in Settings clears the stored API answers", async ({ page }) => {
  await installApiMock(page, { auth: { configured: true, authenticated: true } });
  await page.goto("/settings?category=security");
  const signOut = page.getByRole("button", { name: "Sign out", exact: true });
  await expect(signOut).toBeVisible();
  await page.evaluate(async () => {
    for (const name of ["calvin-api-old", "calvin-api-v2-build", "calvin-shell-v2-build"]) {
      const cache = await caches.open(name);
      await cache.put("/api/example", new Response("{}"));
    }
  });

  await signOut.click();

  await expect(page.locator(".auth-lock")).toBeVisible();
  await expect
    .poll(() => page.evaluate(async () => (await caches.keys()).sort()))
    .toEqual(["calvin-shell-v2-build"]);
});
