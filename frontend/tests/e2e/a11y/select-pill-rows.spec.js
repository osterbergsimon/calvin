/**
 * calvin-eo7n: the keyboard row and the chosen row of a SelectPill list must be
 * visible in every built-in theme, light and dark, and in forced colours, at the
 * desktop size and the 800x480 wall kiosk. Reads the painted styles of the
 * gallery's open list (?section=select-pill) and runs axe on it.
 */
import { expect } from "@playwright/test";
import { expectAccessible, test } from "./fixtures/axe-audit.js";

const SIZES = [
  { name: "1280x800", size: { width: 1280, height: 800 } },
  { name: "800x480", size: { width: 800, height: 480 } },
];
const BUILTIN = ["calvin", "ocean", "forest", "sunset"];

// Chromium reports colours as rgb()/rgba() strings.
// A colour-mix() result comes back as color(srgb 0.9 0.9 0.9), in 0..1.
const channels = css => {
  const numbers = (css.match(/[\d.]+/g) || []).map(Number).slice(0, 3);
  return css.startsWith("color(srgb") ? numbers.map(v => v * 255) : numbers;
};
const luminance = ([r, g, b]) => {
  const lin = [r, g, b].map(v => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
};
const contrast = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

/**
 * What the chosen row actually paints, which computed styles cannot show:
 * Chromium's forced colours lays a Canvas plate behind text. Returns the fill
 * (the row's empty right side), the corner of the label's box, a pixel on the
 * leading edge, and the best contrast of any label pixel against the fill.
 */
const painted = async page => {
  const row = page.locator('.pill__opt[aria-selected="true"]');
  const at = await row.evaluate(el => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const text = range.getBoundingClientRect();
    const box = el.getBoundingClientRect();
    return {
      x: Math.ceil(text.left - box.left) + 1,
      y: Math.ceil(text.top - box.top) + 1,
      width: Math.floor(text.width) - 2,
      height: Math.floor(text.height) - 2,
    };
  });
  const shot = (await row.screenshot()).toString("base64");
  const pixels = await page.evaluate(
    async ([png, { x, y, width, height }]) => {
      const bitmap = await createImageBitmap(
        await (await fetch(`data:image/png;base64,${png}`)).blob()
      );
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const ctx = canvas.getContext("2d");
      ctx.drawImage(bitmap, 0, 0);
      const rgb = (px, py) => Array.from(ctx.getImageData(px, py, 1, 1).data).slice(0, 3);
      const middle = Math.floor(bitmap.height / 2);
      const data = ctx.getImageData(x, y, width, height).data;
      const label = [];
      for (let i = 0; i < data.length; i += 4) label.push([data[i], data[i + 1], data[i + 2]]);
      return {
        fill: rgb(bitmap.width - 12, middle),
        edge: rgb(2, middle),
        corner: rgb(x, y),
        label,
      };
    },
    [shot, at]
  );
  return {
    ...pixels,
    inkContrast: Math.max(...pixels.label.map(p => contrast(p, pixels.fill))),
  };
};

/** Painted styles of the panel, the keyboard row and the chosen row. */
const rows = page =>
  page.evaluate(() => {
    const pick = el => {
      const s = getComputedStyle(el);
      return {
        background: s.backgroundColor,
        color: s.color,
        shadow: s.boxShadow,
        outline: `${s.outlineStyle} ${s.outlineWidth}`,
        outlineColor: s.outlineColor,
        text: el.textContent.trim(),
      };
    };
    return {
      panel: pick(document.querySelector(".pill__panel")),
      active: pick(document.querySelector(".pill__opt--active")),
      selected: pick(document.querySelector('.pill__opt[aria-selected="true"]')),
      plain: pick(
        document.querySelector('.pill__opt:not(.pill__opt--active)[aria-selected="false"]')
      ),
    };
  });

const open = async (page, { state, theme, mode }) => {
  await page.goto(
    `/ui-gallery.html?section=select-pill&state=${state}&theme=${theme}&mode=${mode}`
  );
  await expect(page.locator("body[data-gallery-ready]")).toBeAttached();
  await expect(page.locator(".pill__opt--active")).toBeVisible();
};

