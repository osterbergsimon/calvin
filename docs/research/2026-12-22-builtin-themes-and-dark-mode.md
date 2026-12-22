# Built-in themes and dark mode (CLV-611, calvin-0ue)

Date: 2026-12-22. Read at `origin/develop` 8c2312496. Status: spec, waiting for the owner's answers below.

Method: code reading plus one arithmetic script over the shipped palettes. No build, test run or browser was used, so
behaviour described here is read from the code, not reproduced. Section 3's replacement colours were worked out by hand; the
contrast spec must confirm them.

## Questions for the owner

1. **Which direction?** A, finish what shipped (recommended); B, A plus a font and corners per theme; C, A plus a new
   Night theme. See section 2.
2. **May the light Calvin and Ocean warning colours get a little darker?** Recommended: yes. They are too faint as small
   marks (section 4). Calvin's light green also moves by one step.
3. **Is it fine that nobody can name a theme with the id `dark`, `light` or `calvin`?** Recommended: yes. The name can still be
   "Dark"; only the hidden id becomes `dark-2`.

## 1. The issue as written is already solved

calvin-0ue dates from 2026-07-04. Both problems were fixed on 2026-10-31 (CLV-78, PR #214, owner decisions D1 to D4 in the
[themes audit](../design/2026-10-31-themes-audit.md)), and all three 0.1.0 release candidates contain the fix.

| Problem in calvin-0ue | Today |
|---|---|
| Ocean, Forest and Sunset only recolour the accent | Each sets all 24 semantic colours and 8 calendar colours in both modes (`backend/data/themes/builtin.json`). The page, cards and controls are tinted. |
| "Dark" theme against dark mode | Light and Dark are no longer themes. The picker lists Calvin, Ocean, Forest, Sunset, then other themes; light or dark is its own row. |
| People who chose "Dark" | `migrateLegacyTheme` in `useTheme.js` moves them to Calvin with the mode set to dark. The old Dark palette had the same surfaces, text and accent as Calvin dark; the warning colour later changed. |
| People who chose "Light" | Moved to Calvin; their mode is kept. |

So a build lane must **not** add surface tokens or design a Dark theme again. What is left is one real bug in the
migration and some contrast gaps.

## 2. Directions

### A. Finish what shipped (recommended)

Four built-in themes, colours only; dark stays a mode. Fix the theme id bug and move the migration to the server
([calvin-r1zq], section 5). Fix the contrast gaps and widen the test ([calvin-ljml], section 4). Tell the browser about dark
mode ([calvin-8p3e], section 4).

- For: small, repairs a bug that can change every screen, and nobody's chosen look changes noticeably.
- Against: the themes still differ in colour only.

### B. A, plus a character for each theme

theme_api 3 lets a theme set a font pairing, a text scale and corners. No built-in uses it. A starting proposal:

| Theme | `font` | `corners` | `text_scale` |
|---|---|---|---|
| Calvin | none (household Font) | none (soft) | none |
| Ocean | none | `round` | none |
| Forest | `station` | `soft` | none |
| Sunset | `marquee` | `round` | none |

- For: the themes become clearly different.
- Against: a theme's font beats the household Font, so a home already on Forest or Sunset would see its font change after an
  update. It needs mocks, a changelog line, and shots at 800x480.

### C. A, plus a Night theme

A very dim, warm palette for bedrooms. The themes audit (D4) put this at 0.2 or later.

- For: a real need that dark mode does not cover.
- Against: as a theme it brings back the confusion we removed: what is Night in light mode? The audit suggests a
  schedule target instead. It should get its own design.

**Recommendation: A now.** B can follow as a separate choice with mocks. C should not be a theme.

## 3. Exact tokens for direction A

Changes are in **bold**; everything else stays as shipped. "derived" means `theme.css` computes it from the accent. No
built-in sets `font`, `text_scale` or `corners`, and `theme_api` stays 2.

**Light** (`variables`; for Calvin, `:root` in theme.css)

