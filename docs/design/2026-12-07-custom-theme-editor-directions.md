# Custom theme editor: design directions (CLV-538)

Status: **decided by the owner on 2026-12-07; the text below the box is the directions as they were put.** Issue: calvin-dugi.

> Decided: direction B+C (every colour by role, plus save as a file and add from a file). theme_api 3: a theme carries a
> font pairing, a relative text scale (0.9 to 1.15) and a corner preset (Sharp, Soft, Round), and each screen can
> override the font. Any number of named themes; admin only; "Keep this look" for 15 s on the screen you stand at.
Mocks: `docs/design/mocks/theme-editor/index.html` on branch `osterbergsimon/clv-538-theme-editor` (frame ids such
as A1 and B2 below refer to it). The mocks link the app's own `frontend/src/styles/theme.css`, so the Paper and Backlit
role tokens are the real ones; the example theme "Plum" is a placeholder palette.

The owner asked: "Custom theme editor? Allowing to set theme: custom and adjust colors, fonts, sizes etc. using
a UI?" and "perhaps even allowing to export into a real theme plugin?"

## 1. Where theming is today

Shots of the real app (mocked API) at 390×844, 800×480 (as a paired wall panel) and 1280×800, light and dark, are in
the lane's shots folder (not committed): `current/look--*`, `current/picker--*`, and two built-in themes on the
dashboard, `current/dashboard-ocean--*` and `current/dashboard-sunset--*`.

- **Where you choose.** Settings › Screens › Default (or a screen) › Look holds three rows: Theme, Light or dark,
  Font. Theme opens a popover (`ThemePicker` → `ThemeSelector`) with a light and dark thumbnail per theme. Default is
  the household value; a screen can override it (`selectedTheme` in `utils/screenOverrides.js`, section `look`).
- **What a theme is.** A palette family under theme_api 2 ([THEME_PACKAGE_FORMAT.md](../plugins/THEME_PACKAGE_FORMAT.md)):
  one light and one dark palette of **colours only**: 14 base colours that must be set (`bg-0/1/2`, `ink`, `ink-2`,
  `ink-3`, `line`, `line-soft`, `focus`, `ok`, `warn`, `err`, `shadow`, `shadow-hover`), 8 `-ink`/`-text` pairs that
  the host derives when missing, and 8 optional calendar colours. Any other key (fonts, radii, spacing) is ignored
  and logged. `useTheme` writes the allowlisted keys onto `:root` and re-checks the value syntax.
- **The built-ins.** Calvin (the CSS defaults), Ocean, Forest and Sunset (`backend/data/themes/builtin.json`), all
  checked by `theme_contract.py` at startup like installed themes.
- **Fonts and sizes are not theme properties.** Font is its own per-screen row with three type pairings
  (`typeTheme`: Instrument, Marquee, Station; `styles/typeThemes.js`). Sizes are screen settings too: settings text
  size (`uiSize`, a zoom on the settings page), touch control size and clock bar sizes. Corner radii are layout roles
  (`--radius-control/card/panel`) that no setting changes.
- **Contrast is enforced at install and at load.** Text roles and `-text` pairs at 4.5:1 on `bg-1`, `-ink` pairs at
  4.5:1 on their tone; hue clashes between accent and status are a warning only.

What the shots show:

1. **At 800×480 the picker fits one theme at a time** (`current/picker--800x480--*`): the popover is 260 px tall
   and each theme card is about 240 px, so choosing means scrolling a list one card high.
2. **At 1280 the picker covers the top bar's Done button** (`current/picker--1280--*`): it opens upward over the
   bar. Listed under "Also noticed" in the lane report; not fixed here.
3. Ocean and Sunset tint the whole shell in both modes, so a palette-only theme already changes the look a lot
   (`current/dashboard-sunset--800x480--light.png`).

What the code shows that shapes every direction:

4. **A theme can only be installed from a GitHub repository or a backup.** `POST /api/plugins/install` takes an
   uploaded zip but goes through the plugin installer; it has no theme branch. "Add from a file" (direction C) needs
   a new path.
5. **Installed themes are already in the backup** (`services/backup/exporter.py`, `packages/themes`). A custom
   theme stored as an installed theme package is backed up and restored with no extra work.
6. **Calvin's own light accent is 2.68:1 on white** (`#e08a1e` on `#ffffff`). It passes because no rule asks the raw
   accent for 3:1: the focus ring is derived (`color-mix(focus 75%, ink)`, 4.07:1) and text on the accent uses the
   `-ink` pair. A flat "accent ≥ 3:1" guard would refuse Calvin itself, so the guards below check the **derived**
   parts: the focus ring on `bg-0` and `bg-1`, and the `-ink`/`-text` pairs.
