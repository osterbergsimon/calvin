/**
 * Settings › Content › Photos › New share link, at 390, 800x480 (touch, with
 * the on-screen keyboard) and 1280.
 *
 * calvin-zvwd: every refused or failed create leaves its message in view above
 * the keyboard, focus on the field at fault (Create when no field is), and the
 * message announced. calvin-b1ma: the form's labels keep their lines and never
 * run under their controls. The backend is mocked by installApiMock.
 */

import { expect, test } from "@playwright/test";
import { installApiMock } from "./phone/fixtures/api-mock.js";
import {
  KIOSK_ID,
  gotoSettings,
  openSection,
  selectCategory,
} from "./phone/fixtures/navigation.js";

const json = (route, status, body) =>
  route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

const SIZES = [
  { name: "390", viewport: { width: 390, height: 844 }, hasTouch: true },
  { name: "800x480", viewport: { width: 800, height: 480 }, hasTouch: true, kiosk: KIOSK_ID },
  { name: "1280", viewport: { width: 1280, height: 800 }, hasTouch: false },
];

const MISSING = {
  detail: {
    code: "photo_folder_missing",
    message:
      "Calvin can't find the folder Guests in Local photos, so its links take no photos. " +
      "Connect its drive or put the folder back. If it is gone for good, revoke every link " +
      "to Guests, then create a new one. Or choose another folder.",
  },
};

const CASES = [
  { name: "no name", fill: { name: "" }, at: "#share-link-name", says: "Give the link a name." },
  {
    name: "no folder",
    fill: { name: "Later", folder: "" },
    at: "#share-link-folder",
    says: "Choose a folder.",
  },
  {
    name: "missing folder",
    fill: { name: "Later" },
    refusal: [409, MISSING],
    at: "#share-link-folder",
    says: MISSING.detail.message,
  },
  {
    name: "server failure",
    fill: { name: "Later" },
    refusal: [500, {}],
    at: "[data-test='share-link-submit']",
    says: "Couldn't create the link. Try again.",
  },
];

async function openForm(page, size, refusal, config) {
  await installApiMock(page, {
    config,
    overrides: refusal
      ? [
          [
            /^\/api\/share\/links$/,
            (route, { method }) => (method === "POST" ? json(route, ...refusal) : false),
          ],
        ]
      : [],
  });
  await gotoSettings(page, undefined, { kiosk: size.kiosk });
  await selectCategory(page, "Content");
  await openSection(page, "content-photos");
  await page.locator("[data-test='share-links-create']").click();
  await expect(page.locator("[data-test='share-link-form']")).toBeVisible();
}

/** Wholly inside the settings pane, and above the on-screen keyboard if it is up? */
async function expectInView(page, locator, what) {
  await expect
    .poll(
      () =>
        locator.evaluate(el => {
          const box = el.getBoundingClientRect();
          const pane = el.closest(".settings-content").getBoundingClientRect();
          const keyboard =
            parseFloat(document.documentElement.style.getPropertyValue("--osk-height")) || 0;
          const bottom = Math.min(pane.bottom, window.innerHeight - keyboard);
          // Under a pixel is rounding: WebKit's line boxes are fractions, scrolling isn't.
          if (box.top < Math.max(pane.top, 0) - 1) return `above by ${pane.top - box.top}px`;
          if (box.bottom > bottom + 1) return `below by ${box.bottom - bottom}px`;
          return "in view";
        }),
      { message: what }
    )
    .toBe("in view");
}

/**
 * Said once: focus arriving on a field reads its description, so the unseen
 * region stays empty; beside Create the message is an alert of its own.
 */
async function expectSaidOnce(page, target, refused) {
  await expect(page.locator("[data-test='share-link-announce']")).toHaveText("");
  if (refused.at.startsWith("#")) {
    await expect(target).toHaveAccessibleDescription(refused.says);
  } else {
    const alert = page.locator("[data-test='share-link-form'] [role='alert']");
    await expect(alert).toHaveText(refused.says);
  }
}

