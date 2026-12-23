/**
 * calvin-7at6.2: the Undo note goes with the next edit, in the same tap that
 * makes it. Its space stays, so no control moves from under the finger.
 */

import { expect } from "@playwright/test";
import { test } from "./phone/fixtures/phone-audit.js";
import { KIOSK, PHONE } from "./phone/fixtures/navigation.js";

const DESKTOP = { width: 1280, height: 800 };

for (const [name, viewport] of Object.entries({ phone: PHONE, kiosk: KIOSK, desktop: DESKTOP })) {
  test.describe(`${name}: the Undo note`, () => {
    const touch = name !== "desktop";
    test.use({ viewport, hasTouch: touch });

    test("goes without moving a control", async ({ page, consoleErrors }) => {
      await page.goto("/ui-gallery.html?section=region-swap&state=back");
      await page.waitForSelector("body[data-gallery-ready]", { state: "attached" });
      const rail = page.locator(".sre-rail");
      const note = rail.locator('[data-test="shows-undo"]');
      const weekNumbers = rail.getByRole("switch", { name: "Week numbers" });
      await expect(note).toBeVisible();
      await weekNumbers.scrollIntoViewIfNeeded();
      const places = () =>
        rail.evaluate(el =>
          [...el.querySelectorAll("button")].map(button => {
            const { x, y } = button.getBoundingClientRect();
            return `${button.textContent.trim()} ${Math.round(x)},${Math.round(y)}`;
          })
        );
      // The Undo button goes with its note; everything else stays put.
      const rest = async () => (await places()).filter(place => !place.startsWith("Undo "));

      const before = await rest();
      const box = await weekNumbers.boundingBox();
      const point = [box.x + box.width / 2, box.y + box.height / 2];
      const tap = () => (touch ? page.touchscreen : page.mouse)[touch ? "tap" : "click"](...point);
      await tap();
      await expect(weekNumbers).toHaveAttribute("aria-checked", "true");
      await expect(note).toHaveCount(0);
      expect(await rest()).toEqual(before);
      await tap();
      await expect(weekNumbers).toHaveAttribute("aria-checked", "false");
      expect(consoleErrors).toEqual([]);
    });
  });
}
