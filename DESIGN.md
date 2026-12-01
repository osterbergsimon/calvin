# Design

The project's design memory. Frontend lanes read this first and update it in the same PR when a token, a
component or a rule changes. Tokens live in [theme.css](frontend/src/styles/theme.css); this file names the
ones that carry the product, not every variable.

## Subject

Calvin is a self-hosted household dashboard on a wall display (Raspberry Pi, kiosk browser) and on phones.
Its main job is to be read from across a room: time, date, room, and the few plugin values the household
looks at without walking over. A crowded clock bar must not become decorative noise.

## Where it lives

Vue 3 + Vite in `frontend/src`. The clock bar is
[ClockBarHorizontal](frontend/src/components/ClockBarHorizontal.vue) /
[ClockBarVertical](frontend/src/components/ClockBarVertical.vue) composed from
[ClockBarPart](frontend/src/components/ClockBarPart.vue) and
[ClockBarChip](frontend/src/components/ClockBarChip.vue); plugin values render through
[PluginStatusbarItems](frontend/src/components/PluginStatusbarItems.vue) and
[StatusRenderer](frontend/src/components/plugins/renderers/StatusRenderer.vue). The editor is
[ClockBarEditor](frontend/src/components/settings/shared/ClockBarEditor.vue), opened from Dashboard › Clock bar.

Gallery: the dev-only renderer gallery at `frontend/renderer-gallery.html` (statusbar strip, both themes) and
the shared block gallery at `frontend/ui-gallery.html`. Pages for shots: `gallery.pages`.

## Tokens

| Role | Light | Dark |
| --- | --- | --- |
| Surface `--bg-1` | `#ffffff` | `#151c21` |
| Recessed surface `--bg-2` | `#ffffff` | `#1d262d` |
| Ink `--ink` | `#1b242b` | `#eaf0f3` |
| Quiet ink `--ink-3` | `#636e77` | `#818d96` |
| Hairline `--line` / `--line-soft` | `#dde3e8` / `#e8edf1` | `#27313a` / `#1e272e` |
| Focus `--focus` | `#e08a1e` | `#f3b052` |

Tones: `--ok`, `--warn` and `--err` are semantic; text uses their `--*-text` pair, never a raw hex. The
theme contrast spec pins AA in every theme and mode.

## Type

- `--font-display` IBM Plex Sans Condensed: time, room, titles.
- `--font-ui` IBM Plex Sans: labels, controls, body.
- `--font-data` IBM Plex Mono: values and small data readouts, tabular numerals.
- Scale: `--text-meta` (small notes, 12-ish), `--text-body` (15-ish), `--text-title`, `--text-display`.

## Spacing and layout

4 px scale: `--gap-1` … `--gap-8`; roles `--gap-inline`, `--gap-stack`, `--gap-group`.
Radii: `--radius-control` 8 px for controls/chips, `--radius-card` 12 px, `--radius-panel` 16 px.
Shadows are reserved for raised/selected states; a resting surface earns a hairline, not a shadow.
Breakpoints: the phone rule lives in `@media (--bp-phone)`; layouts must hold at 390 px and 1280 px.

The clock bar is one row at the top or bottom (or a column on the side):
```
[logo] [room] [dots]        [time] [date]        [tiles…] [status & menu]
```
The editor is a full dialog with an inspector rail and a stage: a "Left out of this bar" row directly above
the scaled preview (only when something is left out), then the preview, then the "Not shown" shelf. The
preview is laid out at the screen's own size and scaled with a transform, never CSS `zoom`, which would lay
it out differently. On a phone the left-out row is one sideways-scrolling line with the tiles that do not
fit first, and the inspector sheet stacks over the stage, which scrolls the selection above it. A part
shown again returns to the place it was hidden from.

## The clock bar's fit rule

