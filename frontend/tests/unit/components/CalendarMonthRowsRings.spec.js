/**
 * Focus and selection rings of the month view's ribbons and timed rows (CLV-532).
 *
 * jsdom cannot paint, so this pins the CSS contract the gallery e2e measures:
 * `.calendar-weeks` and the day's list clip whatever bleeds past a row's box, so
 * every mark is painted inside it, and forced colours (which drops box shadows)
 * keeps a selected row apart from an unselected one.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const read = path => readFileSync(resolve(__dirname, "../../../", path), "utf-8");

const stripComments = text => text.replace(/\/\*[\s\S]*?\*\//g, "");

const rulesOf = path => {
  const style = stripComments(read(path).match(/<style[^>]*>([\s\S]*)<\/style>/)[1]);
  return [...style.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => ({
    selector: selector.trim(),
    body,
  }));
};

// Split between layers only: var() fallbacks nest commas in parentheses.
const layers = value => {
  let depth = 0;
  let flat = "";
  for (const char of value) {
    depth += char === "(" ? 1 : char === ")" ? -1 : 0;
    flat += char === "," && depth === 0 ? ";" : char;
  }
  return flat.split(";").map(layer => layer.trim());
};

const ROWS = [
  { name: "CalendarRibbon", path: "src/components/CalendarRibbon.vue", row: "ribbon" },
  { name: "CalendarTimedEvent", path: "src/components/CalendarTimedEvent.vue", row: "timed-event" },
];

describe.each(ROWS)("$name focus and selection (CLV-532)", ({ path, row }) => {
  const rules = rulesOf(path);
  const stateRules = rules.filter(({ selector }) =>
    new RegExp(`\\.${row}(:focus|\\.focused|\\.selected)`).test(selector)
  );

  it("has focus and selection rules to read", () => {
    expect(stateRules.length).toBeGreaterThan(0);
  });

  it("paints every box shadow inside the row, where its clip cannot cut it", () => {
    const shadows = stateRules.flatMap(({ body }) => {
      const value = body.match(/box-shadow:([^;]+);/)?.[1];
      return value ? layers(value) : [];
    });

    expect(shadows.length).toBeGreaterThan(0);
    for (const layer of shadows) expect(layer).toMatch(/^inset /);
  });

  it("draws the focus ring as an outline that fits inside the box", () => {
    const ring = stateRules.find(
      ({ selector, body }) => /:focus|\.focused/.test(selector) && body.includes("--focus-ring")
    );

    expect(ring, "no focus rule uses the --focus-ring token").toBeTruthy();
    expect(ring.body).toMatch(/outline:\s*2px solid var\(--focus-ring\)/);
    expect(ring.body).toMatch(/outline-offset:\s*-2px/);
  });

  it("keeps the selection ring a darker mix of --focus, in its own variable", () => {
    const selected = stateRules.find(({ body }) => body.includes("--select-ring:"));

    expect(selected, "no rule declares --select-ring").toBeTruthy();
    expect(selected.body).toMatch(
      /--select-ring:\s*color-mix\(in srgb, var\(--focus\) 76%, var\(--on-event-ink-dark\)\)/
    );
  });

  it("tells selection from focus in forced colours without the outline", () => {
    const forced = stripComments(read(path)).match(
      /@media \(forced-colors: active\) \{([\s\S]*?)\n\}\n/
    );
    expect(forced, "no forced-colors block").toBeTruthy();

    // Focus is a solid 4px Highlight outline; selection is a dashed line of its
    // own, so a row that is both shows both and one that is neither shows none.
    expect(forced[1]).toMatch(/outline:\s*4px solid Highlight/);
    expect(forced[1]).toMatch(/outline-offset:\s*-4px/);
    expect(forced[1]).toMatch(new RegExp(`\\.${row}\\.selected::after`));
    expect(forced[1]).toMatch(/border:\s*2px dashed Highlight/);
    expect(forced[1]).toMatch(/border-color:\s*Canvas/);
  });
});

describe("selection ring colour on the row's band (CLV-532)", () => {
  // The ring sits inside a --bg-1 band, so it needs 3:1 against --bg-1 in every
  // built-in theme and mode, not against white or black alone.
  const themes = JSON.parse(read("../backend/data/themes/builtin.json"));
  const theme = read("src/styles/theme.css");
  const channels = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
  const luminance = rgb => {
    const [r, g, b] = rgb.map(c => {
      const v = c / 255;
      return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a, b) => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  };

  const block = selector => {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const body = theme.match(new RegExp(`(?:^|\\n)${escaped}\\s*\\{([\\s\\S]*?)\\n\\}`))[1];
    return Object.fromEntries(
      [...body.matchAll(/^\s*--([a-z0-9-]+):\s*(#[0-9a-fA-F]{6});/gm)].map(m => [m[1], m[2]])
    );
  };

  const palettes = [
    ["calvin light", block(":root")],
    ["calvin dark", block(".dark")],
    ...Object.entries(themes).flatMap(([name, t]) => [
      [`${name} light`, t.variables ?? {}],
      [`${name} dark`, t.dark_mode ?? {}],
    ]),
  ];

  // The share of --focus in --select-ring, read from the components.
  const share = Number(
    read("src/components/CalendarRibbon.vue").match(
      /--select-ring:\s*color-mix\(in srgb, var\(--focus\) (\d+)%/
    )?.[1]
  );

  it.each(palettes)("%s keeps the ring at 3:1 on --bg-1", (name, vars) => {
    expect(share).toBeGreaterThan(0);
    // Themes inherit what they do not set from Calvin's own palette.
    const mode = name.endsWith("dark") ? block(".dark") : block(":root");
    const focus = vars.focus ?? mode.focus;
    const band = vars["bg-1"] ?? mode["bg-1"];
    if (!/^#[0-9a-f]{6}$/i.test(focus) || !/^#[0-9a-f]{6}$/i.test(band)) return;

    const ring = channels(focus).map(c => c * (share / 100));
    expect(contrast(ring, channels(band)), `${name}: ${focus} on ${band}`).toBeGreaterThanOrEqual(
      3
    );
  });
});