| Token | Calvin | Ocean | Forest | Sunset |
|---|---|---|---|---|
| `bg-0` | `#eef1f4` | `#d9ecf3` | `#e0edd9` | `#f6d6c2` |
| `bg-1` | `#ffffff` | `#e8f4f8` | `#eef6ea` | `#fff1e7` |
| `bg-2` | `#ffffff` | `#f5fbfd` | `#f7fbf5` | `#fff8f2` |
| `line` | `#dde3e8` | `#b8d9e5` | `#c7dbc0` | `#edc7b0` |
| `line-soft` | `#e8edf1` | `#cfe6ef` | `#dcebd6` | `#f6d9c7` |
| `ink` | `#1b242b` | `#12313f` | `#1f3322` | `#3d2418` |
| `ink-2` | `#5d6b75` | **`#3c6878`** (was `#3f6c7c`) | `#526b50` | `#7b5744` |
| `ink-3` | `#636e77` | `#4b6e7c` | `#5a6e5a` | `#77594a` |
| `focus` | `#e08a1e` | `#027cbe` | `#50832c` | `#ef6c00` |
| `focus-ink` | `#1b242b` | `#ffffff` | `#ffffff` | `#3d2418` |
| `focus-text` | `#875c24` | `#095a85` | `#3a5f28` | `#97490c` |
| `ok` | **`#2e9d6a`** (was `#2e9e6b`) | `#2e8b57` | `#1f8a6e` | `#4e8247` |
| `ok-ink` | `#1b242b` | `#0a0a0a` | `#0a0a0a` | `#ffffff` |
| `ok-text` | `#25674e` | `#277451` | `#1f755c` | `#465832` |
| `warn` | **`#a88700`** (was `#b38f00`) | **`#b27810`** (was `#c88719`) | `#9e6d10` | `#9a7400` |
| `warn-ink` | `#1b242b` | **`#0a0a0a`** (was `#12313f`) | `#ffffff` | `#0a0a0a` |
| `warn-text` | `#7f6a0f` | `#76602a` | `#655318` | `#7b5a08` |
| `err` | `#c0392b` | `#c62828` | `#b72c24` | `#b0203f` |
| `err-ink` | `#ffffff` | `#ffffff` | `#ffffff` | `#fff1e7` |
| `err-text` | `#76302b` | `#752c32` | `#732f23` | `#b0203f` |
| `today-edge` | derived | `#027cbe` | `#50832c` | `#ef6c00` |
| `today-tint` | derived | `#cce6f1` | `#dbe8d3` | `#fde1cb` |
| `shadow` | `rgba(0, 0, 0, 0.1)` | `rgba(18, 49, 63, 0.12)` | `rgba(31, 51, 34, 0.12)` | `rgba(61, 36, 24, 0.12)` |
| `shadow-hover` | `rgba(0, 0, 0, 0.15)` | `rgba(18, 49, 63, 0.18)` | `rgba(31, 51, 34, 0.18)` | `rgba(61, 36, 24, 0.18)` |
| `event-1` | `#863427` | `#86272d` | `#864a27` | `#863d27` |
| `event-2` | `#865a27` | `#864727` | `#867027` | `#866327` |
| `event-3` | `#7b7824` | `#867027` | `#697b24` | `#737923` |
| `event-4` | `#26844e` | `#27863c` | `#268262` | `#268457` |
| `event-5` | `#26827b` | `#268268` | `#277886` | `#268182` |
| `event-6` | `#275f86` | `#277286` | `#274886` | `#275586` |
| `event-7` | `#2f2786` | `#273286` | `#452786` | `#382786` |
| `event-8` | `#862786` | `#732786` | `#862770` | `#86277d` |

**Dark** (`dark_mode`; for Calvin, `.dark` in theme.css)

| Token | Calvin | Ocean | Forest | Sunset |
|---|---|---|---|---|
| `bg-0` | `#0e1316` | `#07171f` | `#0b150d` | `#180d09` |
| `bg-1` | `#151c21` | `#0b1f29` | `#111d13` | `#25150f` |
| `bg-2` | `#1d262d` | `#102b38` | `#19281a` | `#331d14` |
| `line` | `#27313a` | `#235064` | `#334d31` | `#603926` |
| `line-soft` | `#1e272e` | `#193b4a` | `#263b26` | `#482b1d` |
| `ink` | `#eaf0f3` | `#e3f6fb` | `#eef8eb` | `#fff1e7` |
| `ink-2` | `#9aa7b0` | `#9bc8d7` | `#b1c9ac` | `#e2b89e` |
| `ink-3` | `#818d96` | `#6795a5` | `#799374` | `#ae8066` |
| `focus` | `#f3b052` | `#4fc3f7` | `#9ccc65` | `#ffb35c` |
| `focus-ink` | `#151c21` | `#0b1f29` | `#111d13` | `#25150f` |
| `focus-text` | `#efcd9a` | `#92daf9` | `#c1e0a1` | `#ffcf9b` |
| `ok` | `#5bd0a0` | `#66d19e` | `#5fd3b0` | `#a5d66d` |
| `ok-ink` | `#151c21` | `#0b1f29` | `#111d13` | `#25150f` |
| `ok-text` | `#9bdec5` | `#66d19e` | `#5fd3b0` | `#cee2a4` |
| `warn` | `#ffd84d` | `#ffd166` | `#ffd166` | `#ffd84d` |
| `warn-ink` | `#151c21` | `#0b1f29` | `#111d13` | `#25150f` |
| `warn-text` | `#ffd84d` | `#f2e2a9` | `#f7e3a2` | `#ffdb4d` |
| `err` | `#ef6b5e` | `#ff7b72` | `#ff8a80` | `#ff6b81` |
| `err-ink` | `#151c21` | `#0b1f29` | `#111d13` | `#25150f` |
| `err-text` | `#eda7a1` | `#f2b2b0` | `#f7bcb0` | `#ff6b81` |
| `today-edge` | derived | `#4fc3f7` | `#9ccc65` | `#ffb35c` |
| `today-tint` | derived | `#133342` | `#22321d` | `#3f2818` |
| `shadow` | `rgba(0, 0, 0, 0.3)` | `rgba(0, 0, 0, 0.3)` | `rgba(0, 0, 0, 0.3)` | `rgba(0, 0, 0, 0.3)` |
| `shadow-hover` | `rgba(0, 0, 0, 0.4)` | `rgba(0, 0, 0, 0.4)` | `rgba(0, 0, 0, 0.4)` | `rgba(0, 0, 0, 0.4)` |
| `event-1` | `#933c2f` | `#932f35` | `#93532f` | `#93462f` |
| `event-2` | `#93642f` | `#93502f` | `#88722b` | `#936e2f` |
| `event-3` | `#7a7727` | `#88722b` | `#6b7c27` | `#737826` |
| `event-4` | `#2a844f` | `#2a843d` | `#298263` | `#2a8458` |
| `event-5` | `#288079` | `#298269` | `#2d7f8d` | `#298082` |
| `event-6` | `#2f6993` | `#2f7d93` | `#2f5293` | `#2f5f93` |
| `event-7` | `#372f93` | `#2f3a93` | `#4e2f93` | `#412f93` |
| `event-8` | `#932f93` | `#7f2f93` | `#932f7c` | `#932f89` |

