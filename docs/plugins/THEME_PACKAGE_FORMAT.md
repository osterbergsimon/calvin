# Theme package format (theme_api 3)

A Calvin theme is a **palette family**, not a skin. It ships one light palette
and one dark palette, and light/dark remains the **mode** setting, so a theme
never fights "Follow device" or "On a schedule". Under theme_api 3 it may also
pick three things from fixed lists (see [Shape](#shape-theme_api-3)): one of the
app's font pairings, a relative text scale and a corner preset. Layout, spacing,
z-index and any free size stay the host's.

The installer validates a package at install; the host validates every bundled
and installed theme again on every startup. Both use the same rules in
[`app/services/theme_contract.py`](https://github.com/osterbergsimon/calvin/blob/develop/backend/app/services/theme_contract.py).

## Layout

```
{theme_id}/
  theme.json       # required: manifest + both palettes
  preview.(png|jpg|webp)   # optional: picker image
```

`theme.json`:

```json
{
  "id": "midnight",
  "name": "Midnight",
  "version": "2.0.0",
  "theme_api": 3,
  "description": "Violet on night blue.",
  "variables": { "...light palette..." },
  "dark_mode": { "...dark palette..." },
  "font": "marquee",
  "text_scale": 1.05,
  "corners": "soft"
}
```

`id` must be a lowercase slug (it names the directory under `themes/`).
`calvin`, `light`, `dark`, `none`, `null` and `undefined` are reserved: Calvin
refuses to add a repository theme with one of them, and gives a theme made here
or uploaded the next free id (`dark-2`). The name may still be "Dark". A theme
installed under one of these ids by an older Calvin keeps it and still updates;
one with the id `calvin` can't be chosen, so save it as a file and add it again.
`theme_api` is optional but recommended: a package without it is read as
theme_api 2. A package declaring a newer `theme_api` than this Calvin supports
is rejected.

## Colours

A palette may set **only** these keys. Any other key (`gap-4`, `radius-lg`,
`z-modal`, `font-ui`, or the retired `bg-primary` / `accent-primary` /
`calendar-*` / `text-*` names) is **ignored and logged**; it is never written to
the page.

| Group | Keys |
|---|---|
| Surfaces / ink | `bg-0`, `bg-1`, `bg-2`, `ink`, `ink-2`, `ink-3`, `line`, `line-soft` |
| Accent | `focus` |
| Status | `ok`, `warn`, `err` |
| Text on a tone | `focus-ink`, `focus-text`, `ok-ink`, `ok-text`, `warn-ink`, `warn-text`, `err-ink`, `err-text` |
| Today mark (optional) | `today-edge`, `today-tint` |
| Elevation | `shadow`, `shadow-hover` |
| Calendar (optional) | `event-1` … `event-8` |

**Required in both modes (14 base colours):** `bg-0`, `bg-1`, `bg-2`, `ink`,
`ink-2`, `ink-3`, `line`, `line-soft`, `focus`, `ok`, `warn`, `err`, `shadow`,
`shadow-hover`.

**Derived if missing (8 pairs):** `focus/ok/warn/err` × `-ink` / `-text`. The
host derives them at install and stores them:

- `-ink` is `--ink` or `--bg-1`, whichever clears WCAG AA on the tone;
- `-text` is the tone mixed toward `--ink` until it clears AA on `--bg-1`.

Ship the pairs yourself if you prefer; they are checked the same way.

`event-1…8` fall back to Calvin's palette when omitted.
`today-edge` and `today-tint` (the border and background of today's calendar day and
highlighted card) default to `focus` and a 12% tint of it over `bg-1`.

## Value syntax

`#rgb`, `#rrggbb`, `#rrggbbaa`, `rgb()`, `rgba()`, `hsl()` and `hsla()` only.
`var()`, `url()`, `calc()`, `expression()`, named keywords and any other value
shape are rejected — a theme cannot reach layout tokens or inject a resource.

## Checks

At **install** a package is rejected when:

- a base colour is missing (the error names the key and mode);
- a value does not parse as one of the allowed shapes;
- `ink` / `ink-2` / `ink-3` is below AA on `bg-1` or on `bg-2` (controls);
- a `-text` pair is below AA on `bg-1`, or a `-ink` pair is below AA on its tone.

The message is user-facing, for example:
`Midnight can't be installed: it's missing bg-2 in dark mode.`

At **load** (every startup, bundled and installed themes) the same checks run.
A theme that now fails is **kept** but marked unselectable; if it was selected,
Calvin falls back to its own palette in the current mode and the picker shows the
theme disabled with "Needs an update to work with this Calvin."

The **status hue rule** is a warning for third-party themes, not a rejection:
`focus` ↔ `ok` / `err` ≥ 25°, `warn` ↔ `err` ≥ 25°, `focus` ↔ `warn` ≥ 12°
(the accent must never look like a warning). When a theme fails it still
installs and the picker adds "Status colours may be hard to tell apart in this
theme." Themes in the official catalog must pass every rule in that repository's
CI.

## Shape (theme_api 3)

Three optional top-level fields. Each is read **only** when the package declares
`"theme_api": 3` (or later); in a theme_api 2 package they are ignored and logged
like any other unknown key, so a v2 theme keeps today's font, scale 1 and
today's corners even if it happens to carry them.

| Field | Values | What it does |
|---|---|---|
| `font` | `instrument`, `marquee`, `station` | One of the app's font pairings (`frontend/src/styles/typeThemes.js`): display, UI and data faces together. |
| `text_scale` | a number from `0.9` to `1.15` | Multiplies every screen's own text size; it never replaces it. A screen whose size setting is Large shows a 1.1 theme at Large × 1.1. The clock bar's own sizes (time, date, room, logo, tiles) are multiplied too. |
| `corners` | `sharp`, `soft`, `round` | A set of the radius roles `--radius-control`, `--radius-card` and `--radius-panel` (`frontend/src/styles/cornerPresets.js`). `soft` is today's 8/12/16 px. Every other radius in the app derives from these roles, so a preset reaches all of it. |

A value outside these lists rejects the package at install (`corners must be one
of sharp, soft, round`) and makes an installed one unselectable at load. Each
corner preset stays within the limits the 800×480 layout and the clock bar fit
rule assume (a control's radius at most half the smallest region header control,
a card's at most a list row's inline padding, a panel's at most a dialog's
padding); `cornerPresets.spec.js` pins them.

**Font precedence on a screen:** the screen's own Font (a screen override) wins;
then the theme's `font`; then the household Font (the Default screen's). So a
theme with a font changes the font on every screen that has not chosen its own.
A screen's config (`GET /api/kiosks/{id}/config`) names the keys the screen sets
itself in `overrideKeys`, so a screen Font equal to the household Font still
counts as the screen's own. Leaving a theme with a font brings back the
household Font, or the default when none is set. In Settings, the Font row says
when the screen's theme sets the font: on the Default screen, that its Font is
for themes without one.

### Migrating from theme_api 2

Nothing to do: a theme_api 2 package installs and loads exactly as before. To use
a shape field, set `"theme_api": 3` and add the field. A theme_api 3 package is
rejected by a Calvin that reads only theme_api 2, so leave `theme_api` at 2 when
a theme sets no shape field; themes made in Calvin do exactly that.

## Themes made in Calvin

A theme made in Calvin's editor **is** a theme package, stored like an installed
one under `{themes_dir}/{id}/theme.json`, with both palettes written out in full
(every derived pair) and one extra key, `made_here`, holding the editor's recipe
(`{"from": "calvin", ...}`, at most 4 KB). Only a theme with `made_here` can be
changed in place; an installed theme never is. Older Calvins ignore the key.

| Route (admin unless noted) | What it does |
|---|---|
| `POST /api/themes/custom` | Make a theme: `name`, `variables`, `dark_mode`, optional `description`, `font`, `text_scale`, `corners`, `made_here`. The id comes from the name (`plum`, then `plum-2` on a clash; reserved, built-in, installed and plugin ids are taken). Version 1.0.0. |
| `PUT /api/themes/custom/{id}` | Change a theme made here (same body). The id stays; the patch version goes up. 409 `theme_not_made_here` for an installed theme. |
| `DELETE /api/plugins/installed/{id}` | Delete, through the existing uninstall. |
| `GET /api/themes/{id}/export` (public, like `GET /api/plugins/{id}`) | `{id}.zip` holding `{id}/theme.json` byte for byte, and a `preview.*` image if there is one. Nothing else in the directory. |
| `POST /api/themes/install` | Add a theme from a zip (multipart `file`, optional `on_clash`). |

Adding from a file accepts a zip of at most 2 MB holding only `theme.json` and a
`preview.png|jpg|webp`, at the root or in one folder. The request needs a
`Content-Length` and the session is checked before the body is read; the body
is parsed only then, with at most one file. Its answers:

- `201` with the installed theme;
- `401` without an admin session, `411` without a length, `413` over the size
  limit: all before anything is read;
- `400 theme_unreadable`: not a zip, a member other than those two, a path
  outside the folder, or a `theme.json` without `id`, `name`, `version` and
  `variables`;
- `422 theme_refused`: the contract refused it; `errors` lists why and `theme`
  carries its name and palettes, so the editor can open it to be fixed;
- `409 theme_exists`: the id is taken or reserved. The answer names `suggested_id` and
  `suggested_name` ("Plum 2"), `can_replace` (only over an installed theme,
  never a built-in one or a plugin) and `reserved` (Calvin keeps the id and no
  theme is installed under it). Send the file again with `on_clash=add`
  ("Add Plum 2") or `on_clash=replace` ("Replace my Plum"). A replacement
  is unpacked and checked beside the installed theme and swapped in only when
  complete, so a file that fails to unpack (a corrupt preview, say) leaves the
  installed theme as it was.

Every save writes a new `version`. The config (`GET /api/config` and a screen's
config) carries `themeVersions`, `{id: version}` for the installed themes, so a
screen showing a theme re-reads it when its version changes.

## The retired Light and Dark themes

Light and dark are modes, not themes. A stored choice of the theme `light` or
`dark` becomes Calvin (`dark` also sets the mode to dark) at startup and after a
restore, in the layer it stands in: the household's config or one screen's own.
A screen with its own theme that followed the household's mode keeps that mode
when the household turns dark. Nothing is changed for an installed theme that has
the id, while the database or the backup being restored lists one whose files are
missing, or when the themes folder can't be read. Loading a page never writes the
config.

Deleting a theme clears every choice of it, the household's and each screen's, and
leaves the mode alone.

## Applying

`useTheme` writes the allowlisted keys of the palette for the current mode onto
`:root`, and removes them when Calvin is selected. It also re-checks the value
syntax as a last line of defence, so a hand-edited `theme.json` cannot inject a
`var()` or `url()`.

For a theme_api 3 theme it also sets `--theme-text-scale` (from `text_scale`)
and the three radius roles (from `corners`) on `:root`, and hands `font` to the
font precedence above. It reads them from the load-time verdict, which only
carries values that passed, and checks them against the same lists again.
