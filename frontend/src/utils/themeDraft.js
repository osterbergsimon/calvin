// The theme editor's working copy: both palettes by role plus the three
// theme_api 3 shape fields, and what is sent to /api/themes/custom.
import { DEFAULT_CORNERS, cornerVars, isCornerPreset } from "@/styles/cornerPresets";
import { TEXT_SCALE_MAX, TEXT_SCALE_MIN, themeShape } from "@/styles/themeShape";
import { themePalette } from "./themePalettes";
import { PAIR_KEYS, parseColour, readableInks, toHex, withPairs } from "./themeContrast";

/** Every colour a person can set, grouped by what it does. */
export const ROLE_GROUPS = [
  {
    label: "Backgrounds",
    roles: [
      ["bg-0", "Page"],
      ["bg-1", "Cards"],
      ["bg-2", "Controls"],
    ],
  },
  {
    label: "Text",
    roles: [
      ["ink", "Main text"],
      ["ink-2", "Second text"],
      ["ink-3", "Quiet text"],
    ],
  },
  {
    label: "Lines",
    roles: [
      ["line", "Borders"],
      ["line-soft", "Soft dividers"],
    ],
  },
  { label: "Accent", roles: [["focus", "Accent"]] },
  {
    label: "Status",
    roles: [
      ["ok", "Good"],
      ["warn", "Warning"],
      ["err", "Problem"],
    ],
  },
  {
    label: "Calendar",
    roles: Array.from({ length: 8 }, (_, i) => [`event-${i + 1}`, `Calendar ${i + 1}`]),
  },
];

const ROLE_KEYS = ROLE_GROUPS.flatMap(group => group.roles.map(([key]) => key));
export const ROLE_NAMES = Object.fromEntries(ROLE_GROUPS.flatMap(group => group.roles));
export const MODES = ["light", "dark"];

// Shadows are not offered; theme.css's own values (calvinPalette has none).
const SHADOWS = {
  light: { shadow: "rgba(0, 0, 0, 0.1)", "shadow-hover": "rgba(0, 0, 0, 0.15)" },
  dark: { shadow: "rgba(0, 0, 0, 0.3)", "shadow-hover": "rgba(0, 0, 0, 0.4)" },
};

function draftPalette(theme, mode) {
  const dark = mode === "dark";
  const own = themePalette(theme, dark);
  const calvin = themePalette(null, dark);
  const palette = { ...SHADOWS[mode] };
  for (const [key, value] of Object.entries(own)) palette[key] = value;
  for (const key of ROLE_KEYS) {
    const parsed = parseColour(palette[key]) || parseColour(calvin[key]);
    // The colour controls speak hex; a see-through value keeps its own text.
    palette[key] = parsed.alpha < 1 ? palette[key] : toHex(parsed.rgb);
  }
  // Pairs are derived again from the colours as edited; Calvin's mirror also
  // holds screen-only tokens no theme may set.
  for (const key of PAIR_KEYS) delete palette[key];
  for (const key of Object.keys(palette)) {
    if (!ROLE_KEYS.includes(key) && !/^(shadow|today-)/.test(key)) delete palette[key];
  }
  return palette;
}

/** A draft that starts from a theme (null: Calvin). `id` is set when changing one. */
export function draftFrom(theme, { id = null, name = "" } = {}) {
  const shape = themeShape(theme);
  return {
    id,
    name,
    light: draftPalette(theme, "light"),
    dark: draftPalette(theme, "dark"),
    font: shape.font,
    textPercent: Math.round((shape.textScale ?? 1) * 100),
    corners: shape.corners ?? DEFAULT_CORNERS,
  };
}

export const TEXT_PERCENT_MIN = Math.round(TEXT_SCALE_MIN * 100);
export const TEXT_PERCENT_MAX = Math.round(TEXT_SCALE_MAX * 100);

/** The POST/PUT body of /api/themes/custom. */
export function draftBody(draft) {
  return {
    name: draft.name.trim(),
    variables: readableInks(draft.light),
    dark_mode: readableInks(draft.dark),
    font: draft.font,
    text_scale: draft.textPercent / 100,
    corners: isCornerPreset(draft.corners) ? draft.corners : DEFAULT_CORNERS,
  };
}

/** The draft as a theme this screen can show before it is saved. */
export function draftTheme(draft) {
  const body = draftBody(draft);
  return {
    ...body,
    id: draft.id,
    theme_api: 3,
    selectable: true,
    variables: withPairs(body.variables),
    dark_mode: withPairs(body.dark_mode),
  };
}

/**
 * Custom properties that draw one palette inside an element. theme.css derives
 * some tokens on :root, which a palette set further down does not re-run, so
 * they are derived here the same way.
 */
export function scopedThemeVars(palette, corners) {
  const full = withPairs(readableInks(palette));
  const vars = {};
  for (const [key, value] of Object.entries(full)) vars[`--${key}`] = value;
  const { focus, ink, "bg-1": card } = full;
  return {
    ...vars,
    "--focus-ring": `color-mix(in srgb, ${focus} 75%, ${ink})`,
    "--focus-edge": `color-mix(in srgb, ${focus} 75%, transparent)`,
    "--today-edge": full["today-edge"] ?? focus,
    "--today-tint": full["today-tint"] ?? `color-mix(in srgb, ${focus} 12%, ${card})`,
    "--row-tint": `color-mix(in srgb, ${focus} 16%, ${card})`,
    ...cornerVars(corners),
  };
}
