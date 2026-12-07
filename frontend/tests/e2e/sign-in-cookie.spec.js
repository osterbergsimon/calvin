/**
 * CLV-526 (calvin-uyiy) — a sign-in that answers OK while the browser drops the
 * session cookie, from the Settings lock screen and from first-run setup. One
 * error, the lock screen, and no second sign-in prompt: when the status read
 * that follows is quick or slow, when it outlasts the client's timeout and the
 * longer retry finds the loss, and when it is never answered (then the error is
 * that Calvin could not be reached).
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
 * the sign-in; `statusAborted` leaves them unanswered.
 */
async function installLostCookie(page, { configured, statusDelay = 0, statusAborted }) {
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
          if (seen.signedIn && statusAborted) return route.abort("connectionrefused");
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

const LOST = "Calvin couldn't keep you signed in.";
const UNREACHABLE = "Couldn't reach Calvin. Check the connection and try again.";

const READS = [
  { name: "status after 0 ms", mock: { statusDelay: 0 } },
  { name: "status after 1500 ms", mock: { statusDelay: 1500 } },
  // Past the shared client's 10 s timeout; the retry waits long enough. Each
  // such run takes over 20 s, so one page per sign-in covers it: the whole
  // desktop job has to fit its CI time limit.
  {
    name: "status after 11000 ms",
    mock: { statusDelay: 11000 },
    only: ["the lock screen on /settings?category=security", "first-run setup on /settings"],
  },
  { name: "status aborted", mock: { statusAborted: true } },
];

test.describe("sign-in with a lost session cookie", () => {
  for (const signIn of SIGN_INS) {
    for (const path of PAGES) {
      for (const read of READS) {
        if (read.only && !read.only.includes(`${signIn.name} on ${path}`)) continue;
        test(`${signIn.name} on ${path}, ${read.name}: one error, no dialog`, async ({ page }) => {
          test.slow(read.mock.statusDelay > 10000);
          const seen = await installLostCookie(page, {
            configured: signIn.configured,
            ...read.mock,
          });
          await page.goto(path);
          await page.waitForLoadState("networkidle");

          await signIn.submit(page);
          const railError = page.locator(".status-rail .annunciator--error");
          const cardError = page.locator(".auth-lock").getByText(UNREACHABLE);
          const error = read.mock.statusAborted ? cardError : railError;
          await expect(error).toContainText(read.mock.statusAborted ? UNREACHABLE : LOST, {
            // 10 s for the first read to time out, then 11 s for the retry.
            timeout: 30_000,
          });
          await page.waitForLoadState("networkidle");

          await expect(page.getByRole("dialog")).toHaveCount(0);
          await expect(page.locator(".auth-lock")).toBeVisible();
          await expect(error).toHaveCount(1);
          await expect(read.mock.statusAborted ? railError : cardError).toHaveCount(0);
          // The server took the password, so the way on is to sign in.
          await expect(page.locator("#auth-signin-password")).toBeEnabled();
          // ... and focus is on it, not left on the page, so Tab does not skip it
          // (calvin-fk7q).
          await expect(page.locator("#auth-signin-password")).toBeFocused();
          if (!signIn.configured && read.mock.statusAborted) {
            // The card changed to "Sign in to Settings": it says why.
            await expect(page.locator(".auth-card__notice").first()).toHaveText(
              "Your admin password is set. Sign in with it once Calvin answers."
            );
          }
          // Nothing behind the lock screen was ever mounted to ask for admin data.
          expect(seen.adminCalls).toEqual([]);
        });
      }
    }
  }
});
