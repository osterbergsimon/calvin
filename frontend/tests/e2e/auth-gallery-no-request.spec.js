/**
 * The auth gallery (`/ui-gallery.html?section=auth`) is fixed data: no state may
 * send an /api request, with a mouse or on a touch screen. The lock screen's setup
 * state used to ask the server for its one-time setup code (a loopback page does),
 * and a touch page asked for the server's address for the phone card, so a shot of
 * it showed whatever backend was running next to it.
 *
 * The setup code and address below are made up; they are what the page shows.
 */

import { test, expect } from "@playwright/test";

const STATES = [
  "dialog",
  "dialog-setup",
  "dialog-wrong",
  "dialog-network",
  "dialog-limit",
  "lock",
  "lock-setup",
  "lock-signed-out",
  "lock-ok",
];

for (const touch of [false, true]) {
  test.describe(touch ? "touch screen" : "mouse", () => {
    test.use({ hasTouch: touch });

    for (const state of STATES) {
      test(`${state} sends no /api request`, async ({ page }) => {
        const requests = [];
        page.on("request", request => {
          if (new URL(request.url()).pathname.startsWith("/api")) requests.push(request.url());
        });
        // A real backend next to the page must not be reachable either.
        await page.route("**/api/**", route => route.abort());

        await page.goto(`/ui-gallery.html?section=auth&state=${state}${touch ? "&touch=1" : ""}`);
        await expect(page.locator('[data-test="auth-gallery"]')).toHaveAttribute(
          "data-state",
          state
        );
        await expect(page.locator(".auth-gallery__title ~ *").first()).toBeVisible();
        // Long enough for a mounted-time fetch and the driven submit to have happened.
        await page.waitForTimeout(1000);

        expect(requests).toEqual([]);
      });
    }
  });
}

// By hand too: fill what the form asks for and press its button.
for (const state of [
  "dialog",
  "dialog-setup",
  "lock",
  "lock-setup",
  "lock-signed-out",
  "lock-ok",
]) {
  test(`${state}: pressing the button sends no /api request`, async ({ page }) => {
    const requests = [];
    page.on("request", request => {
      if (new URL(request.url()).pathname.startsWith("/api")) requests.push(request.url());
    });
    await page.route("**/api/**", route => route.abort());
    await page.goto(`/ui-gallery.html?section=auth&state=${state}`);
    const form = page.locator(".admin-signin__form, [data-test='auth-card']").first();
    await expect(form).toBeVisible();
    await page.waitForTimeout(500);
    for (const input of await form.locator("input[type='password']").all()) {
      await input.fill("made-up-password");
    }
    const button = form.locator("button[type='submit']");
    if (await button.count()) await button.first().click();
    await page.waitForTimeout(500);
    expect(requests).toEqual([]);
  });
}

test("touch=1 does not stick", async ({ page }) => {
  const stored = () => page.evaluate(() => localStorage.getItem("calvin-touch-controls"));
  await page.goto("/ui-gallery.html?section=auth&state=dialog&touch=1");
  await expect.poll(stored).toBe("on");
  await page.goto("/ui-gallery.html?section=auth&state=dialog");
  await expect.poll(stored).toBeNull();
});

test("lock-setup shows the made-up setup code, not the server's", async ({ page }) => {
  await page.route("**/api/**", route => route.abort());
  await page.goto("/ui-gallery.html?section=auth&state=lock-setup");
  await expect(page.locator("#auth-setup-code")).toHaveValue("FAKE-1234");
});

test("the touch phone card shows the made-up address", async ({ browser }) => {
  const context = await browser.newContext({
    hasTouch: true,
    viewport: { width: 1280, height: 800 },
  });
  const page = await context.newPage();
  await page.route("**/api/**", route => route.abort());
  await page.goto("/ui-gallery.html?section=auth&state=lock-setup&touch=1");
  await expect(page.locator(".phone-setup__qr")).toBeVisible();
  await expect(page.locator(".phone-setup")).toContainText("calvin.example.test");
  await context.close();
});

test("the driven states show their answer", async ({ page }) => {
  await page.goto("/ui-gallery.html?section=auth&state=dialog-wrong");
  await expect(page.getByText("That's not the admin password.")).toBeVisible();
  await page.goto("/ui-gallery.html?section=auth&state=dialog-network");
  await expect(page.getByText("Couldn't reach Calvin.")).toBeVisible();
  await page.goto("/ui-gallery.html?section=auth&state=dialog-limit");
  await expect(page.getByText("Too many wrong passwords. Try again in 4:32.")).toBeVisible();
  await page.goto("/ui-gallery.html?section=auth&state=lock-ok");
  await expect(page.getByText("Your admin password is set.")).toBeVisible();
});
