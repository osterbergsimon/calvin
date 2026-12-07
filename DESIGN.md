# Design

The project's design memory: every frontend lane reads it first and updates it in the same PR when it changes a
token, a component or a rule. The rules in full are in `docs/design/frontend-doctrine.md`; this file points there.

## Subject
A self-hosted wall dashboard (calendar, photos, services) for a household, read from across a room on a Raspberry
Pi kiosk, and set up from a phone or desktop. The main screen's job: show the day at a glance.

## Where it lives
Vue 3, Vite and Pinia in `frontend/src`. Dev-only galleries: `ui-gallery.html` and `renderer-gallery.html`, listed
in `gallery.pages`.

## Tokens
`frontend/src/styles/theme.css` (Calvin, light and dark) and `backend/data/themes/builtin.json` (Ocean, Forest,
Sunset). Core: `--bg-1` #ffffff / #151c21, `--ink` #1b242b / #eaf0f3, `--ink-2` #5d6b75 / #9aa7b0,
`--focus` #e08a1e / #f3b052, `--err` #c0392b / #ef6b5e. Today mark: `--today-edge` (the accent) and
`--today-tint` (12% accent over `--bg-1`).

## Type
IBM Plex Sans (`--font-ui`), IBM Plex Sans Condensed (`--font-display`, titles), IBM Plex Mono (`--font-data`,
data). Type roles `--text-dense` to `--text-display` in `theme.css`. The type theme setting may swap the families.

## Spacing and layout
`--gap-1` to `--gap-8` (4px grid), radius roles `--radius-control|card|panel|round`, shadows only `--elev-1|2`.
Breakpoints `--bp-phone` and `--bp-wide` (`src/styles/breakpoints.js`). Touch target `--touch-target` (44px).

## Components
- Shared blocks: `frontend/src/components/ui/`, gallery `ui-gallery.html`.
- Plugin renderers: `frontend/src/components/plugins/renderers/`, gallery `renderer-gallery.html`.
- card-grid: `renderers/CardGrid.vue`; states: week (today, empty card), narrow, focus, stale, failure, empty,
  older schema.

## Principles
- A failure is one plain sentence in the error tone, never stand-in content; the reason is in Settings.
- Today wears the same mark everywhere, and nothing else is marked.
- Everything with a date range keeps a place for each day.
- A row that opens something is one 44px target, end to end.

## Quality floor, added
800x480 wall panel and WPE WebKit (2.38 or later: no range syntax in container queries); forced colours.

## Seeing it run
`cd frontend && npx vite --host 127.0.0.1 --port <port> --strictPort`, then
`~/.agents/bin/design-shots shoot http://127.0.0.1:<port> --pages ../gallery.pages --out "$(git rev-parse --git-dir)/design-shots/after"`.
The galleries need no backend.

## Decisions
- 2026-12-07: card-grid gained failure, stale and empty states, 44px aligned rows, and a day title with a date.
- 2026-12-07: card-grid labels are sentence case; other renderers keep tracked capitals.
- 2026-12-07: "today" is a token pair (`--today-edge`, `--today-tint`) shared by the calendar and card-grid.