7. A kiosk applies a theme by id. If a theme's colours change and its id does not, a kiosk that already shows it
   keeps the old colours until it reloads; an editor makes that common, so every direction bumps the theme's
   version on save and the kiosk re-reads a selected theme whose version changed (see §5).

## 2. Shared by every direction

### Where it lives

- **Entry: the theme picker (E1).** "Your themes" come first, then built-in and installed ones. One "+ Make a theme"
  action at the end; a theme made here has "Change {name}" on its card. The picker stays where it is (Screens ›
  Look), so choosing a theme stays per screen.
- **The editor is a full dialog** (the shared `Dialog`, full size on a phone), like the clock bar editor: controls
  in a rail, a stage that previews the result, Save in the footer. Only the stage takes the new colours while
  editing; the rest of Calvin keeps its look until Save.
- **Managing** (C only): Plugins › Themes lists themes made here with Change, Save as a file and Delete.

### Data model and storage

A theme made in Calvin **is a theme package**, stored exactly like an installed one:

```
{themes_dir}/plum/theme.json      # theme_api 2, both palettes, all 22 colours after derivation
```

```json
{
  "id": "plum", "name": "Plum", "version": "1.0.3", "theme_api": 2,
  "description": "Made in Calvin.",
  "variables": { "bg-0": "#f2eef4", "...": "..." },
  "dark_mode": { "bg-0": "#120e15", "...": "..." },
  "made_here": { "from": "calvin", "accent": "#8a4fa3", "background": "warm", "text": "standard" }
}
```

- **Household, not per screen.** The theme itself lives on the server and is shared by every screen. Which theme a
  screen uses stays per screen through the existing `selectedTheme` override, with Default as the household value.
  This matches calvin-m23u (theme, light/dark and font are per screen with a household default) and needs no new
  scope plumbing.
- `made_here` is the editor's recipe so it can reopen a theme with the same controls (A and C). B stores no recipe:
  the colours are the recipe. Older Calvins must tolerate the extra key; to verify before building (if not, the
  recipe goes in a sibling `made-here.json`).
- Ids come from the name (`plum`, then `plum-2` on a clash); built-in ids are reserved. Each save bumps the patch
  version.
- Making, changing and deleting a theme needs an admin sign-in, like installing one. Choosing one does not.
- Deleting a theme that screens use lists them ("Default and Kitchen use Plum; they will go back to Calvin") and
  asks first.

### Guards (what "unreadable" means)

The floor from the brief, applied to what is actually drawn:

| Part | Floor | Against |
| --- | --- | --- |
| Text, second text, quiet text | 4.5:1 | cards (`bg-1`), page (`bg-0`) and controls (`bg-2`) |
| Text on a filled accent or status (`-ink`) | 4.5:1 | its fill |
| Accent and status used as text (`-text`) | 4.5:1 | cards |
| Focus ring (derived from the accent) | 3:1 | cards and page |
| Accent next to good, warning and problem | hue apart | warning only, as in the format today |

The checks are `theme_contract.py`'s. The editor runs the same arithmetic in the browser for a live answer (a small
JS mirror with a parity test over shared fixtures); the server runs the real check on save and is the only one that
can refuse. Verdicts are words: "Easy to read", "Too faint", "Shows clearly", "Stands apart". No ratios on screen.

### The way back (C3, every direction)

1. The editor cannot save a palette that fails the text floors (A corrects it, B holds Save).
2. While editing, only the stage changes.
3. The first time a theme is used on the screen you are standing at, a bar asks "Keep Plum on this screen?" and
   goes back to the previous theme after 15 seconds, like a display-resolution change. OK on a remote keeps it;
   any other key or no answer goes back.