/** Press Create with it only just in view, as far from the field as it gets. */
async function refuseWith(page, refused) {
  await page.locator("#share-link-name").fill(refused.fill.name);
  if (refused.fill.folder !== undefined) {
    await page.locator("#share-link-folder").fill(refused.fill.folder);
  }
  const create = page.locator("[data-test='share-link-submit']");
  await create.evaluate(el => {
    el.focus({ preventScroll: true });
    el.scrollIntoView({ block: "end" });
  });
  await create.click();
}

for (const size of SIZES) {
  test.describe(`new share link at ${size.name}`, () => {
    test.use({ viewport: size.viewport, hasTouch: size.hasTouch });

    test("labels keep their lines and stay clear of their controls", async ({ page }) => {
      await openForm(page, size);
      const rows = page.locator("[data-test='share-link-form'] .setting-row");
      await expect(rows).toHaveCount(3);
      for (const row of await rows.all()) {
        const { lines, overlap, text } = await row.evaluate(el => {
          const label = el.querySelector(".setting-row__label");
          const info = el.querySelector(".setting-row__info").getBoundingClientRect();
          const control = el.querySelector(".setting-row__control").firstElementChild;
          const c = control.getBoundingClientRect();
          return {
            text: label.textContent.trim(),
            lines: Math.round(
              label.getBoundingClientRect().height / parseFloat(getComputedStyle(label).lineHeight)
            ),
            overlap: c.left < info.right - 0.5 && c.top < info.bottom - 0.5,
          };
        });
        expect(lines, `${text}: lines`).toBeLessThanOrEqual(1);
        expect(overlap, `${text}: control over label`).toBe(false);
      }
      // Room for Create's focus ring (2px, 2px off) below the last description.
      const text = await rows.last().locator(".setting-row__desc").boundingBox();
      const create = await page.locator("[data-test='share-link-submit']").boundingBox();
      expect(create.y - (text.y + text.height), "room above Create").toBeGreaterThanOrEqual(4);
    });

    for (const refused of CASES) {
      test(`${refused.name}: the message is in view, focused and said`, async ({ page }) => {
        await openForm(page, size, refused.refusal);
        await refuseWith(page, refused);

        const target = page.locator(refused.at);
        await expect(target).toBeFocused();
        await expectInView(page, target, "the field or button");
        const message = page
          .locator("[data-test='share-link-form'] .inline-note")
          .filter({ hasText: refused.says });
        await expectInView(page, message, "the message");
        await expectSaidOnce(page, target, refused);
      });
    }

    test("Enter from the name field leaves the folder's refusal in view", async ({ page }) => {
      await openForm(page, size, [409, MISSING]);
      const name = page.locator("#share-link-name");
      await name.click();
      await name.fill("Later");
      await page.locator("[data-test='share-link-form']").evaluate(form => form.requestSubmit());
      const folder = page.locator("#share-link-folder");
      await expect(folder).toBeFocused();
      await expectInView(page, folder, "the field");
      await expectInView(page, page.locator("#share-link-folder-error"), "the message");
    });
  });
}

// Settings UI size zooms the pane, which counts its scroll in its own pixels.
// Extra-large leaves too little room for the long refusal, so it takes a short one.
test.describe("new share link at 800x480 with a Settings UI size", () => {
  const size = SIZES[1];
  test.use({ viewport: size.viewport, hasTouch: size.hasTouch });

  for (const [uiSize, refused] of [
    ["extra-large", CASES[1]],
    ["extra-compact", CASES[2]],
  ]) {
    test(`${uiSize}: ${refused.name} is in view`, async ({ page }) => {
      await openForm(page, size, refused.refusal, { uiSize });
      await refuseWith(page, refused);
      const field = page.locator(refused.at);
      await expect(field).toBeFocused();
      await expectInView(page, field, "the field");
      await expectInView(page, page.locator(`${refused.at}-error`), "the message");
    });
  }
});