Not set by a theme, derived in `theme.css`: `--focus-ring`, `--focus-glow`, `--focus-edge`, `--row-tint`,
`--switch-*`, `--holiday-ink`, and the tag tints. Keep it that way.

When Calvin's values change, change `frontend/src/utils/calvinPalette.js` too; a unit test compares it to `theme.css`.
Bump Ocean's `version` so screens already showing it re-read its colours.

## 4. Contrast: targets and what was measured

| Pair | Target | Measured, worst of 8 palettes | Tested today |
|---|---|---|---|
| `ink`, `ink-2`, `ink-3` on `bg-0/1/2` | 4.5:1 | 4.51 (Ocean, `ink-3`) | yes |
| `*-text` on `bg-0/1/2` | 4.5:1 | 4.60 (Forest light, `ok-text`) | yes |
| `*-ink` on its own tone | 4.5:1 | 4.51 (Ocean light, `warn`) | yes |
| Focus ring on `bg-0/1/2` | 3:1 | 3.22 (Sunset light) | yes |
| White on `event-1` to `event-8` | 4.5:1 | 4.60 | yes |
| `ink-2` on `today-tint` | 4.5:1 | **4.43 (Ocean light)** | **no** |
| `ink-3` on `today-tint` | not used there after the fix | **3.98 (Sunset dark)** | **no** |
| `ok`, `warn`, `err` as marks on `bg-0/1/2` | 3:1 | **2.49 (Ocean light, `warn`)** | **no** |
| `line`, `line-soft` | none, decorative | 1.01 | no |
| Field borders and the off switch track | 3:1, owner decision in calvin-ut6x | 1.14 and 1.40 | no |

Hue distances stay as in the audit: accent to ok and err 25°, warn to err 25°, accent to warn 12°. The tokens above keep
them.

**Text on today.** "Nothing planned" in today's card (`CardGrid.vue`, `.card-grid__none`) uses `ink-3` on the today tint. It
fails in 6 of 8 palettes:

| | Calvin | Ocean | Forest | Sunset |
|---|---|---|---|---|
| Light | 4.67 | 4.23 | 4.33 | 5.07 |
| Dark | 4.00 | 4.06 | 4.05 | 3.98 |

Fix: `ink-2` there, as today's date already does. The calendar's day number and "+N more" already use `ink-2`; only Ocean
light is short, hence its darker `ink-2`.

**Status marks.** Below 3:1: Ocean light `warn` (2.49 page, 2.70 cards, 2.90 controls), Calvin light `warn` (2.71 page) and
`ok` (2.98 page). They colour the connection glyph and the dots in the Settings top bar.

**Accent.** The raw accent is below 3:1 in Calvin light (2.37 to 2.68) and Sunset light (2.25 to 2.93). This is the brand
colour and is known; the focus ring is darker for this reason. Leave it.

**Field borders (calvin-ut6x).** That issue proposes 55% ink. It reaches only 2.96 on the Forest light page and 2.73 on the
Sunset light page. 60% gives about 3.1 on Sunset, the harder case. Noted on the issue.

