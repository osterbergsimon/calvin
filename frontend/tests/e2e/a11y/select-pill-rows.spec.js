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
