# Design

The project's design memory: every frontend lane reads it first and updates it in the same PR when it changes a
token, a component or a rule. The owner's long-form decisions are in
[docs/design/frontend-doctrine.md](docs/design/frontend-doctrine.md); this file points to them and records what
lanes change.

## Subject
Calvin is a self-hosted dashboard (calendars, photos, web services) for a Raspberry Pi kiosk screen on a wall and
for phones in the household. The main screen's one job: show what is on today at a glance, from across a room.

## Where it lives
Vue 3 + Vite in `frontend/src`; tokens in [frontend/src/styles/theme.css](frontend/src/styles/theme.css); built-in
themes (ocean, forest, sunset, each light and dark) in `backend/data/themes/builtin.json`; shared primitives in
`frontend/src/components/ui/`. Gallery: `frontend/ui-gallery.html` (dev only, `frontend/src/dev/`), pages listed in
[gallery.pages](gallery.pages).

## Tokens
Surfaces `--bg-0` page, `--bg-1` panel, `--bg-2` field; ink `--ink`, `--ink-2`, `--ink-3`; `--line`; accent
`--focus` (themeable; fills and selection) and `--focus-ring` (darker, clears 3:1 on every surface); tone pairs
`--ok|warn|err|focus` with `-ink` (on a fill) and `-text` (as text). Washes of the accent: `--today-tint` (12%, the
today mark) and `--row-tint` (16%, a list row that is chosen or under the keyboard). Light Calvin has
`--bg-1` = `--bg-2` = #ffffff, so `--bg-2` never marks a state there. Contrast is pinned per theme × mode in
`frontend/tests/unit/styles/`.

## Type
IBM Plex: `--font-display` Sans Condensed, `--font-ui` Sans, `--font-data` Mono. Sizes `--fs-*`, scaled by the
theme's text scale.

## Spacing and layout
4px grid, `--gap-1`…`--gap-8`; `--touch-target` 44px, `--control-height` 48px; radii `--radius-*`. Checked at
390 px (phone), 800x480 (wall kiosk) and 1280 px.

## Components
- SelectPill: `components/ui/SelectPill.vue`; gallery `?section=select-pill&state=same|apart` and
  `?section=osk-select`; states: closed, open, keyboard row, chosen row, both, with the on-screen keyboard up.
  A state is never colour alone: keyboard row = wash + 2px ring, chosen row = wash + 4px leading bar, forced
  colours = Highlight fill (chosen) and 2px outline (keyboard).
- Others: see the sections of the UI gallery (`ui-gallery.html`, `renderer-gallery.html`).

## Principles
See doctrine §1. Added by lanes: a state marked by a fill needs a second mark, because a fill alone rarely reaches
3:1 against a light panel; forced colours gets system colours, never an author colour.

## Quality floor, added
Keyboard-only use (the kiosk takes keys in the browser), forced colours, and all four built-in themes in light and
dark.

## Seeing it run
```
E2E_PORT=<port> npm --prefix frontend run dev -- --host 127.0.0.1 --port <port>
~/.agents/bin/design-shots shoot http://127.0.0.1:<port> --pages gallery.pages --out "$(git rev-parse --git-dir)/design-shots/after"
```
The gallery needs no backend or login. Playwright: `PLAYWRIGHT_BROWSERS_PATH=~/.cache/ms-playwright` (see AGENTS.md).

## Decisions
- 2026-12-09: added the `--row-tint` role token and gave SelectPill's keyboard and chosen rows a ring and a bar plus a
  forced-colours style; `--bg-2` is the panel's own white in light Calvin and was invisible as a row state (calvin-eo7n).
