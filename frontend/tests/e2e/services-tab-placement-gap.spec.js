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
      expect(list.map(p => p.text).join(" ")).toMatch(/in the clock bar/i);
      expectSeparated(list);
    });

    test("Not on any page yet, in the clock bar", async ({ page }) => {
      const list = await pieces(rowFor(page, "Garden forecast"));
      expect(list.slice(0, 2).map(p => p.text)).toEqual([
        "Not on any page yet",
        "Put it on a page",
      ]);
      expect(list.map(p => p.text).join(" ")).toMatch(/in the clock bar/i);
      expectSeparated(list);
    });
  });
}

// ── A long page name, or several pages, wraps inside the row ─────────────────

const NARROW = [
  { name: "320", width: 320, height: 640 },
  { name: "phone", width: 390, height: 844 },
];

for (const size of NARROW) {
  test.describe(`${size.name} wide: page names stay inside their row`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width: size.width, height: size.height });
      await page.goto("/ui-gallery.html?section=services-tab");
      await expect(page.locator(".sl-row").first()).toBeVisible();
    });

    for (const [rowName, words] of [
      ["Family overview", "Kitchen and living room overview for the whole family"],
      ["Wall clock", "Home, Kitchen, Living room, Kids room, Office"],
    ]) {
      test(`${rowName}: the link wraps and ends inside the row`, async ({ page }) => {
        const row = page.locator(".sl-row", { hasText: rowName }).first();
        const link = row.locator(".svc-place .btn--link");
        await expect(link).toContainText(words);

        const { rowRight, textRight, linkHeight, lineHeight } = await row.evaluate(el => {
          const btn = el.querySelector(".svc-place .btn--link");
          const range = document.createRange();
          range.selectNodeContents(btn);
          const rects = [...range.getClientRects()];
          const cs = getComputedStyle(btn);
          return {
            rowRight: el.getBoundingClientRect().right,
            textRight: Math.max(...rects.map(r => r.right)),
            linkHeight: btn.getBoundingClientRect().height,
            lineHeight: parseFloat(cs.fontSize),
          };
        });
        // The words end before the row's border, and take more than one line.
        expect(textRight).toBeLessThanOrEqual(rowRight);
        expect(linkHeight).toBeGreaterThan(lineHeight * 2);
        // The row itself does not scroll sideways.
        expect(await row.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
      });
    }
  });
}

test.describe("the wrapping reaches only the placement line", () => {
  test("text at 800 and 1280 stays on one line; other link buttons stay nowrap", async ({
    page,
  }) => {
    for (const width of [800, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      await page.goto("/ui-gallery.html?section=services-tab");
      await expect(page.locator(".sl-row").first()).toBeVisible();
      for (const rowName of ["Family overview", "Wall clock"]) {
        const link = page.locator(".sl-row", { hasText: rowName }).first().locator(".btn--link");
        const box = await link.boundingBox();
        // One line: the control height, not two.
        expect(box.height, `${rowName} at ${width}`).toBeLessThan(60);
      }
    }
    // A link button in the same line without the class (any other link button) is
    // still one nowrap line.
    const other = await page.evaluate(() => {
      const link = document.querySelector(".svc-place .sl-meta__link");
      const copy = link.cloneNode(true);
      copy.classList.remove("sl-meta__link");
      link.after(copy);
      return getComputedStyle(copy).whiteSpace;
    });
    expect(other).toBe("nowrap");
  });

  test("a wrapped line never starts with the dot", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/ui-gallery.html?section=services-tab");
    const text = await page
      .locator(".sl-row", { hasText: "Garden forecast" })
      .first()
      .locator(".svc-place")
      .innerText();
    expect(text).not.toContain("·");
  });
});

test.describe("page links", () => {
  const widthsOf = locator =>
    locator.evaluate(el => {
      const row = el.closest(".sl-row").getBoundingClientRect();
      const box = el.getBoundingClientRect();
      return {
        width: box.width,
        inside: box.right <= row.right + 0.5,
        clipped: el.scrollWidth - el.clientWidth,
      };
    });

  for (const width of [390, 1280]) {
    test(`a short page name keeps the touch width at ${width}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      await page.goto("/ui-gallery.html?section=services-tab");
      const link = page
        .locator(".sl-row", { hasText: "Hallway forecast" })
        .first()
        .locator(".sl-meta__link");
      await link.evaluate(el => {
        el.querySelector("span:last-child, span").textContent = "TV";
      });
      expect((await widthsOf(link)).width).toBeGreaterThanOrEqual(44);
    });
  }

  for (const width of [320, 390]) {
    test(`one long word wraps inside the row at ${width}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      await page.goto("/ui-gallery.html?section=services-tab");
      const link = page
        .locator(".sl-row", { hasText: "Hallway forecast" })
        .first()
        .locator(".sl-meta__link");
      await link.evaluate(el => {
        el.querySelector("span:last-child, span").textContent =
          "Donaudampfschifffahrtsgesellschaftskapitänszimmer";
      });
      const box = await widthsOf(link);
      expect(box.inside).toBe(true);
      expect(box.clipped).toBeLessThanOrEqual(0);
    });
  }

  for (const width of [320, 390]) {
    test(`"Where web pages & apps show" wraps inside the screen at ${width}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      await page.goto("/ui-gallery.html?section=services-tab");
      const rows = page.locator('[data-test="where-shows-row"] .where-shows__where');
      await expect(rows.first()).toBeVisible();
      const right = await rows.evaluateAll(els =>
        Math.max(...els.map(el => el.getBoundingClientRect().right))
      );
      expect(right).toBeLessThanOrEqual(width);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width
      );
    });
  }
});

test("state=saved shows the real just-saved row, with its primary button", async ({ page }) => {
  await page.goto("/ui-gallery.html?section=services-tab&state=saved");
  const row = page.locator(".sl-row", { hasText: "Garden forecast" }).first();
  await expect(row.getByRole("button", { name: "Put it on a page" })).toHaveClass(/btn--primary/);
});
