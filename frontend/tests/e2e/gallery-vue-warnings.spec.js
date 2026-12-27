/**
 * calvin-30qn: the dev galleries mount without a Vue warning, and every
 * SettingsSection in them shows its title (a section with no id counts as
 * "alone" and hides it) under an id that is unique on the page.
 */

import { test, expect } from "@playwright/test";

// [name, url, scope, fewest SettingsSections the page must show]. A page whose
// sections are not found would otherwise skip the title check and pass: the auth
// and services-tab pages have none of their own (0), the rest must keep theirs.
const PAGES = [
  ["theme shape", "/ui-gallery.html?theme=light", '[data-test="gallery-theme-shape"]', 1],
  ["holidays", "/ui-gallery.html?section=holidays", '[data-test="holidays-gallery"]', 1],
  ["plugin compat", "/ui-gallery.html?section=plugin-compat", null, 1],
  ["auth dialog", "/ui-gallery.html?section=auth&state=dialog", '[data-test="auth-gallery"]', 0],
  [
    "auth dialog setup",
    "/ui-gallery.html?section=auth&state=dialog-setup",
    '[data-test="auth-gallery"]',
    0,
  ],
  ["auth lock", "/ui-gallery.html?section=auth&state=lock", '[data-test="auth-gallery"]', 0],
  [
    "auth lock setup",
    "/ui-gallery.html?section=auth&state=lock-setup",
    '[data-test="auth-gallery"]',
    0,
  ],
  [
    "auth lock signed out",
    "/ui-gallery.html?section=auth&state=lock-signed-out",
    '[data-test="auth-gallery"]',
    0,
  ],
  [
    "services tab",
    "/ui-gallery.html?section=services-tab",
    '[data-test="services-tab-gallery"]',
    0,
  ],
  [
    "clock bar, first tile empty",
    "/ui-gallery.html?section=clock-bar&bar=left&tiles=6&wall=1&empty=first",
    null,
    0,
  ],
  [
    "clock bar, editable",
    "/ui-gallery.html?section=clock-bar&bar=left&tiles=6&wall=1&editable=1",
    null,
    0,
  ],
];

for (const [name, url, scope, fewest] of PAGES) {
  test(`${name} gallery: no Vue warning, section titles shown, ids unique`, async ({ page }) => {
    const warnings = [];
    page.on("console", msg => {
      if (["warning", "error"].includes(msg.type()) && /Vue warn/.test(msg.text()))
        warnings.push(msg.text().split("\n")[0]);
    });
    page.on("pageerror", err => warnings.push(String(err)));

    await page.goto(url);
    await expect(page.locator("#gallery > *").first()).toBeVisible();
    await page.waitForTimeout(300);

    const sections = page.locator(`${scope ?? "#gallery"} section.settings-section`);
    const count = await sections.count();
    expect(count, "SettingsSections found").toBeGreaterThanOrEqual(fewest);
    for (let i = 0; i < count; i += 1) {
      const title = sections.nth(i).locator(".settings-section__eyebrow");
      await expect(title, `section ${i} title`).not.toHaveClass(/--hidden/);
      await expect(title).toBeVisible();
    }

    // Section ids only: the page has other ids of its own (not this issue's).
    const ids = await page
      .locator("section.settings-section[id]")
      .evaluateAll(els => els.map(e => e.id));
    const dupes = ids.filter((id, i) => ids.indexOf(id) !== i);
    expect(dupes).toEqual([]);
    expect(warnings).toEqual([]);
  });
}
