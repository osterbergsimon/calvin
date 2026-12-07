/**
 * calvin-9n58: a spotlight photo whose first request fails comes back on a later
 * poll although the payload never changes, on the real dashboard with a real
 * <img> request. Data and image are served by the API mock.
 */

import { expect } from "@playwright/test";
import { test } from "./phone/fixtures/phone-audit.js";
import { installApiMock } from "./phone/fixtures/api-mock.js";
import { widgetOverrides } from "./fixtures/plugin-widgets.js";

const PIXEL = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNoaGgAAAMEAYFL09IQAAAAAElFTkSuQmCC",
  "base64"
);

const SCHEMA = {
  kind: "spotlight",
  poll_interval_ms: 1000,
  hero: { path: "$.hero", title_path: "$.name", image_id_path: "$.image" },
};

test("a photo that failed once is back after a poll with the same payload", async ({ page }) => {
  const widget = widgetOverrides(
    "mealie",
    { data: 0 },
    { display_schema: SCHEMA, data: () => ({ hero: { name: "Salmon", image: "salmon" } }) }
  );
  let imageRequests = 0;
  await page.setViewportSize({ width: 800, height: 480 });
  await installApiMock(page, {
    config: widget.config,
    overrides: [
      [
        /\/images\/salmon$/,
        route => {
          imageRequests += 1;
          return imageRequests === 1
            ? route.fulfill({ status: 502, body: "" })
            : route.fulfill({ status: 200, contentType: "image/png", body: PIXEL });
        },
      ],
      ...widget.overrides,
    ],
  });
  await page.goto("/");

  const hero = page.locator(".spotlight").first();
  await expect(hero.locator('[data-test="spotlight-img"]')).toBeVisible();
  await expect(hero).not.toHaveClass(/spotlight--noimage/);
  expect(imageRequests).toBe(2);
});
