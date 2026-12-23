/**
 * Field borders and the off switch track (calvin-ut6x).
 *
 * Light themes draw both at 60% --ink over --bg-1, which must clear 3:1
 * (WCAG 1.4.11) on every surface. Dark themes keep what they had. --line still
 * draws dividers. A custom theme with soft ink can land under 3:1 at this
 * share; only the shipped themes are held to it.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { palettes, parse, contrast, mix, THEME_CSS } from "./contrast";

const SRC = resolve(__dirname, "../../../src");
const SURFACES = ["bg-0", "bg-1", "bg-2"];
// Midnight ships from calvin-plugins, which CI does not have: its light colours.
const MIDNIGHT = {
  "bg-0": "#eceaf6",
  "bg-1": "#f7f6fc",
  "bg-2": "#ffffff",
  ink: "#1b1630",
  focus: "#6d28d9",
  err: "#b91c1c",
};
const LIGHT = [
  ...palettes().filter(p => p.mode === "light"),
  { id: "midnight", mode: "light", vars: MIDNIGHT },
];

/** Every declaration of the blocks that `selector` opens, alone or in a selector list. */
const declarations = (css, selector) => {
  const out = {};
  const plain = css.replace(/\/\*[\s\S]*?\*\//g, "");
  for (const [, found, body] of plain.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const parts = found.split(",").map(part => part.trim().replace(/\s+/g, " "));
    if (!parts.includes(selector)) continue;
    for (const declaration of body.split(";")) {
      const at = declaration.indexOf(":");
      if (at > 0)
        out[declaration.slice(0, at).trim()] = declaration
          .slice(at + 1)
          .trim()
          .replace(/\s+/g, " ");
    }
  }
  return out;
};

describe("the declarations reader", () => {
  it("sees a token set by a selector list", () => {
    const css = ":root { --a: 1; } :root, .dark { --a: 2; }";
    expect(declarations(css, ":root")["--a"]).toBe("2");
  });
});

const light = declarations(THEME_CSS, ":root");
const dark = declarations(THEME_CSS, ".dark");
const INK_MIX = /^color-mix\(in srgb, var\(--ink\) (\d+)%, var\(--bg-1\)\)$/;

const restColour = (vars, token) => {
  const share = Number(light[token]?.match(INK_MIX)?.[1]) / 100;
  return mix(parse(vars.ink), parse(vars["bg-1"]), share);
};

const chroma = rgb => Math.max(...rgb) - Math.min(...rgb);

describe("field border and off track tokens", () => {
  it("are 60% ink over --bg-1 in light themes", () => {
    expect(light["--field-border"]).toBe("color-mix(in srgb, var(--ink) 60%, var(--bg-1))");
    expect(light["--switch-track-off"]).toBe("color-mix(in srgb, var(--ink) 60%, var(--bg-1))");
  });

  it("leave dark themes as they were", () => {
    expect(dark["--field-border"]).toBe("var(--line)");
    expect(dark["--field-border-hover"]).toBe("var(--focus-edge)");
    expect(dark["--field-border-focus"]).toBe("var(--focus)");
    // `initial` makes each field fall back to the faint halo it had.
    expect(dark["--field-halo"]).toBe("initial");
    expect(dark["--switch-track-off"]).toBe("color-mix(in srgb, var(--ink) 28%, var(--bg-1))");
  });

  it("leave --line, which draws dividers, alone", () => {
    expect(light["--line"]).toBe("#dde3e8");
    expect(dark["--line"]).toBe("#27313a");
  });

  it("use the focus-ring shade, which clears 3:1, for hover and focus in light themes", () => {
    for (const token of ["--field-border-hover", "--field-border-focus", "--field-halo"]) {
      expect(light[token], token).toBe("var(--focus-ring)");
    }
  });

  it.each(LIGHT.map(p => [p.id, p.vars]))(
    "%s light: rest and error borders clear 3:1 on card, page and field",
    (_id, vars) => {
      for (const surface of SURFACES) {
        const on = parse(vars[surface]);
        for (const token of ["--field-border", "--switch-track-off"]) {
          expect(contrast(restColour(vars, token), on), `${token} on ${surface}`).toBeGreaterThan(
            3
          );
        }
        expect(contrast(parse(vars.err), on), `error on ${surface}`).toBeGreaterThan(3);
      }
    }
  );

  it.each(LIGHT.map(p => [p.id, p.vars]))(
    "%s light: an off switch is a grey track, not an accent one",
    (_id, vars) => {
      expect(chroma(restColour(vars, "--switch-track-off"))).toBeLessThan(
        chroma(parse(vars.focus)) / 2
      );
    }
  );
});

const styles = file => {
  const source = readFileSync(resolve(SRC, file), "utf-8");
  return [...source.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map(m => m[1]).join("\n");
};

/** Every control whose boundary is what says "a field is here". */
const FIELDS = [
  ["components/ui/TextField.vue", ".text-field__input"],
  ["components/ui/PasswordField.vue", ".password-field__input"],
  ["components/ui/SelectPill.vue", ".pill"],
  ["components/ui/SelectPill.vue", ".pill__search-input"],
  ["components/ui/NumberStepper.vue", ".stepper"],
  ["components/ui/ColourField.vue", ".colour-field__trigger"],
  ["components/ui/ChipMultiSelect.vue", ".chip"],
  ["components/PluginFieldRenderer.vue", ".form-input"],
  ["components/settings/shell/SettingsSearch.vue", ".settings-search__bar"],
  ["components/settings/shared/DisplayCheckDialog.vue", ".dcheck__input"],
  ["components/settings/shared/ScreenSectionIndex.vue", ".section-index__select"],
];

describe("every field reads the token", () => {
  it.each(FIELDS)("%s %s", (file, selector) => {
    expect(declarations(styles(file), selector).border).toBe("1px solid var(--field-border)");
  });

  it.each([
    ["components/ui/TextField.vue", ".text-field__input:hover:not(:disabled)", "hover"],
    ["components/ui/TextField.vue", ".text-field__input:focus", "focus"],
    ["components/ui/PasswordField.vue", ".password-field__input:hover:not(:disabled)", "hover"],
    ["components/ui/PasswordField.vue", ".password-field__input:focus", "focus"],
    ["components/ui/ColourField.vue", ".colour-field__trigger:hover", "hover"],
    ["components/PluginFieldRenderer.vue", ".form-input:focus", "focus"],
    ["components/settings/shell/SettingsSearch.vue", ".settings-search__bar:focus-within", "focus"],
  ])("%s %s takes the %s border", (file, selector, state) => {
    expect(declarations(styles(file), selector)["border-color"]).toBe(
      `var(--field-border-${state})`
    );
  });

  it.each([
    ["components/ui/PasswordField.vue", ".password-field__input:focus", 20],
    ["components/PluginFieldRenderer.vue", ".form-input:focus", 22],
  ])(
    "%s %s draws a solid halo in light and keeps its faint one in dark",
    (file, selector, share) => {
      expect(declarations(styles(file), selector)["box-shadow"]).toBe(
        `0 0 0 2px var(--field-halo, color-mix(in srgb, var(--focus) ${share}%, transparent))`
      );
    }
  );
});

describe("a field in error", () => {
  it.each([
    ["components/ui/TextField.vue", ".text-field__input"],
    ["components/ui/PasswordField.vue", ".password-field__input"],
  ])("%s stays --err at rest, hovered and focused", (file, field) => {
    const css = styles(file);
    for (const state of ["", ":hover:not(:disabled)", ":focus"]) {
      const selector = `${field}--invalid${state}`;
      expect(declarations(css, selector)["border-color"], selector).toBe("var(--err)");
    }
    // The state rules tie on specificity, so the error one has to come later.
    for (const state of [":hover:not(:disabled)", ":focus"]) {
      expect(css.indexOf(`${field}--invalid${state}`)).toBeGreaterThan(
        css.indexOf(`${field}${state} {`)
      );
    }
  });
});

/** The forced-colours blocks restate some selectors; the gallery does not hold those. */
const withoutMedia = css => css.replace(/@media[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, "");

describe("the gallery holds only the states a control draws", () => {
  const gallery = styles("dev/FieldBordersGallery.vue");
  const HELD = {
    hover: [
      [
        ".text-field__input",
        "components/ui/TextField.vue",
        ".text-field__input:hover:not(:disabled)",
      ],
      [
        ".password-field__input",
        "components/ui/PasswordField.vue",
        ".password-field__input:hover:not(:disabled)",
      ],
      [".colour-field__trigger", "components/ui/ColourField.vue", ".colour-field__trigger:hover"],
    ],
    focus: [
      [
        ".text-field__input",
        "components/ui/TextField.vue",
        ".text-field__input:focus",
        ".text-field__input:focus-visible",
      ],
      [".password-field__input", "components/ui/PasswordField.vue", ".password-field__input:focus"],
      [".form-input", "components/PluginFieldRenderer.vue", ".form-input:focus"],
      [".pill", "components/ui/SelectPill.vue", ".pill:focus-visible"],
      [
        ".colour-field__trigger",
        "components/ui/ColourField.vue",
        ".colour-field__trigger:focus-visible",
      ],
      [".chip:first-of-type", "components/ui/ChipMultiSelect.vue", ".chip:focus-visible"],
      [
        ".stepper__btn:first-of-type",
        "components/ui/NumberStepper.vue",
        ".stepper__btn:focus-visible",
      ],
    ],
  };

  it.each(Object.entries(HELD))("%s: each held control takes its own rules", (state, held) => {
    for (const [part, file, ...selectors] of held) {
      const own = Object.assign(
        {},
        ...selectors.map(s => declarations(withoutMedia(styles(file)), s))
      );
      expect(declarations(gallery, `.state-${state} :deep(${part})`), part).toEqual(own);
    }
  });

  it("forces nothing else", () => {
    const forced = [...gallery.matchAll(/\.state-(hover|focus)[^,{]*/g)].map(m => m[0].trim());
    const expected = Object.entries(HELD).flatMap(([state, held]) =>
      held.map(([part]) => `.state-${state} :deep(${part})`)
    );
    expect(forced.sort()).toEqual(expected.sort());
  });
});