for (const { name, size } of SIZES) {
  for (const mode of ["light", "dark"]) {
    for (const theme of BUILTIN) {
      test.describe(`${name} · ${theme} ${mode}: SelectPill rows`, () => {
        test.use({ viewport: size, colorScheme: mode });

        test("the keyboard row and the chosen row differ from the panel and from each other", async ({
          page,
        }, testInfo) => {
          await open(page, { state: "apart", theme, mode });
          const r = await rows(page);
          expect(r.active.text).toBe("Finland");
          expect(r.selected.text).toBe("Denmark");

          // A fill that is not the panel's, on both rows, with readable text.
          expect(r.active.background).not.toBe(r.panel.background);
          expect(r.selected.background).not.toBe(r.panel.background);
          for (const row of [r.active, r.selected]) {
            expect(contrast(channels(row.color), channels(row.background))).toBeGreaterThanOrEqual(
              4.5
            );
          }
          // Each state has a mark that is not a colour, and the two marks differ.
          expect(r.active.shadow).not.toBe("none");
          expect(r.selected.shadow).not.toBe("none");
          expect(r.active.shadow).not.toBe(r.selected.shadow);
          expect(r.plain.shadow).toBe("none");

          await expectAccessible(page, testInfo, `${name}/${theme}/${mode}: select-pill rows`, {
            colorContrast: true,
          });
        });

        test("one row can be both: ring and bar together", async ({ page }) => {
          await open(page, { state: "same", theme, mode });
          const r = await rows(page);
          expect(r.active.text).toBe("Denmark");
          expect(r.selected.text).toBe("Denmark");
          expect(r.active.background).not.toBe(r.panel.background);
          expect(r.active.shadow.match(/inset/g) ?? []).toHaveLength(2);
        });
      });
    }
  }

  for (const mode of ["light", "dark"]) {
    test.describe(`${name} · ${mode}: SelectPill rows in forced colours`, () => {
      test.use({ viewport: size, colorScheme: mode });
      test.skip(
        ({ browserName }) => browserName !== "chromium",
        "Chromium forced-colours painting"
      );

      test("the chosen row is a Highlight fill and the keyboard row an outline", async ({
        page,
      }) => {
        await page.emulateMedia({ forcedColors: "active", colorScheme: mode });
        await open(page, { state: "apart", theme: "calvin", mode });
        const r = await rows(page);
        expect(r.selected.background).not.toBe(r.panel.background);
        expect(
          contrast(channels(r.selected.color), channels(r.selected.background))
        ).toBeGreaterThanOrEqual(4.5);
        expect(r.active.outline).toBe("solid 2px");
        expect(r.active.outlineColor).not.toBe(r.panel.background);
        expect(r.plain.outline).not.toBe("solid 2px");
      });

      test("the chosen row's label is painted on the fill, not on a plate", async ({ page }) => {
        await page.emulateMedia({ forcedColors: "active", colorScheme: mode });
        await open(page, { state: "apart", theme: "calvin", mode });
        const paint = await painted(page);
        expect(paint.corner, "no plate behind the label").toEqual(paint.fill);
        expect(paint.inkContrast, "the label shows on the fill").toBeGreaterThanOrEqual(4.5);
        expect(paint.edge, "no theme-coloured bar on the system fill").toEqual(paint.fill);
      });

      test("a hovered row has a dashed outline, below the keyboard row's", async ({ page }) => {
        await page.emulateMedia({ forcedColors: "active", colorScheme: mode });
        await open(page, { state: "apart", theme: "calvin", mode });
        const outline = locator =>
          locator.evaluate(el => {
            const s = getComputedStyle(el);
            return {
              line: `${s.outlineStyle} ${s.outlineWidth} ${s.outlineOffset}`,
              color: s.outlineColor,
              background: s.backgroundColor,
            };
          });
        const hovered = page.locator(".pill__opt", { hasText: "Germany" });
        await hovered.hover();
        const plain = await outline(hovered);
        expect(plain.line).toBe("dashed 1px -2px");
        expect(contrast(channels(plain.color), channels(plain.background))).toBeGreaterThanOrEqual(
          3
        );

        const keyboard = page.locator(".pill__opt--active");
        await keyboard.hover();
        expect((await outline(keyboard)).line).toBe("solid 2px -2px");

        // On the chosen row's fill the line takes the fill's text colour.
        const chosen = page.locator('.pill__opt[aria-selected="true"]');
        await chosen.hover();
        const onFill = await outline(chosen);
        expect(onFill.line).toBe("dashed 1px -2px");
        expect(
          contrast(channels(onFill.color), channels(onFill.background))
        ).toBeGreaterThanOrEqual(3);
      });

      test("the gallery's held hover matches a real pointer", async ({ page }) => {
        await page.emulateMedia({ forcedColors: "active", colorScheme: mode });
        await open(page, { state: "hover", theme: "calvin", mode });
        const row = page.locator(".pill__opt", { hasText: "Germany" });
        const outline = () =>
          row.evaluate(el => {
            const s = getComputedStyle(el);
            return `${s.outlineStyle} ${s.outlineWidth} ${s.outlineOffset} ${s.outlineColor}`;
          });
        const held = await outline();
        expect(held).toContain("dashed 1px -2px");
        await row.evaluate(el => el.removeAttribute("data-hover"));
        await row.hover();
        expect(await outline()).toBe(held);
      });

      test("a row that is both keeps its outline readable on the fill", async ({ page }) => {
        await page.emulateMedia({ forcedColors: "active", colorScheme: mode });
        await open(page, { state: "same", theme: "calvin", mode });
        const r = await rows(page);
        expect(r.active.outline).toBe("solid 2px");
        expect(
          contrast(channels(r.active.outlineColor), channels(r.active.background))
        ).toBeGreaterThanOrEqual(3);
      });
    });
  }
}

