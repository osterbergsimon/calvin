// The theme_api 3 shape fields a selected theme may carry (calvin-dugi.1): a font
// pairing, a relative text scale and a corner preset. The backend contract has
// already checked them; these readers check again against the same lists, so a
// stale or hand-edited theme can only ever pick an allowed value.
import { isCornerPreset } from "./cornerPresets";
import { isTypeTheme } from "./typeThemes";

export const SHAPE_API_VERSION = 3;
export const TEXT_SCALE_MIN = 0.9;
export const TEXT_SCALE_MAX = 1.15;
export const DEFAULT_TEXT_SCALE = 1;

const readsShape = theme =>
  Boolean(theme) &&
  theme.selectable !== false &&
  Number.isInteger(theme.theme_api) &&
  theme.theme_api >= SHAPE_API_VERSION;

/** `{ font, textScale, corners }` of a theme; each null when the theme leaves it to the screen. */
export function themeShape(theme) {
  if (!readsShape(theme)) return { font: null, textScale: null, corners: null };
  const scale = theme.text_scale;
  const scaleOk =
    typeof scale === "number" &&
    Number.isFinite(scale) &&
    scale >= TEXT_SCALE_MIN &&
    scale <= TEXT_SCALE_MAX;
  return {
    font: isTypeTheme(theme.font) ? theme.font : null,
    textScale: scaleOk ? scale : null,
    corners: isCornerPreset(theme.corners) ? theme.corners : null,
  };
}

/**
 * The font a screen shows: its own Font (a screen override) wins, then the
 * theme's font, then the household Font (the Default screen's). Null when
 * none is set, so the caller keeps its own default.
 */
export function resolveFont({ screenFont = null, themeFont = null, householdFont = null } = {}) {
  for (const id of [screenFont, themeFont, householdFont]) {
    if (isTypeTheme(id)) return id;
  }
  return null;
}

/** A screen's text size times the theme's scale; the theme never replaces the screen's size. */
export function scaleTextSize(size, themeScale = DEFAULT_TEXT_SCALE) {
  const scale =
    typeof themeScale === "number" && Number.isFinite(themeScale) ? themeScale : DEFAULT_TEXT_SCALE;
  if (scale === DEFAULT_TEXT_SCALE) return size;
  const match = /^(\d*\.?\d+)(rem|em|px)$/.exec(size);
  if (!match) return size;
  const value = Math.round(Number(match[1]) * scale * 10000) / 10000;
  return `${value}${match[2]}`;
}

/**
 * A px size from a screen's own setting (the clock bar's time, date, room and
 * logo sizes), times the theme's text scale. `--theme-text-scale` is 1 without
 * a theme, so the size is the screen's own.
 */
export function scaledFontPx(px) {
  return `calc(${px}px * var(--theme-text-scale, 1))`;
}
