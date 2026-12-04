/**
 * CLV-526 (calvin-uyiy) — a sign-in that answers OK while the browser drops the
 * session cookie, from the Settings lock screen and from first-run setup. One
 * error, the lock screen, and no second sign-in prompt, however slow the status
 * read that finds the loss is.
 *
 * Every route is mocked by fixtures/api-mock.js, host-acting ones included.
 */

import { expect } from "@playwright/test";
import { test } from "./phone/fixtures/phone-audit.js";
import { installApiMock } from "./phone/fixtures/api-mock.js";

const reply = (route, status, body) =>
  route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

/**
 * The password is accepted but no cookie comes back: status keeps saying signed
 * out and every admin call is refused. `statusDelay` slows the reads that follow
 * the sign-in.
 */
async function installLostCookie(page, { configured, statusDelay }) {
  const seen = { signedIn: false, adminCalls: [] };
  const signIn = route => {
    seen.signedIn = true;
    return reply(route, 200, { ok: true, session: "device" });
  };
  const refuse = (route, { method, path }) => {
    seen.adminCalls.push(`${method} ${path}`);
    return reply(route, 401, { detail: { code: "admin_required", message: "Admin required." } });
  };
  await installApiMock(page, {
    auth: { configured, authenticated: false },
    overrides: [
      [/^\/api\/auth\/(login|setup)$/, signIn],
      [
        /^\/api\/auth\/status$/,
        async route => {
          if (seen.signedIn) await new Promise(resolve => setTimeout(resolve, statusDelay));
          return reply(route, 200, {
            configured: configured || seen.signedIn,
            authenticated: false,
          });
        },
      ],
      [/^\/api\/(share\/(links|folders)|auth\/keys|plugins\/github\/enumerate)$/, refuse],
    ],
  });
  return seen;
}

const SIGN_INS = [
  {
    name: "the lock screen",
    configured: true,
    async submit(page) {
      await page.locator("#auth-signin-password").fill("correct horse");
      await page.getByRole("button", { name: "Sign in" }).click();
    },
  },
  {
    name: "first-run setup",
    configured: false,
    async submit(page) {
      await page.locator("#auth-setup-code").fill("ABCD-EFGH");
      await page.locator("#auth-setup-password").fill("correct horse");
      await page.locator("#auth-setup-repeat").fill("correct horse");
      await page.getByRole("button", { name: "Set password" }).click();
    },
  },
];

// The categories whose sections ask for admin data as soon as they mount.
const PAGES = ["/settings", "/settings?category=security", "/settings?category=plugins"];

test.describe("sign-in with a lost session cookie", () => {
  for (const signIn of SIGN_INS) {
    for (const path of PAGES) {
      for (const statusDelay of [0, 1500]) {
        test(`${signIn.name} on ${path}, status after ${statusDelay} ms: one error, no dialog`, async ({
          page,
        }) => {
          const seen = await installLostCookie(page, {
            configured: signIn.configured,
            statusDelay,
          });
          await page.goto(path);
          await page.waitForLoadState("networkidle");

          await signIn.submit(page);
          const error = page.locator(".status-rail .annunciator--error");
          await expect(error).toContainText("Calvin couldn't keep you signed in.");
          await page.waitForLoadState("networkidle");

          await expect(page.getByRole("dialog")).toHaveCount(0);
          await expect(page.locator(".auth-lock")).toBeVisible();
          await expect(error).toHaveCount(1);
          // Nothing behind the lock screen was ever mounted to ask for admin data.
          expect(seen.adminCalls).toEqual([]);
        });
      }
    }
  }
});
