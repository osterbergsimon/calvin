/**
 * Visual snapshots of the UI gallery (docs/design/frontend-doctrine.md §3).
 *
 * Every shared block appears in the gallery; the snapshot makes any visual
 * change to a block show up as a diff in review instead of on the wall. The
 * gallery is a dev-only page, so this spec is the only place it is rendered in
 * CI. Baselines are committed next to this file.
 */
import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";

// The built-in palettes are the app's source of truth (backend/data/themes);
// Calvin itself lives in theme.css.
const builtinThemes = JSON.parse(
  readFileSync(new URL("../../../backend/data/themes/builtin.json", import.meta.url), "utf8")
);
const themeCss = readFileSync(new URL("../../src/styles/theme.css", import.meta.url), "utf8");
const cssPalette = selector => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const block = themeCss.match(new RegExp(`(?:^|\\n)${escaped}\\s*\\{([\\s\\S]*?)\\n\\}`));
  const vars = {};
  for (const [, name, value] of block[1].matchAll(/^\s*--([a-z0-9-]+):\s*(#[0-9a-fA-F]{3,8});/gm)) {
    vars[name] = value;
  }
  return vars;
};
const CALVIN = { variables: cssPalette(":root"), dark_mode: cssPalette(".dark") };

const VIEWPORTS = [
  { name: "1280", size: { width: 1280, height: 800 } },
  { name: "390", size: { width: 390, height: 844 } },
];

const THEMES = ["light", "dark"];

async function openGallery(page, theme) {
  await page.goto(`/ui-gallery.html?theme=${theme}`);
  await expect(page.locator('[data-test="ui-gallery"]')).toBeVisible();
  // Bundled @fontsource faces; the snapshot must not race the swap.
  await page.evaluate(() => document.fonts.ready.then(() => true));
  // One real focus state in the page: the TextField with a validation error.
  await page.locator('[data-test="gallery-text-field-focus"]').locator("input").focus();
}

// Squeeze the long-title chip into a real week-column width, then compare its
// resting height with develop's known height and prove rest, focus, selection
// and focused + selected keep the same text box.
async function narrowChipCheck(page, expectedRestingHeight) {
  await page.addStyleTag({
    content:
      '[data-test="gallery-chip-long"] { width: 40px !important; box-sizing: border-box; }\n' +
      '[data-test="gallery-chip-long"] .event-item { transition: none !important; }',
  });
  const chip = page.locator('[data-test="gallery-chip-long"] .event-item');
  const read = () =>
    chip.evaluate(el => {
      const style = getComputedStyle(el);
      const box = el.getBoundingClientRect();
      return {
        height: box.height,
        contentWidth:
          box.width -
          parseFloat(style.borderLeftWidth) -
          parseFloat(style.borderRightWidth) -
          parseFloat(style.paddingLeft) -
          parseFloat(style.paddingRight),
        borderWidths: [
          style.borderTopWidth,
          style.borderRightWidth,
          style.borderBottomWidth,
          style.borderLeftWidth,
        ],
        paddings: [style.paddingTop, style.paddingRight, style.paddingBottom, style.paddingLeft],
      };
    });

  const states = [
    ["rest", []],
    ["focused", ["focused"]],
    ["selected", ["selected"]],
    ["focused+selected", ["focused", "selected"]],
  ];
  const measured = {};
  for (const [name, classes] of states) {
    await chip.evaluate((el, classes) => {
      el.classList.toggle("focused", classes.includes("focused"));
      el.classList.toggle("selected", classes.includes("selected"));
    }, classes);
    measured[name] = await read();
  }
  const rest = measured.rest;
  expect(rest.height, "resting height differs from develop").toBeCloseTo(expectedRestingHeight, 0);
  expect(rest.borderWidths, "resting endcaps are not 1px dashed").toEqual([
    "2px",
    "1px",
    "2px",
    "1px",
  ]);

  for (const [name, state] of Object.entries(measured)) {
    expect(state.height, `${name} rewraps the long-title chip`).toBeCloseTo(rest.height, 0);
    expect(state.contentWidth, `${name} changes the text box`).toBeCloseTo(rest.contentWidth, 0);
    if (name !== "rest") {
      expect(state.borderWidths, `${name} is not 2px solid on every side`).toEqual([
        "2px",
        "2px",
        "2px",
        "2px",
      ]);
    }
  }

  // Forced colours paints a 4px band from the edge; border + padding must keep
  // the glyphs outside it, allowing the 0.075px subpixel rounding at 390.
  await page.emulateMedia({ forcedColors: "active" });
  const forced = await chip.evaluate(el => {
    const style = getComputedStyle(el);
    return {
      outlineWidth: style.outlineWidth,
      outlineOffset: style.outlineOffset,
      borderRight: style.borderRightWidth,
      paddingRight: style.paddingRight,
      borderLeft: style.borderLeftWidth,
      paddingLeft: style.paddingLeft,
    };
  });
  expect(forced.outlineWidth).toBe("4px");
  expect(forced.outlineOffset).toBe("-4px");
  const band = parseFloat(forced.outlineWidth);
  for (const [border, padding] of [
    [forced.borderLeft, forced.paddingLeft],
    [forced.borderRight, forced.paddingRight],
  ]) {
    expect(
      parseFloat(border) + parseFloat(padding),
      "the forced-colours band reaches the glyphs"
    ).toBeGreaterThanOrEqual(band - 0.1);
  }
}

// CLV-531: a day cell clips everything outside the chip, so the selection mark
// has to be painted inside it, and forced colours (which drops box shadows) has
// to keep a selected chip apart from an unselected one.
test.describe("ui gallery selected calendar chip", () => {
  const read = (page, id) =>
    page.locator(`[data-test="${id}"] .event-item`).evaluate(el => {
      const style = getComputedStyle(el);
      const box = el.getBoundingClientRect();
      const list = el.parentElement.getBoundingClientRect();
      return {
        // Split between layers, not inside a colour function's commas.
        shadows: style.boxShadow === "none" ? [] : style.boxShadow.split(/,(?![^(]*\))/),
        gaps: [box.top - list.top, list.right - box.right, box.left - list.left],
        paint: [
          style.outlineStyle === "none" ? "none" : `${style.outlineWidth} ${style.outlineColor}`,
          style.boxShadow,
          style.borderTopColor,
          style.borderRightStyle,
          style.backgroundColor,
        ].join(" | "),
        outline: [style.outlineStyle, style.outlineWidth, style.outlineOffset],
      };
    });

  for (const theme of THEMES) {
    test(`${theme}: the selection mark is painted inside the cell`, async ({ page }) => {
      await openGallery(page, theme);
      for (const id of [
        "gallery-chip-selected-edge",
        "gallery-chip-selected-middle",
        "gallery-chip-selected-hover",
        "gallery-chip-selected-focused-middle",
      ]) {
        const { shadows, gaps } = await read(page, id);
        expect(shadows.length, `${id}: no selection mark`).toBeGreaterThan(0);
        for (const layer of shadows) {
          expect(layer, `${id}: an outer shadow is clipped by the cell`).toContain("inset");
        }
        for (const gap of gaps) {
          expect(gap, `${id}: chip box leaves its clipping cell`).toBeGreaterThanOrEqual(-0.5);
        }
      }
      // The four states are told apart by what is painted.
      const states = await Promise.all(
        [
          "gallery-chip-middle",
          "gallery-chip-selected-middle",
          "gallery-chip-focused-multiday",
          "gallery-chip-selected-focused-middle",
        ].map(async id => (await read(page, id)).paint)
      );
      expect(new Set(states).size, states.join("\n")).toBe(4);
    });

    test(`${theme}: forced colours tells selection and focus apart`, async ({ page }) => {
      await page.emulateMedia({ forcedColors: "active" });
      await openGallery(page, theme);
      await page.addStyleTag({ content: ".event-item { transition: none !important; }" });
      // One chip walked through the four states, so only the state differs.
      const chip = page.locator('[data-test="gallery-chip-middle"] .event-item');
      const states = {};
      for (const [name, classes] of [
        ["rest", []],
        ["selected", ["selected"]],
        ["focused", ["focused"]],
        ["both", ["focused", "selected"]],
      ]) {
        await chip.evaluate((el, classes) => {
          el.classList.toggle("focused", classes.includes("focused"));
          el.classList.toggle("selected", classes.includes("selected"));
        }, classes);
        states[name] = {
          ...(await chip.evaluate(el => {
            const style = getComputedStyle(el);
            const line = getComputedStyle(el, "::after");
            return {
              band:
                style.outlineStyle === "none"
                  ? "none"
                  : `${style.outlineStyle} ${style.outlineWidth} ${style.outlineOffset}`,
              line: line.content === "none" ? "none" : line.borderTopStyle,
            };
          })),
          pixels: (await chip.screenshot()).toString("base64"),
        };
      }
      // Focus is the solid 4px band and selection is a dashed line: two shapes,
      // and a chip that is both carries both.
      const marks = Object.fromEntries(
        Object.entries(states).map(([name, { band, line }]) => [name, { band, line }])
      );
      expect(marks).toEqual({
        rest: { band: "none", line: "none" },
        selected: { band: "none", line: "dashed" },
        focused: { band: "solid 4px -4px", line: "none" },
        both: { band: "solid 4px -4px", line: "dashed" },
      });
      // The line has to reach the screen, over the focus band too.
      const painted = new Set(Object.values(states).map(state => state.pixels));
      expect(painted.size, "two states paint the same pixels").toBe(4);
    });
  }
});

// CLV-532: the month view's ribbons and timed rows sit in clipping boundaries
// too (.calendar-weeks and the day's list), so focus and selection are painted
// inside the row, the four states read apart, and forced colours keeps a
// selected row apart from an unselected one.
test.describe("ui gallery month view rows", () => {
  const ROWS = {
    ribbon: { selector: ".ribbon", text: ".ribbon-title", prefix: "gallery-ribbon" },
    timed: { selector: ".timed-event", text: ".timed-title", prefix: "gallery-timed" },
  };

  const read = (page, kind, id) => {
    const row = ROWS[kind];
    return page.locator(`[data-test="${row.prefix}-${id}"] ${row.selector}`).evaluate(el => {
      const style = getComputedStyle(el);
      const box = el.getBoundingClientRect();
      const cell = el.closest(".ui-gallery__month-strip, .ui-gallery__month-timed");
      const clip = cell.getBoundingClientRect();
      return {
        // Split between layers, not inside a colour function's commas.
        shadows: style.boxShadow === "none" ? [] : style.boxShadow.split(/,(?![^(]*\))/),
        outline: [style.outlineStyle, style.outlineWidth, style.outlineOffset],
        // The row may reach the edges of its stand-in container, never pass them:
        // vertically it borrows no more than the strip's own padding.
        gaps: [
          box.left - clip.left,
          clip.right - box.right,
          box.top - clip.top,
          clip.bottom - box.bottom,
        ],
        paint: [
          style.outlineStyle === "none" ? "none" : `${style.outlineWidth} ${style.outlineColor}`,
          style.boxShadow,
          style.borderTopColor,
          style.borderTopWidth,
        ].join(" | "),
      };
    });
  };

  // Where the title sits inside the clip, not inside its row: a focused ribbon
  // grows past the lane it holds, and the text must stay where it was.
  const textBox = (page, kind, id) => {
    const row = ROWS[kind];
    return page.locator(`[data-test="${row.prefix}-${id}"]`).evaluate(
      (cell, [selector, textSelector]) => {
        const el = cell.querySelector(selector);
        const text = el.querySelector(textSelector).getBoundingClientRect();
        const box = el
          .closest(".ui-gallery__month-strip, .ui-gallery__month-timed")
          .getBoundingClientRect();
        return {
          left: text.left - box.left,
          right: box.right - text.right,
          top: text.top - box.top,
          bottom: box.bottom - text.bottom,
        };
      },
      [row.selector, row.text]
    );
  };

  for (const theme of THEMES) {
    for (const [kind, ids] of Object.entries({
      ribbon: [
        "selected",
        "focused-selected",
        "continues-right-selected",
        "continues-left-focused",
      ],
      timed: ["selected", "focused-selected", "focused"],
    })) {
      test(`${theme}: a ${kind} paints focus and selection inside its clip`, async ({ page }) => {
        await openGallery(page, theme);
        for (const id of ids) {
          const { shadows, outline, gaps } = await read(page, kind, id);
          expect(
            shadows.length + (outline[0] === "none" ? 0 : 1),
            `${kind} ${id}: no mark`
          ).toBeGreaterThan(0);
          for (const layer of shadows) {
            expect(layer, `${kind} ${id}: an outer shadow is clipped`).toContain("inset");
          }
          if (outline[0] !== "none") {
            expect(outline, `${kind} ${id}: the outline is not inside the box`).toEqual([
              "solid",
              "2px",
              "-2px",
            ]);
          }
          for (const gap of gaps) {
            expect(gap, `${kind} ${id}: the row leaves its clip`).toBeGreaterThanOrEqual(-0.5);
          }
        }
      });
    }

    for (const [kind, ids] of Object.entries({
      ribbon: ["default", "focused", "selected", "focused-selected"],
      timed: ["default", "focused", "selected", "focused-selected"],
    })) {
      test(`${theme}: a ${kind} tells rest, focus, selection and both apart`, async ({ page }) => {
        await openGallery(page, theme);
        const states = await Promise.all(ids.map(async id => (await read(page, kind, id)).paint));
        expect(new Set(states).size, states.join("\n")).toBe(4);
      });

      test(`${theme}: a ${kind} keeps its text where it is through every state`, async ({
        page,
      }) => {
        await openGallery(page, theme);
        await page.addStyleTag({ content: "*, *::after { transition: none !important; }" });
        const row = ROWS[kind];
        // One row walked through the four states, so only the state differs.
        const id = ids[0];
        const el = page.locator(`[data-test="${row.prefix}-${id}"] ${row.selector}`);
        const measured = {};
        for (const [name, classes] of [
          ["rest", []],
          ["focused", ["focused"]],
          ["selected", ["selected"]],
          ["both", ["focused", "selected"]],
        ]) {
          await el.evaluate((node, classes) => {
            node.classList.toggle("focused", classes.includes("focused"));
            node.classList.toggle("selected", classes.includes("selected"));
          }, classes);
          measured[name] = await textBox(page, kind, id);
        }
        for (const name of ["focused", "selected", "both"]) {
          for (const edge of ["left", "right", "top", "bottom"]) {
            expect(measured[name][edge], `${name} moves the ${edge} of the text`).toBeCloseTo(
              measured.rest[edge] + 0,
              0
            );
          }
        }
      });
    }

    test(`${theme}: forced colours tells a selected row from a focused one`, async ({ page }) => {
      await page.emulateMedia({ forcedColors: "active" });
      await openGallery(page, theme);
      await page.addStyleTag({ content: "*, *::after { transition: none !important; }" });
      for (const kind of ["ribbon", "timed"]) {
        const row = ROWS[kind];
        const el = page.locator(`[data-test="${row.prefix}-default"] ${row.selector}`);
        const states = {};
        for (const [name, classes] of [
          ["rest", []],
          ["selected", ["selected"]],
          ["focused", ["focused"]],
          ["both", ["focused", "selected"]],
        ]) {
          await el.evaluate((node, classes) => {
            node.classList.toggle("focused", classes.includes("focused"));
            node.classList.toggle("selected", classes.includes("selected"));
          }, classes);
          states[name] = {
            ...(await el.evaluate(node => {
              const style = getComputedStyle(node);
              const line = getComputedStyle(node, "::after");
              return {
                band:
                  style.outlineStyle === "none"
                    ? "none"
                    : `${style.outlineStyle} ${style.outlineWidth} ${style.outlineOffset}`,
                line: line.content === "none" ? "none" : line.borderTopStyle,
              };
            })),
            pixels: (await el.screenshot()).toString("base64"),
          };
        }
        const marks = Object.fromEntries(
          Object.entries(states).map(([name, { band, line }]) => [name, { band, line }])
        );
        expect(marks, kind).toEqual({
          rest: { band: "none", line: "none" },
          selected: { band: "none", line: "dashed" },
          focused: { band: "solid 4px -4px", line: "none" },
          both: { band: "solid 4px -4px", line: "dashed" },
        });
        const painted = new Set(Object.values(states).map(state => state.pixels));
        expect(painted.size, `${kind}: two states paint the same pixels`).toBe(4);
      }
    });
  }
});

test.describe("ui gallery palettes", () => {
  test("the switcher reaches every built-in theme in light and dark", async ({ page }) => {
    await page.goto("/ui-gallery.html?theme=calvin");
    const gallery = page.locator('[data-test="ui-gallery"]');

    for (const name of ["Calvin", "Ocean", "Forest", "Sunset"]) {
      for (const mode of ["Light", "Dark"]) {
        await page.getByRole("radio", { name, exact: true }).click();
        await page.getByRole("radio", { name: mode, exact: true }).click();

        const theme = name.toLowerCase();
        const palette = theme === "calvin" ? CALVIN : builtinThemes[theme];
        const expected = mode === "Dark" ? palette.dark_mode["bg-0"] : palette.variables["bg-0"];

        await expect(gallery).toHaveAttribute("data-theme", theme);
        await expect(gallery).toHaveAttribute("data-mode", mode.toLowerCase());
        const actual = await gallery.evaluate(el =>
          getComputedStyle(el).getPropertyValue("--bg-0").trim()
        );
        expect(actual.toUpperCase()).toBe(expected.toUpperCase());
      }
    }
  });
});

// CLV-515: the gallery draws the event panel at the widths a real screen gives
// it, and its long state holds strings with nowhere to break.
test.describe("ui gallery event detail panel rooms", () => {
  for (const { width, phone, wide } of [
    { width: 390, phone: 358, wide: [] },
    { width: 1280, phone: 358, wide: [400, 460] },
  ]) {
    test(`real panel widths at ${width}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      await openGallery(page, "light");
      const measured = await page.evaluate(() => {
        const panels = room =>
          [...document.querySelectorAll(`[data-panel-room="${room}"] .event-detail-panel`)].filter(
            panel => panel.getClientRects().length
          );
        const widthOf = panel => Math.round(panel.getBoundingClientRect().width);
        return {
          phone: panels("phone").map(widthOf),
          wide: panels("wide").map(widthOf),
          overflow: [...panels("phone"), ...panels("wide")].map(panel => {
            const body = panel.querySelector(".event-detail__body");
            return body.scrollWidth - body.clientWidth;
          }),
          unbroken: document.querySelector('[data-test="gallery-panel-long"]').textContent,
          pageExcess: document.documentElement.scrollWidth - window.innerWidth,
        };
      });
      expect(measured.phone).toEqual([phone, phone, phone, phone]);
      expect(measured.wide).toEqual(wide);
      expect(measured.unbroken).toMatch(/https:\/\/\S{60,}/);
      expect(measured.unbroken).toMatch(/Donaudampfschifffahrtsgesellschaftskapitän/);
      for (const excess of measured.overflow) expect(excess).toBeLessThanOrEqual(0);
      expect(measured.pageExcess).toBeLessThanOrEqual(0);
    });
  }
});

// calvin-vm3n: the theme shape block shows a section the way Settings draws
// one, controls inset from the panel's border, and its intro names what it shows.
test.describe("ui gallery theme shape", () => {
  for (const viewport of VIEWPORTS) {
    test(`section controls keep the panel inset at ${viewport.name}`, async ({ page }) => {
      await page.setViewportSize(viewport.size);
      await openGallery(page, "light");
      const block = page.locator('[data-test="gallery-theme-shape"]');
      const short = await block.evaluate(el =>
        [...el.querySelectorAll(".settings-section__panel")].flatMap(panel => {
          const frame = panel.getBoundingClientRect();
          const probe = panel.appendChild(document.createElement("div"));
          probe.style.padding = "var(--panel-pad-y) var(--panel-pad-x)";
          const { paddingLeft, paddingTop } = getComputedStyle(probe);
          probe.remove();
          return [...panel.firstElementChild.children]
            .map(control => control.getBoundingClientRect())
            .map(box => ({
              inline:
                Math.min(box.left - frame.left, frame.right - box.right) - parseFloat(paddingLeft),
              block:
                Math.min(box.top - frame.top, frame.bottom - box.bottom) - parseFloat(paddingTop),
            }))
            .filter(gap => gap.inline < 0 || gap.block < 0);
        })
      );
      expect(short).toEqual([]);
      const intro = block.locator(".ui-gallery__note").first();
      for (const shown of ["section", "stepper", "clock bar's time and date", "Font row"]) {
        await expect(intro).toContainText(shown);
      }
    });
  }
});

for (const viewport of VIEWPORTS) {
  for (const theme of THEMES) {
    test.describe(`ui gallery ${viewport.name} · ${theme}`, () => {
      test.use({ viewport: viewport.size });

      test("every block, light and Backlit", async ({ page }) => {
        await openGallery(page, theme);
        await expect(page.locator('[data-test="gallery-button"]')).toBeVisible();
        await expect(page.locator('[data-test="gallery-tabs"]')).toBeVisible();
        await expect(page.locator('[data-test="gallery-dialog"]')).toBeVisible();
        // calvin-mwqo: the ProgressBar block is newer than these baselines.
        // Hidden here until CI-rendered baselines that include it are adopted;
        // the a11y gallery audit and ProgressBar.spec.js still cover it.
        // Follow-up calvin-4qdt: generate the baselines in CI, then delete
        // this addStyleTag. FieldTable (screen schedule) waits on the same
        // follow-up; its own unit spec covers the block meanwhile.
        // CLV-531: so is the chip's selection block; "selected calendar chip"
        // below and the a11y gallery audit cover it.
        // CLV-532: so is the month view's ribbon and timed-row block; "month
        // view rows" above and the a11y gallery audit cover it.
        // CLV-515: EventDetailPanel is newer than these baselines too; the
        // phone event-detail-panel spec and the a11y gallery audit cover it
        // until the same follow-up regenerates the full-page shots.
        // calvin-dugi.1: so is the theme shape block (corner presets, text
        // scale); cornerPresets.spec.js, themeShape.spec.js and the a11y
        // gallery audit cover it.
        // CLV-632: so are the dimmed tab cases; Tabs.spec.js, dimmedText.spec.js
        // and the a11y gallery audit cover them.
        // CLV-634: and the status lines and lit IconButton; StatusLines.spec.js,
        // IconButton.spec.js and the a11y gallery audit cover them.
        await page.addStyleTag({
          content:
            '[data-test="gallery-progress-bar"], [data-test="gallery-field-table"], [data-test="gallery-event-detail-panel"], [data-test="gallery-chip-selected-states"], [data-test="gallery-month-events"], [data-test="gallery-theme-shape"], [data-test="gallery-tabs-dimmed"], [data-test="gallery-status-lines"] { display: none !important; }',
        });
        await expect(page).toHaveScreenshot(`ui-gallery-${viewport.name}-${theme}.png`, {
          fullPage: true,
          animations: "disabled",
          // Font rasterisation differs slightly between distros; keep the
          // allowance tight enough that a real block change still shows.
          maxDiffPixelRatio: 0.01,
        });
      });

      test("the focused calendar chip keeps its ring inside the cell", async ({ page }) => {
        await openGallery(page, theme);

        const chip = id => page.locator(`[data-test="${id}"] .event-item`);
        const ring = async locator => {
          await locator.hover();
          return locator.evaluate(el => {
            const parent = el.parentElement.getBoundingClientRect();
            const box = el.getBoundingClientRect();
            const style = getComputedStyle(el);
            return {
              gap: {
                left: box.left - parent.left,
                right: parent.right - box.right,
                top: box.top - parent.top,
                bottom: parent.bottom - box.bottom,
              },
              transform: style.transform,
              outline: {
                width: style.outlineWidth,
                style: style.outlineStyle,
                offset: style.outlineOffset,
              },
              boxShadow: style.boxShadow,
              borderWidths: [
                style.borderTopWidth,
                style.borderRightWidth,
                style.borderBottomWidth,
                style.borderLeftWidth,
              ],
              borderStyles: [
                style.borderTopStyle,
                style.borderRightStyle,
                style.borderBottomStyle,
                style.borderLeftStyle,
              ],
            };
          });
        };

        for (const id of [
          "gallery-chip-focused",
          "gallery-chip-focused-hover",
          "gallery-chip-focused-multiday",
          "gallery-chip-focused-edge",
        ]) {
          const focused = chip(id);
          await expect(focused).toHaveClass(/focused/);
          const state = await ring(focused);

          for (const gap of Object.values(state.gap)) {
            expect(gap, `${id}: chip box leaves its clipping cell`).toBeGreaterThanOrEqual(-0.5);
          }
          expect(state.transform, `${id}: focused chip lifts under hover`).toBe("none");
          expect(state.outline).toEqual({ width: "2px", style: "solid", offset: "-2px" });
          expect(state.boxShadow, `${id}: no inset separator`).toContain("inset");
          expect(state.borderWidths, `${id}: separator is not 2px on every side`).toEqual([
            "2px",
            "2px",
            "2px",
            "2px",
          ]);
          expect(state.borderStyles, `${id}: separator is not solid on every side`).toEqual([
            "solid",
            "solid",
            "solid",
            "solid",
          ]);
        }

        // Focus must not rewrap the text: the focused chip keeps the default
        // chip's height even though its 2px border replaces the 1px endcap.
        const defaultBox = await chip("gallery-chip-default").boundingBox();
        const focusedBox = await chip("gallery-chip-focused").boundingBox();
        expect(Math.abs(focusedBox.height - defaultBox.height)).toBeLessThanOrEqual(1);

        // Forced colours changes the geometry (4px band), so check it too.
        await page.emulateMedia({ forcedColors: "active" });
        await openGallery(page, theme);
        for (const id of ["gallery-chip-focused", "gallery-chip-focused-edge"]) {
          const state = await ring(chip(id));
          expect(state.outline).toEqual({ width: "4px", style: "solid", offset: "-4px" });
          for (const gap of Object.values(state.gap)) {
            expect(gap, `${id} forced: chip box leaves its clipping cell`).toBeGreaterThanOrEqual(
              -0.5
            );
          }
        }
      });

      test("the popover, menu and colour field states", async ({ page }) => {
        await openGallery(page, theme);

        await page.locator('[data-test="gallery-menu-trigger"]').click();
        const menu = page.getByRole("menu", { name: "More actions for Family calendar" });
        await expect(menu).toBeVisible();
        // Playwright counts an off-screen fixed panel as visible; assert it is
        // actually inside the viewport and anchored by its trigger.
        const box = await menu.evaluate(el => {
          const r = el.getBoundingClientRect();
          return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
        });
        expect(box.left).toBeGreaterThanOrEqual(0);
        expect(box.top).toBeGreaterThanOrEqual(0);
        expect(box.right).toBeLessThanOrEqual(viewport.size.width);
        expect(box.bottom).toBeLessThanOrEqual(viewport.size.height);
        await expect(menu).toHaveScreenshot(`ui-gallery-menu-${viewport.name}-${theme}.png`, {
          animations: "disabled",
          maxDiffPixelRatio: 0.01,
        });
        await page.keyboard.press("Escape");
        await expect(menu).toBeHidden();

        await page.locator('[data-test="gallery-popover-trigger"]').click();
        const explainer = page.getByRole("dialog", { name: "About the connection" });
        await expect(explainer).toBeVisible();
        await expect(explainer).toHaveScreenshot(
          `ui-gallery-popover-${viewport.name}-${theme}.png`,
          { animations: "disabled", maxDiffPixelRatio: 0.01 }
        );
        await page.keyboard.press("Escape");
        await expect(explainer).toBeHidden();

        await page.locator('[data-test="gallery-colour-field"] .colour-field__trigger').click();
        const colourPicker = page.getByRole("dialog", { name: "Colour for Family calendar" });
        await expect(colourPicker).toBeVisible();
        await expect(colourPicker).toHaveScreenshot(
          `ui-gallery-colour-field-${viewport.name}-${theme}.png`,
          { animations: "disabled", maxDiffPixelRatio: 0.01 }
        );
        await page.keyboard.press("Escape");
        await expect(colourPicker).toBeHidden();
      });

      test("the dialog states", async ({ page }) => {
        await openGallery(page, theme);

        await page.locator('[data-test="open-dialog"]').click();
        await expect(page.getByRole("dialog")).toBeVisible();
        await expect(page.getByRole("dialog")).toHaveScreenshot(
          `ui-gallery-dialog-${viewport.name}-${theme}.png`,
          { animations: "disabled", maxDiffPixelRatio: 0.01 }
        );

        await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
        await expect(page.getByRole("dialog")).toBeHidden();

        await page.locator('[data-test="open-confirm"]').click();
        await expect(page.getByRole("dialog")).toBeVisible();
        await expect(page.getByRole("dialog")).toHaveScreenshot(
          `ui-gallery-confirm-${viewport.name}-${theme}.png`,
          { animations: "disabled", maxDiffPixelRatio: 0.01 }
        );
      });
    });
  }
}

// The narrow-cell checks pin rest height against develop and prove focus adds
// the ring without changing the text box at the two width-sensitive sizes.
for (const viewport of [
  { name: "390", size: { width: 390, height: 844 }, expected: 192 },
  { name: "800x480", size: { width: 800, height: 480 }, expected: 354.09 },
]) {
  test.describe(`narrow calendar chip ${viewport.name}`, () => {
    test.use({ viewport: viewport.size });

    test("resting height matches develop and focus does not rewrap", async ({ page }) => {
      await openGallery(page, "light");
      await narrowChipCheck(page, viewport.expected);
    });
  });
}

test.describe("narrow calendar chip 800x480 kiosk", () => {
  test.use({ viewport: { width: 800, height: 480 } });

  test("resting height matches develop and focus does not rewrap", async ({ page }) => {
    await openGallery(page, "light");
    await page.evaluate(() => document.documentElement.classList.add("calvin-kiosk"));
    await narrowChipCheck(page, 573.38);
  });
});

// Windows High Contrast drops author colours and box-shadows, so state and
// focus must not depend on them (calvin-kajl M2). These cases run the gallery
// with forced colours on and check the three blocks whose state is drawn with
// colour alone.
test.describe("ui gallery under forced colours", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  async function openForcedGallery(page) {
    await page.emulateMedia({ forcedColors: "active" });
    await page.goto("/ui-gallery.html?theme=light");
    await expect(page.locator('[data-test="ui-gallery"]')).toBeVisible();
  }

  // The system colours the browser actually paints with. Comparing against
  // these tells a real mark apart from a colour that forced colours flattened
  // to Canvas.
  async function systemColours(page) {
    return page.evaluate(() => {
      const resolve = property => {
        const probe = document.createElement("div");
        probe.style.backgroundColor = property;
        document.body.appendChild(probe);
        const value = getComputedStyle(probe).backgroundColor;
        probe.remove();
        return value;
      };
      return {
        canvas: resolve("Canvas"),
        canvasText: resolve("CanvasText"),
        highlight: resolve("Highlight"),
        highlightText: resolve("HighlightText"),
        selectedItem: resolve("SelectedItem"),
        selectedItemText: resolve("SelectedItemText"),
        buttonText: resolve("ButtonText"),
      };
    });
  }

  test("the switch keeps a visible track, knob and on state", async ({ page }) => {
    await openForcedGallery(page);
    const colours = await systemColours(page);
    const read = locator =>
      locator.evaluate(el => {
        const style = getComputedStyle(el);
        return {
          borderWidth: style.borderTopWidth,
          borderStyle: style.borderTopStyle,
          borderColour: style.borderTopColor,
          background: style.backgroundColor,
          knob: getComputedStyle(el, "::after").backgroundColor,
        };
      });

    const off = await read(page.getByRole("switch", { name: "Warnings" }));
    expect(off.borderStyle).toBe("solid");
    expect(parseFloat(off.borderWidth)).toBeGreaterThanOrEqual(1);
    expect(off.borderColour).toBe(colours.buttonText);
    expect(off.knob).toBe(colours.buttonText);

    const on = await read(page.getByRole("switch", { name: "Daily summary" }));
    expect(on.background).toBe(colours.highlight);
    expect(on.knob).toBe(colours.highlightText);
  });

  test("the selected segment is filled and keeps its focus ring", async ({ page }) => {
    await openForcedGallery(page);
    const colours = await systemColours(page);
    const selected = page.getByRole("radiogroup", { name: "Mode" }).locator(".seg__btn.on");

    const fill = await selected.evaluate(el => {
      const style = getComputedStyle(el);
      return { background: style.backgroundColor, colour: style.color };
    });
    // The opaque pair: Highlight is translucent in Chromium, which plates the
    // label (calvin-6apt; calendar-header-forced-colours.spec.js reads pixels).
    expect(fill.background).toBe(colours.selectedItem);
    expect(fill.colour).toBe(colours.selectedItemText);

    await selected.focus();
    const focus = await selected.evaluate(el => {
      const style = getComputedStyle(el);
      return {
        style: style.outlineStyle,
        offset: style.outlineOffset,
        colour: style.outlineColor,
      };
    });
    expect(focus.style).toBe("solid");
    expect(focus.offset).toBe("2px");
    expect(focus.colour).toBe(colours.highlight);
  });

  test("the active tab keeps its underline", async ({ page }) => {
    await openForcedGallery(page);
    const colours = await systemColours(page);
    const active = page
      .getByRole("tablist", { name: "Gallery pages" })
      .locator(".tabs__tab.is-active");

    const marks = await active.evaluate(el => {
      const style = getComputedStyle(el);
      const underline = getComputedStyle(el, "::after");
      return {
        outline:
          style.outlineStyle !== "none" && parseFloat(style.outlineWidth) > 0
            ? style.outlineColor
            : null,
        underline: parseFloat(underline.height) > 0 ? underline.backgroundColor : null,
      };
    });
    expect(marks.outline === colours.highlight || marks.underline === colours.highlight).toBe(true);
  });

  test("the progress bar keeps its track and fill", async ({ page }) => {
    await openForcedGallery(page);
    const colours = await systemColours(page);
    const bar = page.locator('[data-test="gallery-progress-bar"] .progress-bar');
    const read = locator =>
      locator.evaluate(el => {
        const style = getComputedStyle(el);
        return {
          borderWidth: style.borderTopWidth,
          borderStyle: style.borderTopStyle,
          borderColour: style.borderTopColor,
          background: style.backgroundColor,
        };
      });

    const track = await read(bar);
    expect(track.borderStyle).toBe("solid");
    expect(parseFloat(track.borderWidth)).toBeGreaterThanOrEqual(1);
    expect(track.borderColour).toBe(colours.canvasText);

    const fill = await read(bar.locator(".progress-bar__fill"));
    expect(fill.background).toBe(colours.highlight);
  });

  test("the colour dots keep their swatch", async ({ page }) => {
    await openForcedGallery(page);
    const colours = await systemColours(page);
    const dot = page
      .locator('[data-test="gallery-colour-field"] .colour-field__dot--choice')
      .first();

    const swatch = await dot.evaluate(el => {
      const style = getComputedStyle(el);
      return { adjust: style.forcedColorAdjust, background: style.backgroundColor };
    });
    expect(swatch.adjust).toBe("none");
    expect(swatch.background).not.toBe(colours.canvas);
  });
});
