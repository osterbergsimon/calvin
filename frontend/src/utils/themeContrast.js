// The browser's mirror of backend/app/services/theme_contract.py, for the theme
// editor's live answer. The server runs the real check on save and is the only
// one that can refuse; backend/tests/fixtures/theme_contract_cases.json keeps
// the two in step. The editor is stricter on two counts the design asks for:
// text is also checked on the page (bg-0), and the focus ring must show.

export const AA_RATIO = 4.5;
export const RING_RATIO = 3;
const DERIVE_AA_RATIO = 4.6;

export const TEXT_KEYS = ["ink", "ink-2", "ink-3"];
export const TONE_KEYS = ["focus", "ok", "warn", "err"];
export const PAIR_KEYS = TONE_KEYS.flatMap(tone => [`${tone}-ink`, `${tone}-text`]);

const HUE_RULES = [
  ["focus", "ok", 25],
  ["focus", "err", 25],
  ["warn", "err", 25],
  ["focus", "warn", 12],
];

// Python's round(): halves go to the even number.
const round = n => (Math.abs((n % 1) - 0.5) < 1e-12 ? 2 * Math.round(n / 2) : Math.round(n));
const clamp = n => Math.max(0, Math.min(255, round(n)));

function hslToRgb(h, s, l) {
  const k = n => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = n => l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1));
  return [f(0), f(8), f(4)].map(v => clamp(v * 255));
}

/** `{ rgb, alpha }` of an allowed colour value (hex, rgb(a), hsl(a)), or null. */
export function parseColour(value) {
  const text = String(value ?? "").trim();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(text);
  if (hex) {
    const raw = hex[1].length === 3 ? [...hex[1]].map(c => c + c).join("") : hex[1];
    const byte = i => parseInt(raw.slice(i, i + 2), 16);
    return { rgb: [byte(0), byte(2), byte(4)], alpha: raw.length === 8 ? byte(6) / 255 : 1 };
  }
  const func = /^(rgba?|hsla?)\(\s*([0-9.%\s,/+-]+?)\s*\)$/i.exec(text);
  if (!func) return null;
  const args = func[2].split(/[\s,/]+/).filter(Boolean);
  if (args.length < 3) return null;
  const share = a => (a.endsWith("%") ? parseFloat(a) / 100 : parseFloat(a));
  const alpha = args.length > 3 ? share(args[3]) : 1;
  if (func[1].toLowerCase().startsWith("rgb")) {
    const channel = a => clamp(a.endsWith("%") ? (parseFloat(a) * 255) / 100 : parseFloat(a));
    return { rgb: args.slice(0, 3).map(channel), alpha };
  }
  const hue = ((parseFloat(args[0]) % 360) + 360) % 360;
  return {
    rgb: hslToRgb(hue, parseFloat(args[1]) / 100, parseFloat(args[2]) / 100),
    alpha,
  };
}

export const toHex = rgb => `#${rgb.map(n => clamp(n).toString(16).padStart(2, "0")).join("")}`;

const WHITE = [255, 255, 255];
function flat(value, background = WHITE) {
  const parsed = parseColour(value);
  if (!parsed) return null;
  const { rgb, alpha } = parsed;
  return alpha >= 1 ? rgb : rgb.map((c, i) => round(c * alpha + background[i] * (1 - alpha)));
}

const linear = c => {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};
const luminance = ([r, g, b]) => 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);

export function contrastRatio(a, b) {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
}

const mix = (a, b, share) => a.map((c, i) => round(c * share + b[i] * (1 - share)));

function hueOf(value) {
  const [r, g, b] = flat(value).map(c => c / 255);
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  if (!d) return 0;
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60 + 360) % 360;
}

function deriveInk(palette, tone) {
  const bg = flat(palette["bg-1"]);
  const fill = flat(palette[tone], bg);
  const ink = contrastRatio(flat(palette.ink), fill);
  if (ink >= AA_RATIO) return palette.ink;
  const card = contrastRatio(bg, fill);
  if (card >= AA_RATIO) return palette["bg-1"];
  return ink > card ? palette.ink : palette["bg-1"];
}

function deriveText(palette, tone) {
  const bg = flat(palette["bg-1"]);
  const fill = flat(palette[tone], bg);
  const ink = flat(palette.ink, bg);
  for (let step = 0; step <= 100; step += 2) {
    const candidate = mix(fill, ink, 1 - step / 100);
    if (contrastRatio(candidate, bg) >= DERIVE_AA_RATIO) return toHex(candidate);
  }
  return palette.ink;
}