One pass per bar ([clockBarFitDom.js](frontend/src/utils/clockBarFitDom.js), rerun by
[useClockBarFit](frontend/src/composables/useClockBarFit.js) on any change inside the bar or to its size). It
starts with every tile restored, so what is drawn never depends on load order or earlier sizes.

1. Names give way first, across all tiles. A value of up to four characters is never cut.
2. A cut value must show four characters and the ellipsis after them. If one would not, cells are
   dropped in a fixed order: longer
   values from the end of the bar first, short ones only when no longer one is left.
3. Each dropped cell then gets one chance back: short ones from the start of the bar, then longer ones in
   the reverse of the order they went.
4. A dropped cell takes its divider; a tile with no cells takes its slot and chip.

A pass runs when a tile changes, a part is added or removed, or a box in the bar changes size, never for a
clock tick that keeps its width. It reads each natural size once and costs one layout per trial. The side
bar is never wider than the room it is in; past that its rows give way the same way. A status `row` outside
a clock bar gets no weights: it is a statusbar layout.

## Components

| Component | Gallery | States |
| --- | --- | --- |
| `StatusRenderer` row | `renderer-gallery.html` statusbar strips | normal, warning/error, crowded (tiles dropped), short whole value kept |
| `ClockBarChip` / `ClockBarPart` | none (needs the editor; e2e specs) | resting, selected, focus-visible, left out (no box) |
| `ClockBarEditor` | none (e2e specs) | horizontal/vertical, landscape/portrait, "Left out" chips: doesn't fit, shows n of m, hidden on narrow screens |
| `ClockBarOverview` | none (e2e specs) | mini preview, with a note when it leaves a tile out |
| `PluginStatusbarItems` | none (unit specs) | loading, retry, running, all tiles left out |

## Principles

1. **Read from the wall.** A value is data only if it can be read; a fragment or a lone ellipsis is noise.
2. **Give way in order.** Names truncate before values; a value that would fall below about four characters
   takes its whole tile and divider with it.
3. **A short whole value wins.** "Yr 2°" keeps its value whole in a crowded bar and is the last to go.
4. **The editor tells the truth.** The preview is the real bar with the real bar's room: chip frames are
   outlines that take no width, and a preview of a narrow screen applies the phone rule. What it leaves out
   is named directly above it, never left as an empty chip.
5. **One bold move per surface.** The clock bar's data is the event; chrome stays quiet.

## Quality floor, added

390 px and 1280 px, no horizontal scroll; visible keyboard focus; reduced motion respected; text contrast
4.5:1 and UI parts 3:1 in light and dark; touch targets 44 px in the editor's left-out chips, shelf chips and
rail. Chips inside the preview bar are as small as the scaled bar draws them.

## Seeing it run

```sh
cd frontend && npm run dev -- --host 127.0.0.1
~/.agents/bin/design-shots shoot http://127.0.0.1:5173 --pages gallery.pages \
  --out "$(git rev-parse --git-dir)/design-shots/after"
```
Shots are 390 and 1280 px, light and dark. The renderer gallery needs no login; the dashboard and editor do,
so their e2e specs mock every API route.

## Decisions

- 2026-11-04 — Clock bar editor spec: one resolved design, real bar components in the preview.
- 2026-11-08 — Names truncate before values across tiles (calvin-r7lb).
- 2026-12-01 — A value cut below ~4 characters drops its whole tile and divider; a short whole value is
  protected; the editor lists dropped tiles as dimmed "Doesn't fit at this size" chips (CLV-514).
- 2026-12-01 — One fit pass per bar with a fixed drop order replaces per-tile drops. The editor's list moved
  above the preview and also names partly shown tiles and parts hidden on narrow screens. In-preview chip
  frames became outlines, and portrait previews apply the live phone rule (CLV-514).
- 2026-12-01 — The floor counts four characters before the ellipsis. The preview scales by transform. The
  side bar is capped at its container's width. The phone left-out list is one line under the sheet's stack,
  and a re-shown part returns to its old place (CLV-514).
