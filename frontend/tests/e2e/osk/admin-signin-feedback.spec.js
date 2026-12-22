/**
 * The admin sign-in dialog's answer must be in view. On a short touch screen
 * (800x480) the on-screen keyboard leaves the dialog a strip about 230px tall that
 * scrolls inside itself, and a message under the field (a wrong password, no answer
 * from Calvin) used to sit half below it. After the answer the field and its notes are
 * scrolled into view; on a mouse screen with room nothing moves; reduced motion jumps
 * instead of gliding.
 *
 * Runs in `osk-chromium` and `osk-webkit` (touch). The backend is mocked by
 * installApiMock; the 401 on a config write is what opens the dialog.
 */

import { expect, test } from "@playwright/test";
import { installApiMock } from "../phone/fixtures/api-mock.js";

const json = (route, status, body, headers = {}) =>
  route.fulfill({ status, contentType: "application/json", headers, body: JSON.stringify(body) });

const ANSWERS = {
  wrong: route => json(route, 401, { detail: "Invalid password" }),
  network: route => route.abort("connectionrefused"),
  limit: route => json(route, 429, { detail: { code: "rate_limited" } }, { "retry-after": "272" }),
};

async function openDialog(page, login) {
  await installApiMock(page, {
    auth: { configured: true, authenticated: false },
    overrides: [
      [
        /^\/api\/config$/,
        (route, { method }) =>
          method === "POST"
            ? json(route, 401, { detail: { code: "admin_required", message: "Admin required." } })
            : false,
      ],
      [/^\/api\/auth\/login$/, login],
    ],
  });
  await page.goto("/?kiosk=hallway");
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "More controls" }).click();
  await page.getByRole("menuitem", { name: /Lock layout|Unlock layout/ }).click();
  const dialog = page.getByRole("dialog", { name: "Sign in to continue" });
  await expect(dialog).toBeVisible();
  return dialog;
}

/** Is `locator` inside the part of `dialog` that shows, and above the keyboard? */
async function expectInView(dialog, locator, osk, what) {
  await expect
    .poll(
      async () => {
        const [d, box, k] = await Promise.all([
          dialog.boundingBox(),
          locator.boundingBox(),
          // The keyboard goes away when the field gives up focus (no answer, a 429).
          osk && (await osk.count()) ? osk.boundingBox() : null,
        ]);
        if (!d || !box) return `${what}: not rendered`;
        if (box.y < d.y - 0.5) return `${what}: ${d.y - box.y}px above the dialog's top`;
        const bottom = Math.min(d.y + d.height, k ? k.y : Infinity);
        if (box.y + box.height > bottom + 0.5)
          return `${what}: ${Math.round(box.y + box.height - bottom)}px below the visible edge`;
        return "in view";
      },
      { timeout: 5000 }
    )
    .toBe("in view");
}

test.describe("800x480 touch screen with the keyboard up", () => {
  test.use({ viewport: { width: 800, height: 480 }, hasTouch: true });

  // "wrong" proves the scroll. "network" and "limit" are guards: with those answers
  // the keyboard goes away and the dialog is whole, so they pass without the scroll too.
  for (const [name, message, kind] of [
    ["wrong", "That's not the admin password.", ""],
    ["network", "Couldn't reach Calvin. Check the connection and try again.", "guard, "],
    ["limit", /Too many wrong passwords\. Try again in/, "guard, "],
  ]) {
    test(`${name}: ${kind}the whole message shows above the keyboard, with the field`, async ({
      page,
    }) => {
      const dialog = await openDialog(page, ANSWERS[name]);
      const field = page.locator("#admin-signin-dialog-password");
      await field.tap();
      const osk = page.locator(".osk.osk--shown");
      await expect(osk).toBeVisible();
      await field.fill("not-the-password");
      await field.press("Enter");

      const text = dialog.getByText(message).first();
      await expect(text).toBeVisible();
      await expectInView(dialog, text, osk, "message");
      await expectInView(dialog, field, osk, "field");
    });
  }
});

test.describe("1280x800 mouse screen", () => {
  test.use({ viewport: { width: 1280, height: 800 }, hasTouch: false });

  test("a wrong password moves nothing", async ({ page }) => {
    const dialog = await openDialog(page, ANSWERS.wrong);
    const field = page.locator("#admin-signin-dialog-password");
    await field.fill("not-the-password");
    await field.press("Enter");
    await expect(dialog.getByText("That's not the admin password.")).toBeVisible();
    await page.waitForTimeout(600);
    // The dialog grows by the message and stays centred; nothing scrolls.
    expect(await dialog.evaluate(el => el.scrollTop)).toBe(0);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
  });
});

test.describe("motion", () => {
  test.use({ viewport: { width: 800, height: 480 }, hasTouch: true });

  for (const [reduced, behavior] of [
    ["reduce", "auto"],
    ["no-preference", "smooth"],
  ]) {
    test(`prefers-reduced-motion: ${reduced} scrolls with behavior ${behavior}`, async ({
      page,
    }) => {
      await page.emulateMedia({ reducedMotion: reduced });
      await page.addInitScript(() => {
        window.__scrolls = [];
        const original = Element.prototype.scrollIntoView;
        Element.prototype.scrollIntoView = function (options) {
          if (this.classList?.contains("admin-signin__fields"))
            window.__scrolls.push(options?.behavior);
          return original.call(this, options);
        };
      });
      const dialog = await openDialog(page, ANSWERS.wrong);
      const field = page.locator("#admin-signin-dialog-password");
      await field.tap();
      await field.fill("not-the-password");
      await field.press("Enter");
      await expect(dialog.getByText("That's not the admin password.")).toBeVisible();
      // At least one scroll (more when the keyboard settles after it), all this kind.
      await expect
        .poll(async () => {
          const seen = await page.evaluate(() => window.__scrolls);
          return seen.length > 0 && seen.every(value => value === behavior);
        })
        .toBe(true);
    });
  }
});