// calvin-fy80: the accent tint belongs to the keyboard row and the chosen row. Hover
// is a faint ink wash, fainter against the panel than the tint in every built-in
// theme, so a pointer resting on a third row never reads as either.
for (const mode of ["light", "dark"]) {
  test.describe(`1280x800 · ${mode}: SelectPill hover and font`, () => {
    test.use({ viewport: { width: 1280, height: 800 }, colorScheme: mode });

    test("a hovered row does not take the keyboard row's tint", async ({ page }) => {
      await open(page, { state: "apart", theme: "calvin", mode });
      const hovered = page.locator(".pill__opt", { hasText: "Germany" });
      await hovered.hover();
      const background = locator => locator.evaluate(el => getComputedStyle(el).backgroundColor);
      const r = await rows(page);
      const wash = await background(hovered);
      expect(wash).not.toBe(r.active.background);
      // Still a hover cue: the row differs from the panel and from a resting row.
      expect(wash).not.toBe(r.panel.background);
      expect(wash).not.toBe(r.plain.background);
      // Pointing at the keyboard row keeps its tint.
      await page.locator(".pill__opt--active").hover();
      expect(await background(page.locator(".pill__opt--active"))).toBe(r.active.background);
    });

    for (const theme of BUILTIN) {
      test(`${theme}: the hover wash is fainter than the tint, and the gallery holds it`, async ({
        page,
      }) => {
        await open(page, { state: "hover", theme, mode });
        const row = page.locator(".pill__opt", { hasText: "Germany" });
        const background = () => row.evaluate(el => getComputedStyle(el).backgroundColor);
        const forced = await background();
        await row.evaluate(el => el.removeAttribute("data-hover"));
        await row.hover();
        const hovered = await background();
        expect(forced).toBe(hovered);

        const r = await rows(page);
        const panel = channels(r.panel.background);
        const wash = contrast(channels(hovered), panel);
        expect(wash).toBeGreaterThanOrEqual(1.1);
        expect(wash).toBeLessThan(contrast(channels(r.active.background), panel));
      });
    }

    test("the list rows use the app font, like the trigger", async ({ page }) => {
      await open(page, { state: "apart", theme: "calvin", mode });
      const family = selector =>
        page.evaluate(s => getComputedStyle(document.querySelector(s)).fontFamily, selector);
      const trigger = await family(".pill");
      expect(trigger).toContain("IBM Plex Sans");
      expect(await family(".pill__opt")).toBe(trigger);
    });
  });
}