4. Screens › {screen} › Look keeps its Reset (to the Default screen's theme, or Calvin).
5. **Forced colours are untouched**: the system colours replace every theme colour, so no theme can affect that
   mode. In the editor the colour swatches alone opt out (`forced-color-adjust: none`, the colour is the
   information) and carry their value as text; the stage follows forced colours and says so.

### Fonts and sizes

The owner asked for fonts and sizes. A theme under theme_api 2 is colours only, by decision (themes audit D1 and the
format doc), and fonts and sizes are already per-screen settings next to the theme. **Every direction leaves them
where they are**: the editor's footer says "Font and sizes stay in Look and Display", and those rows are one tap
away. Putting a font in a theme file would need theme_api 3, a contract change on a high-risk path; it is question 2
below. Corner radius is not offered in any direction: the radius roles are layout, and the 800×480 fit and the
clock bar fit rule assume them.

## 3. The directions

### A. Adjust a theme (least change)

Mocks: A1 (800×480, light), A2 (390, dark), A3 (390, light, the guard).

- **What you change:** start from (Calvin, Ocean, Forest, Sunset or any installed theme), accent (a short row of
  suggested accents plus "your colour" through the existing `ColourField`), background (Neutral, Warm, Cool,
  Accent: a 2–6% tint of the surfaces and lines), text (Standard, Stronger: second and quiet text moved toward the
  main text). Name.
- **What Calvin works out:** both modes' 22 colours. The accent you pick is for the mode you are looking at; the
  other mode's shade is found by mixing toward white or black (in oklab) until its ring passes on that mode's
  surfaces. The `-ink`/`-text` pairs use the existing derivation.
- **Guard:** never a refusal. A pale accent is replaced by the nearest deeper shade whose ring passes, and the note
  says so (A3: `#f2c230` becomes `#d0a92f` in light mode; ring 3.43:1 on cards, 3.03:1 on the page). "Use my colour
  anyway" keeps the accent fill but the derived ring and text still pass.
- **Layout:** 800×480 is rail (330 px) + stage with the light and dark preview side by side. On a phone the
  preview stays on top with a Light/Dark switch.
- **Backend:** `POST /api/themes/custom`, `PUT /api/themes/custom/{id}` (admin) that write the package through
  `theme_installer` and run `check_theme`; delete through the existing uninstall. A version field on the theme
  list so kiosks re-read a changed theme.
- **Frontend:** `ThemeEditorDialog` (rail, stage, footer), a `ThemePreview` stage built from the shared blocks in a
  container with the theme's variables set on it (no iframe, no second dashboard), `utils/themePalette.js` (generator
  and checks), the picker's "Your themes" section, the "Keep this look?" bar.
- **Cost:** about 5–6 days (backend 1.5, frontend 3, tests including a11y and the 800×480 e2e 1–1.5).
- **Trade-off:** fast to use and hard to get wrong, but you cannot set, say, the page colour exactly.

### B. Every colour, by role

Mocks: B1 (1280, light), B2 (800×480, dark), B3 (390, light).

- **What you change:** all 14 base colours and the 8 calendar colours, grouped by what they do (Backgrounds, Text,
  Lines, Accent, Status, Calendar), each with its light and dark value side by side. Shadows and the `-ink`/`-text`
  pairs stay derived and are not shown.
- **Guard:** per cell, in words. A text colour below the floor or an accent whose ring falls below 3:1 is marked
  "Too faint", the footer names it, and Save is held; "Make it readable" moves it to the nearest passing shade. Hue
  clashes warn.
- **Layout:** at 1280 the list and the stage fit together (B1). **At 800×480 they do not**: the groups become tabs and
  Preview is its own tab (B2), so on the wall you cannot see a change and the dashboard at once. On a phone each role
  stacks its two values (B3).
- **Backend:** as A, without the recipe.
- **Frontend:** as A, plus the role grid, per-cell checks and the tabbed panel layout.
- **Cost:** about 7–9 days.
- **Trade-off:** full control and a natural fit for people who make themes for others, but 44 colour choices is a
  lot on a wall panel, and most changes take several coordinated edits (page, cards and lines together) to look
  right.

### C. A, plus "Save as a file" and "Add a theme from a file"

Mocks: E1 and the A frames for the editor, C1 (1280, light), C2 (390, dark), C3 (800×480, the way back).

- **Save as a file:** `GET /api/themes/{id}/export` returns `plum.zip` holding `plum/theme.json`, exactly the stored
  package: theme_api 2, both palettes with every derived colour written out, `made_here` kept. It installs on any
  Calvin that reads theme_api 2 and can be submitted to the theme catalogue as is.
- **Add a theme from a file:** a new upload route for themes (`POST /api/themes/install`, admin) that unpacks with the
  installer's existing zip checks and runs `check_theme`. It shows the theme's two thumbnails first, handles a name
  clash in words ("Add Plum 2" or "Replace my Plum"), and a refused file says why and offers "Open in the editor" so
  it can be fixed instead of being a dead end (C2). A file with `made_here` reopens in A's controls; one without
  opens with "Start from" set to it.
- **Round trip:** make → save as a file → add on another Calvin → change there → save as a file. Every step uses the
  same package and the same checks, so what one Calvin accepts another accepts. A test pins it: export, install,
  compare.
- **Installed themes are never edited in place** (an update would overwrite the change): "Make a copy to change".
- **Plugins › Themes (C1)** lists themes made here with Change, Save as a file and Delete, next to installed ones.
- **Cost:** A plus about 2 days (export, upload route with clash handling, Plugins rows, round-trip test).

## 4. Risks, for every direction