/** The palette with the eight -ink/-text pairs the host derives, filled in. */
export function withPairs(palette) {
  const out = { ...palette };
  for (const tone of TONE_KEYS) {
    out[`${tone}-ink`] ??= deriveInk(out, tone);
    out[`${tone}-text`] ??= deriveText(out, tone);
  }
  return out;
}

const controlsOf = palette => flat(palette["bg-2"], flat(palette["bg-1"]));

/**
 * The palette with what the host cannot derive set by hand: black or white ink
 * for a filled tone where neither derived ink (main text, card colour) can be
 * read, and a deeper tone text where the derived one is faint on Controls.
 */
export function readableInks(palette) {
  const out = { ...palette };
  const card = flat(out["bg-1"]);
  const controls = controlsOf(out);
  const ink = flat(out.ink, card);
  for (const tone of TONE_KEYS) {
    if (!out[`${tone}-text`]) {
      const text = flat(deriveText(out, tone), card);
      if (contrastRatio(text, controls) < AA_RATIO) {
        for (let step = 2; step <= 100; step += 2) {
          const next = mix(text, ink, 1 - step / 100);
          if (
            contrastRatio(next, controls) >= DERIVE_AA_RATIO &&
            contrastRatio(next, card) >= DERIVE_AA_RATIO
          ) {
            out[`${tone}-text`] = toHex(next);
            break;
          }
        }
      }
    }
    const fill = flat(out[tone], card);
    if (contrastRatio(flat(deriveInk(out, tone), card), fill) >= AA_RATIO) continue;
    out[`${tone}-ink`] =
      contrastRatio(WHITE, fill) >= contrastRatio([0, 0, 0], fill) ? "#ffffff" : "#000000";
  }
  return out;
}

/**
 * What fails in one mode's palette: `[{ key, on }]`, `key` the colour to change
 * and `on` what it fails against ("cards", "page", "controls", "fill" or
 * "ring"). A "controls" entry blames Controls (bg-2) and names the `text` that
 * cannot be read on it. The server refuses the same, except text on the page,
 * the ring, and tone text on Controls.
 */
export function checkPalette(palette) {
  const full = withPairs(palette);
  const card = flat(full["bg-1"]);
  const page = flat(full["bg-0"], card);
  const controls = controlsOf(full);
  const failures = [];
  const onControls = (value, text) => {
    if (contrastRatio(value, controls) < AA_RATIO) {
      failures.push({ key: "bg-2", on: "controls", text });
    }
  };
  for (const key of TEXT_KEYS) {
    if (contrastRatio(flat(full[key]), card) < AA_RATIO) failures.push({ key, on: "cards" });
    else {
      if (contrastRatio(flat(full[key]), page) < AA_RATIO) failures.push({ key, on: "page" });
      onControls(flat(full[key]), key);
    }
  }
  for (const tone of TONE_KEYS) {
    if (contrastRatio(flat(full[`${tone}-ink`], card), flat(full[tone], card)) < AA_RATIO) {
      failures.push({ key: tone, on: "fill" });
    }
    const text = flat(full[`${tone}-text`], card);
    if (contrastRatio(text, card) < AA_RATIO) failures.push({ key: tone, on: "cards" });
    else onControls(text, `${tone}-text`);
  }
  // theme.css: --focus-ring is color-mix(in srgb, focus 75%, ink).
  const ring = mix(flat(full.focus, card), flat(full.ink, card), 0.75);
  if (contrastRatio(ring, card) < RING_RATIO || contrastRatio(ring, page) < RING_RATIO) {
    failures.push({ key: "focus", on: "ring" });
  }
  return failures;
}

/** Status colours that are hard to tell apart (a warning, never a block). */
export function hueClashes(palette) {
  return HUE_RULES.filter(([a, b, minimum]) => {
    const distance = Math.abs(hueOf(palette[a]) - hueOf(palette[b])) % 360;
    return Math.round(Math.min(distance, 360 - distance)) < minimum;
  }).map(([a, b]) => [a, b]);
}

/** The nearest shade of one colour (toward black or white) that passes, or null. */
export function readableShade(palette, key) {
  const start = flat(palette[key]);
  const passes = value =>
    !checkPalette(readableInks({ ...palette, [key]: value })).some(f => f.key === key);
  for (let step = 2; step <= 100; step += 2) {
    for (const end of [[0, 0, 0], WHITE]) {
      const candidate = toHex(mix(start, end, 1 - step / 100));
      if (passes(candidate)) return candidate;
    }
  }
  return null;
}
