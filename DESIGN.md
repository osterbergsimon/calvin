# Design

The project's design memory. Read it before a frontend change; update the relevant section and add a dated
line under Decisions in the same PR. Tokens live in `frontend/src/styles/theme.css`; the doctrine is
`docs/design/frontend-doctrine.md`.

## Subject

Calvin is a self-hosted Raspberry Pi dashboard for a household: calendars, photos and web services on a
wall panel, a phone or a desktop browser. Its primary job is to be read at a glance from across the room,
then operated by touch or a remote without a pointer.

## Where it lives

Vue 3 + Vite under `frontend/src/`; FastAPI serves the built app. The dev-only component gallery is
`/ui-gallery.html` (`frontend/src/dev/UiGallery.vue`, entry `ui-gallery-main.js`), and the plugin renderer
gallery is `/renderer-gallery.html`. `gallery.pages` at the repo root lists the gallery for design-shots.

## Tokens

Light ("Paper"): `--bg-0` `#eef1f4`, `--bg-1` `#ffffff`, `--ink` `#1b242b`, `--ink-2` `#5d6b75`,
`--line` `#dde3e8`, `--focus` `#e08a1e`.
Dark ("Backlit"): `--bg-0` `#0e1316`, `--bg-1` `#151c21`, `--ink` `#eaf0f3`, `--ink-2` `#9aa7b0`,
`--line` `#27313a`, `--focus` `#f3b052`.

`--focus-ring: color-mix(in srgb, var(--focus) 75%, var(--ink))` in the light theme and `var(--focus)` in
the dark one. Orange means action, selection or focus only. Calendar chips use the `--event-1` … `--event-8`
palette and pick `--on-event-ink` or `--on-event-ink-dark` by the fill's luminance.

## Type

IBM Plex Sans Condensed for display roles, IBM Plex Sans for UI and body, IBM Plex Mono for data. The
semantic scale: `--text-dense` 0.6rem (calendar chrome), `--text-caption` 0.75, `--text-meta` 0.8,
`--text-body` 0.9, `--text-label` 1, `--text-title` 1.15, `--text-display` 1.7rem. Weights are 400/500/600
only.

## Spacing and layout

A 4px grid in role tokens (`--gap-1` … `--gap-8`, `--gap-inline`, `--gap-stack`, `--gap-group`,
`--gap-section`), panel insets `--panel-pad-x/y`. Radii: `--radius-control` 8px, `--radius-card` 12px,
`--radius-panel` 16px, `--radius-round` 999px. Elevation only `--elev-1` and `--elev-2`. Breakpoints:
phone is width ≤ 600px or a landscape screen ≤ 500px tall (never the 800×480 kiosk), wide is ≥ 1024px.

```
┌ clock bar ──────────────────────────────────────────────┐
│ CAL·VIN              clock                    status   │
├ region (calendar) ─────────────┬ region (photos) ───────┤
│ month / week grid, day cells    │ slideshow             │
│ event chips inside day cells    │                      │
├ region (services) ─────────────┴───────────────────────┤
│ plugin cards / list rows                               │
└────────────────────────────────────────────────────────┘
```

## Components

- `CalendarEventItem` (`frontend/src/components/CalendarEventItem.vue`) — event chip in the week/agenda
  and day views' day cells (month view uses the ribbon and timed-event components instead); gallery entry
  `gallery-calendar-chip`; default, focused, selected, focused+selected, focused with a forced hover,
  long title, multi-day start/middle/end, a focused multi-day state, and focused at the cell's
  top-right edge.
- `CalendarRibbon` / `CalendarTimedEvent` — month-view all-day ribbons and timed rows. Not in the gallery.
- `frontend/src/components/ui/` — the shared blocks, many with a gallery section: Button, TextField,
  InlineNote, Card, ProgressBar, ListRow, Popover and Menu, ColourField, FieldTable, SettingGroup,
  ScopeLine, Tabs, Dialog. Others (ChipMultiSelect, ConfirmModal, EmptyState, …) have only their own
  tests. Use these before a one-off.
- `SettingRow`, `SettingRowStack` (`frontend/src/components/settings/shell/`) — settings rows and their
  stack; the stack has a gallery section.
- `CalendarView` — month/week/day/agenda layout; it owns the day-cell clipping boundary.

## Principles

1. Roles, not sizes: components use semantic tokens; raw scales live in `theme.css`.
2. One component per job; extend `components/ui/` rather than restyling a control in feature code.
3. Orange means "act here", "selected" or "focused"; never decoration.
4. The wall is read from across the room: dense calendar chrome, but every focus state must remain visible.
5. The goal is every rule checked by a test, not by memory.

## Quality floor, added

Works at 390px with no horizontal scroll, at 1280px, and on the 800×480 kiosk. Visible keyboard focus on
every control; focus rings stay inside clipping boundaries. Reduced motion honoured; forced-colors mode
keeps a visible outline. Contrast ≥ 4.5:1 for text and ≥ 3:1 for UI parts, in light and dark.

## Seeing it run

Open the gallery directly with the dev server:

```
cd frontend && npm run dev -- --host 127.0.0.1 --port 5179
# then open http://127.0.0.1:5179/ui-gallery.html
```

For scripted before/after shots, `design-shots` is optional external tooling (not in this repo); it
starts the server itself:

```
design-shots shoot http://127.0.0.1:5179 --pages gallery.pages \
  --out "$(git rev-parse --git-dir)/design-shots/after" \
  --serve "npm --prefix frontend run dev -- --host 127.0.0.1 --port 5179 --strictPort"
```

The gallery needs no API mock; the dashboard does (see `frontend/tests/e2e/phone/fixtures/api-mock.js`).

## Decisions

- 2026-11-30 — CLV-512: the calendar event chip's focus ring is an inset `--focus-ring` outline at
  `outline-offset: -2px` over a 2px inset `--on-event` separator, so the ring never sits directly on the
  event fill (where several colours are below 3:1) and the day cell's clipping boundary cannot cut it.
- 2026-11-30 — The UI gallery follows `prefers-color-scheme` when no `?theme`/`?mode` query is given, so
  design-shots' light and dark passes show both modes.
- 2026-12-01 — CLV-512 review: a focused chip clears its endcap margins and hover transform so the ring
  stays inside the cell at every width; forced colours thicken the outline (4px) instead of recolouring
  only; gallery fixtures include the real single-day start+end flags and a focused multi-day state.
- 2026-12-01 — CLV-512 review 2: endcaps stay 1px dashed at rest; focus or selection makes every side
  2px solid and takes 1px back from the inline padding on the sides that grew, so rest, selected and
  focused + selected keep the same text box and none rewrap. Phone chips keep develop's inline padding
  and get a 2px block-padding floor to clear the 4px forced-colours band at 390 and 800×480. That floor
  is an intentional exception at rare portrait sizes (320×568, 360×590: about +2.4px height per chip);
  at 390×844 it is within 0.12px of develop with no wrap change.