| Risk | How the design handles it |
| --- | --- |
| The 800×480 wall and touch | Full dialog; every control a 44 px target; swatches and segments, no drag-only colour wheel; the hex field uses the on-screen keyboard. B needs tabs there (B2). |
| A 1 GB Pi | The stage is shared blocks in a variable-scoped container, not a second dashboard or an iframe; the generator and checks are a few hundred lines of arithmetic. Packages are a few KB. |
| Forced colours | Untouched: system colours replace theme colours. Only the editor's swatches opt out, with their value as text. |
| A user makes Calvin unreadable | The text floors cannot be saved; only the stage changes while editing; "Keep this look?" goes back by itself; Look › Reset. |
| A kiosk keeps old colours | Save bumps the version; a kiosk re-reads a selected theme whose version changed on the next config poll. |
| Developer words | The UI says theme, accent, background, text, quiet text, "Easy to read", "Too faint", "Save as a file", "Add a theme from a file". Never token, palette key, package, JSON, contrast ratio or theme_api. |
| A theme in use is deleted | Ask first, name the screens, they go back to Calvin. |
| Contract drift | Packages are written and read by the same `theme_contract.py`; the JS mirror has a parity test. No contract change in A, B or C. |

## 5. Recommendation

**C built on A, in two steps.** First A: the editor, themes stored as packages, the guards and the way back. Then
C's "Save as a file" and "Add a theme from a file". Together about 7–8 days.

Why: A answers "set theme: custom and adjust colours" in a form that works on the wall panel. Storing the result as
a real theme package from day one makes the owner's "export into a real theme plugin" a download rather than a
conversion, gets backup for free, and means a theme made here and a theme installed from the catalogue are the same
thing everywhere. B's full grid could come later as an "All colours" view in the same editor if someone asks for it;
nothing in A blocks it. Fonts and sizes stay screen settings unless the owner wants theme_api 3 (question 2).

**Token plan for the editor UI.** No new tokens. It is drawn with Paper and Backlit: `--bg-1` `#ffffff`/`#151c21`
(dialog), `--bg-0` `#eef1f4`/`#0e1316` (stage), `--ink` `#1b242b`/`#eaf0f3`, `--ink-2` `#5d6b75`/`#9aa7b0` (row
descriptions), `--focus` `#e08a1e`/`#f3b052` (Save, the selected segment), `--err-text` `#76302b`/`#eda7a1` ("Too
faint"). Type roles: `--text-title` (dialog title), `--text-label` (row names), `--text-meta` (notes),
`--text-caption` (verdicts in a cell). Spacing: `--gap-*` roles, `--panel-pad-x`, `--touch-target`. Components:
`Dialog`, `Button`, `SegmentedControl`, `ColourField`, `InlineNote`, `Tabs` (B), `Popover` (the picker).

```
┌ Make a theme ─────────────────────────────── Plum ──── Cancel ┐
│ Start from  [Calvin][Ocean][Forest][Sunset] │ ┌ light ┐ ┌ dark ┐│
│ Accent      (●)(●)(●)(◉)(✱)                 │ │ stage │ │stage ││
│ Background  [Neutral|Warm|Cool|Accent]      │ └───────┘ └──────┘│
│ Text        [Standard|Stronger]             │ ✓ Easy to read    │
├──────────────────────────────────────────────────────────────────┤
│ Font and sizes stay in Look and Display.          [Save theme]   │
└──────────────────────────────────────────────────────────────────┘
```

Principles:

1. **Only the stage changes until Save.** The editor's own chrome keeps the screen's current theme, so a bad choice
   never makes the editor itself hard to use.
2. **Light and dark are one theme.** Both are previewed at once on a panel and a desktop; a choice in one mode shows
   its effect in the other.
3. **Guards speak in words and fix rather than scold.** A, the recommendation, never refuses; it corrects and says
   what it did.
4. **One bold move:** the paired live preview. Everything else is Calvin's existing rows, segments and notes.
5. **The wall is the hard case.** Every control works by touch and remote at 800×480.

## 6. Questions for the owner

1. Which direction: **C on A** (recommended), A alone, B, or B plus C?
2. Fonts: keep the font a screen setting next to the theme (recommended), or extend the theme file to carry one of
   the three font pairings (theme_api 3, a contract change)?
3. Sizes and corners: confirm they stay out of themes (sizes are in Screens › Display; corners are not offered).
4. One "Custom" theme slot, as in "set theme: custom", or any number of named themes (recommended: each is its own
   file to share)?
5. Who can make or change a theme: admin only (recommended, like installing one), or anyone at the screen?
6. "Keep this look?": 15 seconds and only on the screen you are standing at (recommended), or also when a theme is
   chosen for another screen from a phone?