**Native controls ([calvin-8p3e]).** Nothing sets the CSS `color-scheme` property, so the browser draws time pickers, select
lists and checkboxes for light mode on a dark screen. Set `light` on `:root` and `dark` on `.dark`, after checking embedded
pages.

## 5. The theme id bug and the migration ([calvin-r1zq])

A theme made in Calvin gets its id from its name. `dark`, `light` and `calvin` are not reserved
(`backend/app/api/routes/themes.py:53`).

- **"Dark" or "Light"**: on the next load, `useTheme.js` takes the id for the retired theme and drops the choice.
- **When one screen uses it**: the migration saves to the household config, not to that screen. Every screen that follows
  Default loses its theme and, for "Dark", turns dark. The screen's own value stays, so this repeats at every load.
- **"Calvin"**: the picker reads the id as "no theme", so the new theme can never be chosen.

Build it like this:

1. One shared list of reserved ids: `calvin`, `light`, `dark`, plus the existing `none`, `null`, `undefined`. Use it for themes made
   here (next free id), uploads (the existing "already here" answer) and repository installs (a clear refusal).
   Updating a theme that already has such an id must still work.
2. A server function, `migrate_legacy_mode_themes()`, next to `migrate_drop_invalid_modes()` in `kiosk_registry.py`. Run it at
   startup (`main.py`) and after a restore (`backup/restorer.py`).

   | Stored value | Household config | A screen's own values |
   |---|---|---|
   | `light` | theme: none; mode unchanged | theme: explicit null; mode unchanged |
   | `dark` | theme: none; mode: dark | theme: explicit null; mode: dark, on that screen only |
   | either, and a theme with that id is installed | untouched | untouched |

   Handle both spellings (`selectedTheme`, `selected_theme`). A screen needs an explicit null, because removing the value would
   show the household's theme instead of Calvin. Running it twice changes nothing.
3. Delete `LEGACY_MODE_THEMES` and `migrateLegacyTheme` from `useTheme.js`. Loading a page then never writes config.

A theme already named "Dark" starts working after this change. One with the id `calvin` stays unusable: delete it, or save it
as a file and add it again under a new name.

## 6. Acceptance checks

Themes and picker:

- [ ] The picker has exactly four built-ins: Calvin, Ocean, Forest, Sunset.
- [ ] `builtin.json` matches section 3, and every built-in passes `check_theme` with no errors or warnings.

Ids and migration:

- [ ] Making a theme named "Dark", "Light" or "Calvin" gives `dark-2`, `light-2`, `calvin-2`, and it can be chosen and survives a reload.
- [ ] Uploading or installing a package with a reserved id never stores it under that id.
- [ ] An existing installed theme with the id `dark` is left alone by the migration.
- [ ] Each row of the table in section 5 has a backend test, for both spellings, at startup and after a restore, run twice.
- [ ] A screen with its own `dark` value never changes the household config.
- [ ] `useTheme` sends no config write on load, whatever is stored.

Contrast:

- [ ] `themeContrast.spec.js` checks `ink` and `ink-2` on `today-tint` at 4.5:1, and `ok`, `warn`, `err` on `bg-0/1/2` at 3:1, for all 8 palettes. It fails before the colour change and passes after.
- [ ] "Nothing planned" in today's card uses `ink-2`.
- [ ] `themeHue.spec.js`, `todayTokens.spec.js` and the tag contrast spec still pass.
- [ ] Before and after shots of Calvin light and Ocean light: dashboard, Settings top bar, today's card, at 390, 800x480 and 1280.

Dark mode and the browser:

- [ ] In dark mode a time field, its popup and a select list are drawn dark, and an embedded page keeps its own background.

## 7. Issues

| Issue | What | Priority |
|---|---|---|
| [calvin-r1zq] | Reserved theme ids; migration on the server | P2, do first |
| [calvin-ljml] | Contrast on today's tint and status marks; wider test | P3 |
| [calvin-8p3e] | `color-scheme` for native controls | P3 |
| calvin-ut6x (updated) | 55% is not enough for field borders in Forest and Sunset | P3 |
| calvin-0ue (updated) | Premise is solved; points here | can be closed once the owner has chosen |

Related, unchanged: calvin-xtx9 (Midnight's accent text on controls), calvin-dugi.3 (theme editor follow-ups).

## 8. Nits

- `useTheme.js` says Light and Dark "were themes in 0.1.0". No 0.1.0 release candidate had them.
- `ThemeSelector.vue` lists "Light and dark" under every theme, so it tells the reader nothing.
- Two calendar colours are close in every palette (closest: Forest 2 and 3). The palette is curated; leave it.
- `docs/design/2026-11-21-kiosk-pairing.md` still says 5 themes.

[calvin-r1zq]: #7-issues
[calvin-ljml]: #7-issues
[calvin-8p3e]: #7-issues
