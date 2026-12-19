/**
 * calvin-ossw: in Web pages & apps, a row's placement line ("On Home", "Not on
 * any page yet" + "Put it on a page", "in the clock bar") must read as separate
 * words: the space comes from the layout's gap, not from whitespace in the
 * template.
 *
 * Reads the gallery's fixed-data list (`?section=services-tab`).
 */

import { test, expect } from "@playwright/test";

const SIZES = [
  { name: "phone", width: 390, height: 844 },
  { name: "wall panel", width: 800, height: 480 },
  { name: "desktop", width: 1280, height: 800 },
];

// A gap of at least this many px between two neighbours reads as a space at
// --text-meta (a space is about 3.5px wide there).
const MIN_GAP = 3;

/** Left edge of an element or the first text node, and right edge of the previous piece. */
const pieces = row =>
  row.locator(".svc-place").evaluate(place => {
    const out = [];
    const walk = node => {
      if (node.nodeType === Node.TEXT_NODE) {
        if (!node.textContent.trim()) return;
        const range = document.createRange();
        range.selectNodeContents(node);
        const rects = [...range.getClientRects()];
        const first = rects[0];
        const last = rects[rects.length - 1];
        out.push({
          text: node.textContent.trim(),
          left: first.left,
          right: last.right,
          top: first.top,
        });
      } else if (node.nodeName === "BUTTON" || node.classList?.contains("svc-unplaced")) {
        // The words, not the button's box: a link's own padding is not a space.
        const range = document.createRange();
        range.selectNodeContents(node);
        const rects = [...range.getClientRects()];
        out.push({
          text: node.textContent.trim(),
          left: rects[0].left,
          right: rects[rects.length - 1].right,
          top: rects[0].top,
        });
      } else {
        node.childNodes.forEach(walk);
      }
    };
    place.childNodes.forEach(walk);
    return out;
  });

/** Neighbours on one line must not touch. */
const expectSeparated = list => {
  expect(list.length).toBeGreaterThan(1);
  for (let i = 1; i < list.length; i += 1) {
    const [a, b] = [list[i - 1], list[i]];
    if (Math.abs(a.top - b.top) > 4) continue; // wrapped to its own line
    expect(b.left - a.right, `“${a.text}” then “${b.text}”`).toBeGreaterThanOrEqual(MIN_GAP);
  }
};

for (const size of SIZES) {
  test.describe(`${size.name}`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width: size.width, height: size.height });
      await page.goto("/ui-gallery.html?section=services-tab");
      await expect(page.locator(".sl-row").first()).toBeVisible();
    });

    const rowFor = (page, name) => page.locator(".sl-row", { hasText: name }).first();

    test("Not on any page yet / Put it on a page", async ({ page }) => {
      const list = await pieces(rowFor(page, "Shopping list"));
      expect(list.map(p => p.text)).toEqual(["Not on any page yet", "Put it on a page"]);
      expectSeparated(list);
    });

    test("On <page>", async ({ page }) => {
      const list = await pieces(rowFor(page, "Recipes"));
      expect(list[0].text).toBe("On");
      expectSeparated(list);
    });

    test("On <page> in the clock bar", async ({ page }) => {
      const list = await pieces(rowFor(page, "Hallway forecast"));
      expect(list.map(p => p.text).join(" ")).toContain("in the clock bar");
      expectSeparated(list);
    });

    test("Not on any page yet, in the clock bar", async ({ page }) => {
      const list = await pieces(rowFor(page, "Garden forecast"));
      expect(list.slice(0, 2).map(p => p.text)).toEqual([
        "Not on any page yet",
        "Put it on a page",
      ]);
      expect(list.map(p => p.text).join(" ")).toContain("in the clock bar");
      expectSeparated(list);
    });
  });
}
