# Design

The project's design memory. Read it before a frontend change; update the relevant section and add a dated
line under Decisions in the same PR when a token, a component or a rule changes. Tokens live in
[theme.css](frontend/src/styles/theme.css); this file names the ones that carry the product, not every
variable. The doctrine is [frontend-doctrine.md](docs/design/frontend-doctrine.md).

## Subject

Calvin is a self-hosted Raspberry Pi dashboard for a household: calendars, photos and web services on a
wall panel (kiosk browser), a phone or a desktop browser. Its primary job is to be read at a glance from
across the room, then operated by touch or a remote without a pointer. A crowded clock bar must not become
decorative noise.

## Where it lives

Vue 3 + Vite under `frontend/src/`; FastAPI serves the built app. The dev-only galleries are the component
gallery `/ui-gallery.html` (`frontend/src/dev/UiGallery.vue`, entry `ui-gallery-main.js`) and the plugin
renderer gallery `/renderer-gallery.html` (with a statusbar strip, both themes). `gallery.pages` at the repo
root lists them for design-shots.

The clock bar is
[ClockBarHorizontal](frontend/src/components/ClockBarHorizontal.vue) /
[ClockBarVertical](frontend/src/components/ClockBarVertical.vue) composed from
[ClockBarPart](frontend/src/components/ClockBarPart.vue) and
[ClockBarChip](frontend/src/components/ClockBarChip.vue); plugin values render through
[PluginStatusbarItems](frontend/src/components/PluginStatusbarItems.vue) and
[StatusRenderer](frontend/src/components/plugins/renderers/StatusRenderer.vue). The editor is
[ClockBarEditor](frontend/src/components/settings/shared/ClockBarEditor.vue), opened from Dashboard › Clock bar.

## Tokens

| Role | Light | Dark |
| --- | --- | --- |
| Surface `--bg-1` | `#ffffff` | `#151c21` |
| Recessed surface `--bg-2` | `#ffffff` | `#1d262d` |
| Ink `--ink` | `#1b242b` | `#eaf0f3` |
| Quiet ink `--ink-3` | `#636e77` | `#818d96` |
| Hairline `--line` / `--line-soft` | `#dde3e8` / `#e8edf1` | `#27313a` / `#1e272e` |
| Focus `--focus` | `#e08a1e` | `#f3b052` |

Field boundaries have their own tokens, apart from `--line`, which draws dividers. In light themes
`--field-border` (text, password, select, number, colour, search, plugin and chip fields) and the off
switch track (`--switch-track-off`) are 60% `--ink` over `--bg-1`, 3:1 or better on every surface in every
shipped theme. A custom theme with soft ink can land under 3:1 (`#6b6b6b` on white gives 2.43:1;
calvin-pvde). Dark themes keep `--line`, the accent states and a 28% track. All are derived; a theme cannot
set them. Native checkboxes, radios and the file input are the browser's own.

What the browser draws itself (time pickers, selects, checkboxes, radios, sliders, file inputs, scrollbars)
follows Calvin's mode, not the device: `color-scheme` is `light` on `:root` and `dark` on `.dark` in
`theme.css`. Embedded content opts out with `color-scheme: normal`, on every `iframe` and on
`WebComponentHost`: a dark scheme puts an opaque white sheet behind a transparent page and flips half of a
field that sets only its ink or only its background. Gallery: `/ui-gallery.html?section=native-controls`;
checked in Chromium and WebKit by `native-controls-scheme.spec.js`. One limit: WebKit on Linux still draws an
empty checkbox or radio white in dark mode (calvin-aw09).

Each control draws its own states. Hover: text, password and colour fields take `--field-border-hover`;
select, number, chip and plugin fields do not change their border. Focus: text, password, plugin and settings search
fields take `--field-border-focus`; password and plugin fields add a `--field-halo` shadow, while text,
select, colour and chip controls and the stepper's buttons draw a `--focus-ring` outline. In light themes
all three tokens are `--focus-ring`. A text or password field in error keeps `--err` at rest, hovered and
focused. Gallery: `/ui-gallery.html?section=field-borders[&theme=ocean|forest|sunset]`, which holds only
these states; checked by `fieldBorder.spec.js`.

A row that is off (`ListRow` `disabled`) fades its lead (50%) and draws its name at `--off-dim` (70% `--ink`
over the row), and is not `aria-disabled`: the second line, notes, links and the switch that turns it back on
keep full strength, because they carry information or act. A drag grip in the lead fades with it.

A dimmed tab (`Tabs`, not on the previewed screen) does not rely on fading: an eye-off glyph stands before its
name at every width, with the hidden words "(not on the previewed screen)". Unselected, it draws the name and
glyph in `--ink-3`, weaker than an ordinary tab's `--ink-2` in every built-in palette, at the body weight; its
meta is as on any tab. Hover takes the name to `--ink`, and a selected dimmed tab looks selected (`--ink`,
title weight) with the glyph.

Tones: `--ok`, `--warn` and `--err` are semantic; text uses their `--*-text` pair, never a raw hex. In every
built-in theme and mode, as a mark (a dot, a glyph) the tone itself is 3:1 or better on `--bg-0`, `--bg-1` and
`--bg-2`. The theme contrast spec (`tests/unit/styles/themeContrast.spec.js`) pins, in each of those palettes:
the text/background pairs it reads from component styles (a colour on its rule's own background, or on the three
surfaces when the rule sets none; `Tag` has its own spec); the focus ring; `--ink` and `--ink-2` on today's
tint; and those marks. `--ink-3` does not reach 4.5:1 on that tint, so text on a highlighted card takes
`--ink-2`. `dimmedText.spec.js` pins faded and selected rows, dimmed tabs and the "+N more" button in a day
cell and on today, composited as the browser draws
them. `a11y/gallery.spec.js` and `a11y/plugin-compat.spec.js` run axe's colour-contrast over the UI gallery
page (menu, popover, picker and dialogs open) and the plugin-compat section, in Calvin light and dark at 390 and
1280.

Light ("Paper") and dark ("Backlit") also share these: `--bg-0` `#eef1f4` / `#0e1316`, `--ink-2`
`#5d6b75` / `#9aa7b0`.

`--focus-ring: color-mix(in srgb, var(--focus) 75%, var(--ink))` in the light theme and `var(--focus)` in
the dark one. Orange means action, selection or focus only. Calendar chips use the `--event-1` … `--event-8`
palette and pick `--on-event-ink` (white) or `--on-event-ink-dark` (black) by the fill's luminance;
the pair clears 4.5:1 on any fill, custom and saved colours included.

"Today" is a role pair, `--today-edge` (the accent) and `--today-tint` (12% of it over `--bg-1`), shared by
the calendar's today cell (month view included) and card-grid's highlighted card, so the two read as one; a
theme may set either, and a transparent tint leaves the edge alone.

A selected `ListRow` takes 10% of `--focus` over `--bg-2` and a `--focus` border; 10% keeps its second line and
status tones at 4.5:1.

A list row that is chosen or under the keyboard (SelectPill) takes `--row-tint` (16% of `--focus` over `--bg-1`,
declared with `--today-tint`). It is derived, not a role a theme can set: a theme's `row-tint` is ignored. A
hovered row takes a 6% wash of `--ink` over `--bg-1` instead: no accent in it, and fainter against the panel than
`--row-tint` in every built-in theme (1.11–1.17:1 against 1.16–1.41:1). `--bg-2` is the panel's own white in light Calvin, so it never
marks a row.

## Type

IBM Plex Sans Condensed for display roles, IBM Plex Sans for UI and body, IBM Plex Mono for data. The
semantic scale: `--text-dense` 0.6rem (calendar chrome), `--text-caption` 0.75, `--text-meta` 0.8,
`--text-body` 0.9, `--text-label` 1, `--text-title` 1.15, `--text-display` 1.7rem. Weights are 400/500/600
only.

- `--font-display` IBM Plex Sans Condensed: time, room, titles.
- `--font-ui` IBM Plex Sans: labels, controls, body.
- `--font-data` IBM Plex Mono: values and small data readouts, tabular numerals.

A theme_api 3 theme may carry a font pairing, a text scale and a corner preset
([THEME_PACKAGE_FORMAT.md](docs/plugins/THEME_PACKAGE_FORMAT.md)). The font a screen shows is its own
Font override first, then the theme's font, then the household Font; a kiosk's config names its own keys
(`overrideKeys`), so a screen Font equal to the household Font still wins. Leaving a theme with a font
restores the household Font (or the default). In Settings the Font row says when the screen's theme sets
the font. The text scale (0.9–1.15) is
`--theme-text-scale` on `<html>`: every `--fs-*` size multiplies by it in `theme.css`, and the dashboard's
region label, sublabel and content sizes take it on top of the screen's Touch target size
(`regionChromeVars(size, scale)`), so it scales each screen's own size and never replaces it. The clock
bar's time, date, room, logo and tile sizes are px settings and take it the same way
(`scaledFontPx(px)`); the bar's fit pass then makes room. Control heights and glyphs keep the screen's
size.

## Spacing and layout

A 4px grid in role tokens (`--gap-1` … `--gap-8`, `--gap-inline`, `--gap-stack`, `--gap-group`,
`--gap-section`), panel insets `--panel-pad-x/y`. Radii: `--radius-control` 8px, `--radius-card` 12px,
`--radius-panel` 16px, `--radius-round` 999px, and three derived from `--radius-control`:
`--radius-inset` (×0.75, 6px: small inner surfaces), `--radius-field` (×1.375, 11px: steppers, chips,
pills) and `--radius-field-inset` (×1.25, 10px: inside a field, keys); `--tag-radius` and
`--radius-frame` alias roles. Components never use the primitive `--radius-xs…2xl` scale
(`cornerPresets.spec.js`). A theme's corner preset
([cornerPresets.js](frontend/src/styles/cornerPresets.js)) sets the three roles: Sharp 2/4/6px, Soft
8/12/16px (the defaults above), Round 10/16/20px; the derived radii follow. Each stays at or under half the smallest control it
rounds (the 22px region rail), a list row's inline padding (16px) and a dialog's padding (20px), so
no text runs into a curve at 800×480 and the clock bar's fit pass sees the same room. Elevation only `--elev-1` and `--elev-2`. Breakpoints:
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

Shadows are reserved for raised or selected states; a resting surface earns a hairline, not a shadow. The
phone rule is written `@media (--bp-phone)`.

The clock bar is one row at the top or bottom (or a column on the side):
```
[logo] [room] [dots]        [time] [date]        [tiles…] [status & menu]
```
The editor is a full dialog with an inspector rail and a stage: a "Left out of this bar" row ("Out of view until
you scroll" on a side bar) directly above the scaled preview (only when there is something to name), then the preview, then the "Not shown" shelf. The
preview is laid out at the screen's own size and scaled with a transform, never CSS `zoom`, which would lay
it out differently. On a phone the left-out row is one sideways-scrolling line with the tiles that do not
fit first, and the inspector sheet stacks over the stage, which scrolls the selection above it. A part
shown again returns to the place it was hidden from.

## The clock bar's fit rule

One pass per top or bottom bar (a side bar never drops a tile, see below) ([clockBarFitDom.js](frontend/src/utils/clockBarFitDom.js), rerun by
[useClockBarFit](frontend/src/composables/useClockBarFit.js) on any change inside the bar or to its size). It
starts with every tile restored, so what is drawn does not depend on load order or earlier sizes, with one known
fault: a side bar in WebKit (calvin-2dzd, below).

1. Names give way first, across all tiles. A value of up to four characters is never cut.
2. A cut value must show four characters and the ellipsis after them. If one would not, cells are
   dropped in a fixed order: longer values from the end of the bar
   first, short ones only when no longer one is left.
3. Each dropped cell then gets one chance back: short ones from the start of the bar, then longer ones in
   the reverse of the order they went.
4. A dropped cell takes its divider; a tile with no cells takes its slot and chip.
5. If the bar still runs over with every tile out, the date gives way: see the size limits below.

A pass runs when a tile changes, a part is added or removed, or a box in the bar changes size, never for a
clock tick that keeps its width. It reads each natural size once and costs one layout per trial. A status
`row` outside a clock bar gets no weights: it is a statusbar layout.

### Size limits (calvin-p2g5, calvin-n12y)

A side bar is as wide as its widest part, up to `min(40%, 18rem)` of the screen: 40% leaves the dashboard the
larger share on a phone (156px of 390), and 18rem stops long tile text taking a wide screen (288px of 800 or
1280). Under the cap a tile's cells stack, `--gap-1` apart, and tiles stand `--gap-3` apart with no line, so space
alone groups the rows. Names, values, the time and the date wrap. Nothing is cut or left out.

When the bar is too short its tiles scroll and the time, date and menu stay put (`ClockBarTileList`, fitted by
the bar's one pass, `fitSideBar`). Nobody may take a scrolled list for a whole one, so while it overflows:

- it rests on whole rows, and "+N more" stands under it: the month count's words and look (`--font-data`,
  `--ink-2`) one step larger (`--text-caption`), since it is read from across the room. N counts rows (cells) not
  wholly in view below; a tile that draws nothing is no row and has no slot. Overflow is measured without that
  line, so the line itself costs no row that would have fitted; its place is kept at the end of the list. Known
  fault (calvin-2dzd): in WebKit, which the wall screens use, a side bar can show one row fewer than fits after a
  normal load; the "+N more" count is still right and the row can be scrolled to;
- the lower edge takes `.calvin-plugin-scroll-shade--block` no taller than the gap the list ends in (`--gap-2`
  at most), so no whole row is faded; once scrolled, a 1px `--ink-3` line marks the upper edge. Every stop is the
  start of a row, the last one too (the fit pass adds the room it needs under the last row). An unscrolled list
  stays at its start whatever its tiles do: it snaps only once scrolled;
- it is a named tab stop ("Clock bar tiles, 3 more rows below") with the focus ring around it. Up and Down move it
  a row while it has focus (`data-scroll-keys`, read by `KeyboardHandler`); mapped keys keep their action anywhere
  else. A tap or click never focuses it, so it cannot take those keys unseen.

A value breaks after a " · " before it breaks inside a part. A name's language is unknown, so none is hyphenated.

Nothing moves by itself. The editor holds the side bar to the wall's height (480px, 800px in portrait), so it
overflows as the live bar does, and names the tiles out of view; picking a name scrolls its tile into view.

A top or bottom bar never runs past its own box. The tiles give way first, by the fit rule, and the date stays on
one line. If the bar still runs over with every tile out, the pass marks it (`data-fit-wrap`) and the tiles stay
out: in Centre the date drops under the time, in a side zone it wraps beside the menu. One rule for every zone.
The day never parts from its month.

## Components

### Plugins and the Calvin version

- `PluginCard` (`frontend/src/components/settings/specialized/PluginCard.vue`) — a state is one sentence
  on the card it is about, an `InlineNote` under the meta line: neutral when a newer version needs a newer
  Calvin, warn when the add-on is off for that reason, err when it couldn't start (with a closed "What went
  wrong"). A card that did not load has no switch, keeps Uninstall and is not dimmed (the note must stay
  readable). "Update Calvin" shows only when a newer Calvin would help.
- Catalog and repository rows (`PluginInstaller.vue`) — an entry this Calvin can't run keeps its row,
  disables Install (secondary, no orange), and says why in a neutral `InlineNote` tied to the button with
  `aria-describedby`.
- Gallery: `/ui-gallery.html?section=plugin-compat` (`PluginCompatGallery.vue`).

### Calendar and shared blocks

- `CalendarEventItem` (`frontend/src/components/CalendarEventItem.vue`) — event chip in the week/agenda
  and day views' day cells (month view uses the ribbon and timed-event components instead); gallery entry
  `gallery-calendar-chip`; default, focused, selected, focused+selected, focused with a forced hover,
  long title, multi-day start/middle/end, a focused multi-day state, and focused at the cell's
  top-right edge; selected on a multi-day chip, a long title, under a forced hover, with focus and
  at that edge. Selection is painted inside the chip: a 2px `--on-event` band, then a 2px
  `--select-ring` (`--focus` mixed 76% with `--on-event-ink-dark`, 3:1 against either ink); focus
  and selection together keep the focus ring and band and add a 1px selection line. In forced
  colours focus is a solid 4px `Highlight` outline and selection a 2px dashed line (a `::after`,
  not the outline) just inside the border: `Highlight` on a selected chip, `Canvas` over the focus
  band on a chip that is both, so the two marks differ in shape and show together. Chip text stays
  at the full ink: neither the continuation text nor the hover state (a lift only) fades it with
  opacity, so every shipped event colour keeps 4.5:1 at the dense size.
- Week view spacing (`weekStripLayout`, `frontend/src/utils/weekStrip.js`): one decision, from the width of the
  strip and its number of days, sets the column gap, the day cells' side padding and the chips' together, in any
  region of any screen. Three steps, each taken when the one before leaves a chip under 4.6rem of text (the width of
  "appointment" or "Föräldraledig"): `wide` 0.5rem each; `snug` 0.25rem each (seven days on the full-width 800×480 wall);
  `narrow`, where the gap and the cell padding go (the date keeps 3px). Phone and portrait rules keep their own,
  smaller values in the first two steps. In `narrow` a chip's text starts 3px in on every side (1px of padding inside a
  2px border, 2px inside a 1px endcap), a continuation's arrow is inline so the title wraps after it, and the
  band inside a chip's focus or selection ring is 1px, so a focused or a selected chip's marks end where its text
  begins. Two cases still cover the outer 1px of the text box: focused and selected together (ring, band and
  selection line are 4px), and forced colours (the 4px focus outline; the selection line 2px inside the border).
  The strip is measured by its own width in fullscreen too, where the header keeps 4rem free for the close button.
  Where even that leaves under 3.6rem ("Football", and "Swimming" in a narrow enough font), as in a half-width region of the wall, the chips take
  `--text-dense`, the headings say the weekday alone (the date is in the cell) and no holiday name shows, as on a portrait phone.
  At 9.6px a seven-day week in a half-width region of the wall is for reading up close, not from across the room: for that,
  show fewer days or the day view there. Where more than seven days would leave no room for "School",
  the strip wraps into rows of seven under one row of weekday names. Those rows share the height by what they hold: a row takes
  no more than its content needs while they are short of it. A continued title keeps to one line there, a day draws
  the events that fit whole, in order, and the rest count in the month's own "+N more" (`MonthMoreCount`, `fitWeekRows`), which opens the
  day's list; a first title too tall for its day is cut to whole lines, so a day with events shows one wherever a line of it fits
  within the day's equal share of the height (in a low strip a day may show only its count, calvin-p2nd).
  Height that one row leaves goes to events that then fit, today's row first.
  A strip in one row has no count: its last chips can be out of sight on a busy day. Words break only between words; one
  wider than its column breaks across lines instead of ending in an ellipsis, because the column has height to spare
  and the whole title stays readable, on a continued day too (but for the wrapped rows above). No automatic hyphens: it may split words that would
  fit on the next line, and event titles need not be in the document's language. Gallery:
  `/ui-gallery.html?section=week-chips` (`?size=wall` for 800×480, `?size=half` for a half-width region of it,
  `&days=14`, `&busy=1`).
- Event chip motion: with effects `full` a chip eases every property except border width and padding. Those
  offset each other at rest and on focus but not in between, so easing them rewrapped titles mid-transition
  and the day list lost its scroll offset.
- `SegmentedControl` (`frontend/src/components/ui/SegmentedControl.vue`) — the view, theme and mode
  selector; the calendar header uses it when its own width fits three segments, a pill otherwise.
  Gallery: the Theme and Mode controls at the top of the page. In forced colours the selected segment
  opts out of the browser's adjustment (`forced-color-adjust: none`) and is drawn as the opaque
  `SelectedItem` / `SelectedItemText` pair, because the adjusted text sits on a Canvas plate that hides
  a label of the fill's own text colour; `calendar-header-forced-colours.spec.js` reads the pixels.
- `CalendarRibbon` / `CalendarTimedEvent` — month-view all-day ribbons and timed rows (a timed row in a list
  under 24px tall, container `mv-timed` by height, drops its min height, border and padding and takes the list's
  whole height at line-height 1.2 so the descenders show, and its focus ring is 1px (also in forced colours,
  plus an inline-start Highlight border) so it stays off the title); gallery entry
  `gallery-month-events` (ribbons: default, focused, selected, focused+selected, continues left/right/both,
  long title, light event colour, one day (narrow), the day count in full `--ink` because `--ink-2` is under 4.5:1 on an event tint, one day with a title too long for its tag, at rest and
  focused+selected; timed rows: default, focused,
  selected, focused+selected, long title; a timed row in a cell under ~104px drops its time and keeps
  dot and title). `.calendar-weeks` and the day's list clip, so every mark is painted
  inside the row, the same pattern as the chip: focus is a 2px `--focus-ring` outline at `-2px` over a
  `--bg-1` band, selection a `--bg-1` band then the `--select-ring` (the chip's mix), and both keep the focus
  ring and band with a 1px selection line. In forced colours focus is a solid 4px `Highlight` outline and
  selection a 2px dashed `::after` just inside the border (`Canvas` over the focus band). A month lane is
  0.95rem, so a focused or selected ribbon borrows 2px above and below, which is the strip's row gap and
  bottom padding (padding with an equal negative margin, covering no other lane or day row), drops its
  endcap margins and mask, and gives back border and margin in its padding: nothing around it and none of
  its text moves. A timed row's 24px holds the marks itself; its resting inline padding is 0.3rem, of which
  a transparent 2px border is the ring's place. A ribbon's title wins over its duration tag ("all day",
  "3 days"): the tag shows only when it fits beside the whole title, and otherwise wraps to a clipped second
  line, so a phone's 56px one-day ribbon shows its title, not "all da". The tag is extra, never a short form
  or an icon: a ribbon in the band already says the event is all day. The month's
  height is budgeted week by week (`planMonthRows`): each week gets its day numbers, one ribbon lane, one timed
  row, then more lanes. While every week can hold a row at the same height the day rows are uniform (whole 24px
  rows first, else squeezed ones). When they cannot (all-day events in every week of the wall's 504x399
  region), a week is as tall as what it holds: one with no timed event leaves its row's room to one that has
  some, cells give up their bottom padding and all but 1px above the number (`.week-days.is-tight`), and if rows are still short the current
  week gets one first, then the weeks after it, then back from it. A band folds whole only where
  the day numbers and the counts' own lines do not fit beside one lane in every week, and then only in as many weeks as
  the height needs: where it frees the most, the current week last, and a week that the last fold leaves room for keeps its band. Each day draws the rows its own list holds
  (`visibleTimedRows`), never the smallest list's, so a short cell folds only its own events. What is not
  drawn, ribbon or row, counts in its days' "+N more" (`MonthMoreCount`), which lists it in the day's sheet.
  No timed row is drawn under its title's 1.2 line, which holds the descenders. Today's 1px edge comes out of
  its padding, so its header and list are the size of its neighbours'. The fit (`settleMonthRows`) starts from the
  month with nothing cut, plans the weeks, then cuts each day by its list as that plan draws it, all before the
  browser paints: the same sizes and events give the same rows whatever was shown before. In a cell under 3rem
  (a phone, a half-width region of the 800x480 wall) a "+N more" has a line of its own, as tall as a row: a day
  with one event draws it in the count's place, in a tight week with no gap above it, and every week gets that
  row before a busy day gets one beside its count. The row needs about 2px more than the count's line it replaces;
  a week without them keeps the "+1", the current week last. Under 3rem a holiday's name is not shown, as on a phone
  (the number is red and the header's title has the name); wider, a tight week gets room for the whole name from
  what rows and ribbons leave, and draws no name where that is too little. The fit always ends on a cut month, at its limit too.
- `EventDetailPanel` (`frontend/src/components/EventDetailPanel.vue`) — the dialog a calendar chip
  opens, with the event colour on the spine, the timetable as the hero, the location, the
  description and the day's other events; long links and words wrap inside it. Gallery entry
  `gallery-event-detail-panel`: single day (nothing else scheduled), all day, multi-day range and
  long title/link/description in a 390px stage (358px panel), plus single day and long in a
  full-row stage on screens wider than 600px.
- All-day dates (`frontend/src/utils/eventDays.js`) — an all-day event is a run of calendar dates, not an
  instant. The API sends its days as UTC midnights; every surface (month ribbons, week and day cells, the day
  list, the detail panel, keyboard navigation, the store's day list) reads them through `eventDayRange`, so the
  event lands on its own date in every zone. A plugin's bare `YYYY-MM-DD` formats as that date too
  (`utils/formatters.js`). Gallery `?section=month-all-day` (`&size=wall|panel|half`, `&state=detail|many|weekly|family|six|december`):
  the real month view on events in the API's shape, `many` with six all-day events and two timed ones on 21
  October, `weekly` a weekly all-day event in every week and three timed rows, `family` an ordinary family month, `six`
  a six-week one, `december` one with Sweden's holidays; `&today=2026-10-14` fixes which date is today (none otherwise). `size=panel` is the 800x480
  pi-panel kiosk's calendar region (504x399; `half` is 388x399), the box the wall really draws the month in; the cap reads the
  rem, which follows the viewport, so the wall and panel pages are true only when shot 800 wide. Shoot it with
  `TZ=Pacific/Honolulu` to see a zone west of UTC.
- `frontend/src/components/ui/` — the shared blocks, many with a gallery section: Button, TextField,
  InlineNote, Card, ProgressBar, ListRow, Popover and Menu, ColourField, FieldTable, SettingGroup,
  ScopeLine, Tabs, Dialog. Others (ChipMultiSelect, ConfirmModal, EmptyState, …) have only their own
  tests. Use these before a one-off.
- `SelectPill`, `Popover` and `Menu` with the on-screen keyboard up: the floating list stays above it. It
  flips or shrinks, moves when the keyboard appears after it opened, and covers its trigger when neither side
  has 160px of room. While the keyboard is hidden, the floating Keyboard button's space is the bottom
  inset, so the list never runs under it. A tap on a key, Hide included, or on the Keyboard button never
  closes a `SelectPill`, `Popover` or `Menu`, and Hide leaves focus in the field (`composables/useKeyboardTaps.js`);
  a searchable list that opens upward keeps its height while you filter. Gallery:
  `/ui-gallery.html?section=osk-select&at=top|middle|bottom[&hidden=1][&others=1]` (`hidden=1`: after Hide), and a `Popover` with a text field at
  `/ui-gallery.html?section=osk-popover&at=top|low` (`low` opens upward). A `Popover` that shrinks scrolls
  its focused field back into view with `--gap-3` clear around it, and the Keyboard button goes when its
  field leaves the page.
  A `Popover` can name a bar it must stay clear of (`clear-of="<selector>"`, `topInset` in
  `usePopoverPlacement`): opening upward, it stops below that bar's bottom edge, so the settings top bar's Done is
  never covered (exceptions: the panel keeps its 160px `minHeight`, so where neither side of the trigger has 160px clear of
  the bar it may cover part of it, and a downward panel can pass under the bar once its trigger has scrolled up behind it).
  No floating list or panel passes the screen's edge, wherever its trigger is: its height is the room on its side, and
  when neither side has 160px and its content does not fit beside the trigger, it sits at the bottom of the screen at
  160px and covers the trigger, as it does over the keyboard. The theme picker uses
  it. On a short screen (height ≤ 520px, the 800×480 wall) its themes are compact rows, at least 44px and about 55px
  measured (a 5.5rem preview beside the name, one column whatever the names; a name wraps to two lines and only then
  ends in an ellipsis, a warning wraps inside its tile and makes the row taller); an installed or custom theme keeps
  its Change / Make a copy and Save as a file (44px targets) on that same row, so a 210px panel usually shows two to
  three whole themes, one where rows with a warning meet, and the rest scroll. The panel is 38rem (capped at the
  screen), so two lines hold a name beside the actions in WebKit at 115% text. Where the panel is narrower than 35rem
  (screens about 615px wide and below; a container query) the actions go under their theme and the preview narrows to
  3.5rem; below 20rem (about 375px) the preview goes above the name. The selected mark sits on the preview's corner,
  so the name has the rest of the row. The small preview keeps the accent as a plain block and the status colour as a dot
  (no words), so a copy that differs only in its accent looks different. The accent border marks the theme in use; a
  hovered one gets `--ink-3`, and only from a real pointer. The picker's own button wraps a long name to two lines. Gallery:
  `/ui-gallery.html?section=theme-picker[&size=wall|480x320|390x500|320x256][&themes=many]` (`many`: long names and a copy with another accent,
  custom, installed, needs an update, warning).
  A list that opened upward stays up while it still has 160px there. Besides scroll and resize, only a change
  of the keyboard's height or of the Keyboard button re-places it (other `<body>` and root changes do not).
  The button sits bottom right; where that would sit on the row of an open list's or popover's trigger (its
  `.setting-row`, else the trigger) it lifts above the row (`--osk-button-lift`) and the list re-places above it.
  It never lifts higher than that row needs, so the list never loses room to another control. Where a control
  is in that spot and only text is in the bottom left corner (the row's own label included), it moves there
  (`.osk-open--left`, not lifted). Where neither spot is free it stays where the row puts it, and may then sit
  on a control while a list is open. With nothing open it stays bottom right. It is placed once a frame on
  scroll and resize. `osk-select&others=1|stack` adds those controls to the gallery.
- `SelectPill` rows: the wash alone stays under 3:1 against a light panel, so each state has a second mark. The
  keyboard row is `--row-tint` plus a 2px inset ring, the chosen row `--row-tint` plus a 4px leading bar, a row
  that is both has ring and bar. Hover is a 6% `--ink` wash over `--bg-1` with no mark, and does not move the keyboard
  row. The list sets `--font-ui` itself, since it teleports to `<body>`. Forced colours: the chosen row is a `Highlight` fill, the keyboard row a 2px
  `CanvasText` outline, a hovered row a 1px dashed one (the keyboard's wins on a row that is both); either outline
  is `HighlightText` on the chosen row. The chosen row is `forced-color-adjust: none` (the
  rule for a forced-colours fill that carries text), so it sets `box-shadow: none` itself. Gallery:
  `/ui-gallery.html?section=select-pill&state=same|apart|hover[&theme=ocean&mode=dark]`; checked by
  `SelectPillRows.spec.js` (unit, every built-in theme and mode) and `a11y/select-pill-rows.spec.js`.
- `SettingRow`, `SettingRowStack` (`frontend/src/components/settings/shell/`) — settings rows and their
  stack; the stack has a gallery section.
- `CalendarView` — month/week/day/agenda layout; it owns the day-cell clipping boundary. A chip
  focused in a clipped day cell is scrolled fully inside the list, including the bottom of its inset
  ring: the list keeps 2px of bottom slack because whole-pixel scroll offsets cannot reach a
  fractional content edge. Only keyboard or remote focus (`:focus-visible`) scrolls the list; a tap or
  click leaves it where it is, since touch cannot scroll a clipped list back. The list is
  corrected again when a chip's transition ends, as a safeguard: nothing a chip still eases with effects full
  is known to move its top or bottom enough to need it. The header picks segments or a pill for the view
  selector from its own width, measured at mount so the first paint is final; the header is not in the
  gallery (unit specs and `calendar-header-first-paint.spec.js` cover it).

### Public holidays

A holiday is a red day number with its name, on the weekend tint; never a red cell and never an event.
`--holiday-ink` (= `--err-text`, declared wherever that is) is the one sanctioned red-as-meaning outside
status, for the holiday number and name only (`holidayInk.spec.js` holds 4.5:1). Today keeps its border,
tint and number colour; the name stays red. Days outside the month show nothing.

- `MonthMoreCount` — a month day's "+N more" (also a day's in a week strip in rows of seven), at the right of the day number's line inside the cell's header
  (the `holiday-cell` container), never under the list: a wall cell (about 70×57px) has room for one 24px
  row, so a count below it was clipped. `--text-dense` mono in `--ink-2`. In a cell under 100px it
  never wraps under the number: "more" drops when it does not fit beside it ("+1", a wall under 800 wide), and
  for a two-digit count. A phone cell (header under 3rem) shows "+1" on a line of its own; `title` says "N more events", and names the
  all-day ones among them when the ribbon cap hid some: "5 more events, 4 all day". It is a real
  `<button>` (calvin-5f30) named "N more events on 26 December" ("5 more events, 4 all day, on 21 October"), opening that day's list (`DayEventsSheet`). Its
  hit area is 24×24px at least, from an `::after`, so the line, and the month's density, stay as they were: beside the number it is centred on the 12px line (6px past it above and
  below, `z-index: var(--z-raised)` over the first row's top edge); where the count has its own line under the number (header
  under 3rem: phone) it reaches up into the number's line and only 2px down, so it stays off the first row (calvin-ao9m). The one
  exception is a tight week with no timed row (a six-week month on the wall): it is about 22.6px tall and clips the area to its
  own height, because the next week's ribbons start right under it. The shared 2px
  `--focus-ring` shows on `:focus-visible`, in a cell under 100px around the text at offset 0, clear of a two-digit date; `data-native-activation` keeps Enter and Space as the browser's click
  (`KeyboardHandler` and `CalendarView`'s key handler skip them). A holiday's name
  stays beside it in a wide cell and under the number in a narrow one (`order`). Gallery
  `?section=month-busy` (`gallery-month-busy-*`): wall busy, one event, two-digit, today, focused, holiday,
  long holiday name; a short wall cell (a tight week, list 14.5px) and its today; wide busy and holiday.
- `DayEventsSheet` — what "+N more" opens: that day's full list in the shared `Dialog` (size sm), titled with
  the weekday and date, the count as its subtitle, one 44px row per event (dot in the event's colour, mono time or
  "All day", title clipped with an ellipsis). A row opens the event's panel (the sheet steps aside); closing the
  panel returns to the list. Escape, the close control ("Back to the month", or "Back to the week" from a week strip) or a tap outside returns to the month and
  focus to the count. The region's saved view mode is not touched. On a long day the header stays put and the
  list scrolls (`Dialog` `scrollBody`), and the header has a `--line` edge only while rows are under it; coming back from a panel focuses the row that was opened. The sheet sits
  above the clock bar (the boxes around the open list are marked `data-day-sheet-open` and raised; never an app-wide
  `:has()`), and the mapped month keys do nothing while it is open. Gallery `?section=day-sheet` (and
  `&state=long`, `&state=many`, `&state=scrolled`): open, with an all-day event, a long title and a scrolling 12-event day; the
  month-busy gallery adds the count focused.
- `HolidayName` — the name, with a screen-reader copy. Month: one line beside the number, ellipsis; in a
  cell narrower than about 110px (container `holiday-cell`, under 100px of content) it takes the line under
  the number, two lines on an empty day and one on a day with timed events, so the first event stays whole.
  Hidden at phone width (the header's `title` keeps it). Week: up to two lines under the number, breaking at
  spaces only, also hidden at phone width. Day: one line beside the number in the day column header, at every
  width (ellipsis, full name in `title`), in `--text-dense` on a phone so it is never larger than the number. The date header never carries it: there it shares a row with the
  controls and shrinks away on the wall, or adds a row on a phone when the answer arrives. Forced
  colours underline a holiday's number.
- `HolidaySettings` — the Holidays and Region rows in Content › Calendar basics. Off is a country choice,
  not a toggle; the time zone's country is only suggested. Hidden when the server can't list countries.

Gallery: `/ui-gallery.html?section=holidays` (name states and the settings states; `&open=1` opens the
country list).

### Theme shape

Gallery entry `gallery-theme-shape` on `/ui-gallery.html`: under each corner preset (Sharp, Soft, Round)
a `Card` with a `ListRow` and a `Button`, and a `SettingsSection` with a `NumberStepper`, a
`SegmentedControl`, a `Tag` and a square `IconButton`, inset like a section's rows (`--panel-pad-y/x`); the dashboard region label and the clock bar's time
and date at text scale 0.9, 1 and 1.15; and the Font row (a `SelectPill`, as in Settings) with no theme font, on
the Default screen and on a screen that follows Default, when the theme sets the font. The screen's row also
carries the `ScopeLine` line "Same as Default", as `ScreenSettingRow` draws it. Every gallery `SettingsSection`
takes a unique `id` (it is required: with none, the section counts as alone and hides its title). Light and dark. It shows the tokens a theme sets; the editor that sets them is a
later lane.

### Plugin renderers

| Renderer | Gallery | States |
| --- | --- | --- |
| `SpotlightRenderer` (`spotlight`) | `renderer-gallery.html`, section `gallery-spotlight`; stages of a fixed region size (wide 1200×600, the 800×480 wall's region 768×400, narrow 358×640, and the reviewers' regions: 1920×720 single 1888×625, 800×480 single 768×361, a 292×321 split 324×353) | week (photo), no photo (type-only hero), nothing planned (hero slot statement + list), empty payload, failure, a 110-character name, a short narrow split, a photo that fails to load; light and dark; forced colours in `renderer-gallery-spotlight.spec.js` |
| `WeatherForecast` (`weather-forecast`) | `renderer-gallery.html?section=weather-forecast` | current and forecast, forecast only, long descriptions, failed fetch; fixed past dates, so "Today" and "Tomorrow" are pinned in `WeatherForecastDates.spec.js`; light and dark |

`spotlight` (Mealie direction C, `docs/design/2026-12-06-mealie-card-directions.md` §5) is a hero plus a
list. The renderer's own box is a size container, so the region decides the layout: at least 44rem
wide gives hero 5 : list 6, and there, under 26rem tall, the photo goes 2:1 and second lines drop.
Side by side the hero never runs past the region: the photo shrinks first, so the kicker, the name
and the meta line always fit, and the name stops at three lines. Narrower stacks them, with the photo
held to about a third of the height; stacked and under 30rem tall (a split on the 800×480 wall) the
photo goes 3:1 at most 22% of the height, the name drops to 1.3em on two lines and second lines drop,
so whole rows of the week show; under 22rem tall the photo goes. Under 22rem wide, the day goes above
its line. The list's rows sit in their own box under the heading, so a wall with no pointer clamps to
whole rows. The hero's focus ring is inset (`outline-offset: -2px`) with `--gap-1` of padding, so
the clipping panel body never cuts its top and the photo never covers it. A whole-panel statement
(failure, empty payload) fills the region and sits centred. The hero name is the one `--font-display` use inside a plugin body, at 1.7em (2.125em when there
is no photo). The rest is IBM Plex Sans: the day at 0.9em semibold in `--ink`, the main line at 1em,
the second line at 0.8em in `--ink-2`, and "Nothing planned" at 0.9em in `--ink-3`. A row is one 44px
target with an inset `--focus-ring` (`outline-offset: -2px`, since the list clips). Hover is 4% ink.
Text never sits on the photo. A failure is a `--err` lamp and one `--err-text` sentence, and the
plugin's own message is never drawn. The empty and failure keys (`empty_text`, `empty_help`,
`error_path`, `error_text`) are spotlight's at this commit; card-grid adopts the same names in CLV-539
(calvin-phkx, PR #443). The photo comes through Calvin's cached plugin image
route (`ServicePlugin.fetch_image`), never from the plugin's own server.

### Content source rows

[SourceList](frontend/src/components/settings/specialized/SourceList.vue), gallery
`/ui-gallery.html?section=sources`: on, off, can't start (reason folded and open), left off by sealed mode. A
source whose plugin can't start has no switch and is not dimmed; an `err` note says "Couldn't start, so it's
off. The source is kept." and "What went wrong" holds the reason. Sealed mode's reason is itself the note
(`warn`). The saved on/off setting is never written by these states.

### Web pages & apps rows

[ServicesTab](frontend/src/components/settings/tabs/content/ServicesTab.vue) on a `SourceList`, gallery
`/ui-gallery.html?section=services-tab` (`&state=saved` shows a row just saved: tinted, its "Put it on a
page" a small primary button): on a page, on two, on a
page and in the clock bar, on no page, on no page and in the clock bar, on a page with a long name, on five
pages. A row's placement line (`.svc-place`) is a wrapping flex row: its words ("On", the page link, "Not on
any page yet", "Put it on a page", "and in the clock bar") are separate items and the space between them is
`--gap-tight`, never a space in the template. The clock-bar item says "and in the clock bar" after a page
and "In the clock bar" alone, in words and not behind a dot, because a line that wraps there would start with
the dot. The rule is `SourceList`'s `.sl-meta__line` (a tab owns no style block); any meta phrase of separate
items can take it. A link in that line takes `.sl-meta__link`, which lets it shrink and wrap inside the row
(`min-width: var(--touch-target)`, so a short name keeps its touch width; `overflow-wrap: anywhere`, so one
long word breaks; `white-space: normal`, `text-align: start`, a line height above 1): a Button is one nowrap
line otherwise, and a long page name or several pages joined by commas would run out of the row at 390 and
320. Other link buttons keep their nowrap; at 800 and 1280 the text fits on one line as before. The rows of
"Where … show" (`WhereItShows`) wrap the same way, since they carry the page names too.

### Share links

[ShareLinksSection](frontend/src/components/settings/tabs/content/ShareLinksSection.vue), gallery
`/ui-gallery.html?section=share-links` (`&theme=ocean`): a healthy link, a missing folder, a missing
`.calvin-share` file, checked (still missing, found, couldn't check), checking, long names; `&state=form`,
`refused` and `failed` are the New share link form. A link whose folder can't be found
carries a `warn` `InlineNote` inside its card with the server's words and Check again. The button says
"Checking…" and is `aria-disabled` (never `disabled`, which drops focus) while it waits; the answer (still
takes no photos, couldn't check, or found) shows where the button is and in the section's live region. Only
found takes the `ok` tone. Every reply for a link (list, create, change) says whether the server looked
(`folderChecked`), and the section holds one problem per folder: a reply that looked sets or clears it, one that
did not leaves it. When the warning goes away with focus on it, focus moves to Show QR on the same row.

Every refused new link ends the same way: a field at fault takes focus, with its message under it, which focus
reads as the field's description; a failure of no field shows as an `err` note beside Create (an alert, tied to
the button) and focus returns to Create. Either is scrolled into view above the keyboard
([revealInView](frontend/src/utils/revealInView.js), the keyboard uses it, so a field in
error keeps its message in view). Focus moves only from where it was when the form was sent, from Create or from
the page body. Where it stays put (the owner went elsewhere, or is on that field already), an `unseen`
`StatusRegion` says a field's message instead.

### Dialog

[Dialog](frontend/src/components/ui/Dialog.vue) closes on Escape, its close button, and a click outside
whose press also began outside (on the overlay or the scrim). A press that begins inside never closes it,
wherever the click lands: on a touch screen the keyboard can open, or the layout change, between the two, and
the dialog moves from under the finger.

The full-size rules (header inset and hairline, no body padding) reach only that dialog's own header and
body (`>`), so a confirm opened inside the pages editor looks like any other confirm.

### Status lines

A line that reports something that happened uses
[StatusRegion](frontend/src/components/ui/StatusRegion.vue): the `role="status"` element is always in the
page and only its content comes and goes, because a screen reader often skips a region that arrives with its
text. Empty, it takes no room. A note is `<InlineNote status :show="…">`; anything else wraps itself in
`StatusRegion` (`DefaultEditNote`). `unseen` keeps one said but not drawn, for words already on the page (a
refused share link's field message when focus does not move to the field). Never put `v-if` on the region for the sake of the message. Row dividers
are drawn by adjacency, so `SettingRow` and `SettingRowStack` draw theirs across one empty region.

A state shown by colour also has words or an attribute: an active `IconButton` adds "(changed)" to its
accessible name (unless its label already says the state, as on the slideshow's pause button:
`active-suffix=""`), and the on-screen keyboard's Shift is `aria-pressed`.

### Admin sign-in

Gallery `/ui-gallery.html?section=auth&state=dialog|dialog-setup|dialog-wrong|dialog-network|dialog-limit|lock|lock-setup|lock-signed-out|lock-ok`,
one state per page (`&touch=1` makes it a touch screen: the dialog's two columns and the phone card; without it the touch
override is removed): the
in-place [AdminSignInDialog](frontend/src/components/auth/AdminSignInDialog.vue) (signing in; no password yet;
after a refused password, no answer, a 429) and the Settings
[AuthLockScreen](frontend/src/components/settings/auth/AuthLockScreen.vue) (signing in; choosing the first
password; signed out on its own; password set but the check got no answer). The gallery sends no `/api`
request in any state, on load or by hand: it replaces the store's sign-in, setup, status and setup-code calls
and the server-address lookup with made-up
values (`FAKE-1234`, an `example.test` address) and types into the real form for the states that show an
answer, so a shot never shows the running backend's setup code. The dialog puts its buttons in `Dialog`'s
default slot, which has no bottom padding, so `.admin-signin` pads its own bottom with `--gap-5` (a dialog's
padding). Its field and the notes around it (the 429 note above, the network error below) are one flex
column on `--gap-stack`, and the buttons sit `--gap-stack` under them. After a refused password, a 429 or no
answer the field and its notes are scrolled into view (`block: "nearest"`, so nothing moves when they
already show; instant under reduced motion): on a short touch screen with the keyboard up the dialog is a
strip about 230px tall that scrolls inside itself. The lock screen's notice is `warn` when it asks for care
and `ok` for "Your admin password is set".

### Screens settings

[ScreensSettings](frontend/src/components/settings/categories/ScreensSettings.vue) composes the editors
under `frontend/src/components/settings/categories/screens/`: it owns which screen is open, the override
writes, the messages and the one confirm dialog; each editor takes props and writes through the `save` it is
given. Gallery: `/ui-gallery.html?section=screens` (fixed data, light and dark).

| Component | States in the gallery |
| --- | --- |
| `ScreenList` | screens, empty, long name with the removed note |
| `ScreenPairingForm` | default, only paired screens |
| `ScreenNameSection`, `ScreenPagesSection` | default; long name with an error; changed with a refusal |
| `ScreenLookSection`, `ScreenDisplaySection`, `ScreenEffectsSection`, `ScreenControlsSection` | default, changed (saved or error) |
| `ScreenPowerSection` | schedule; external, unpaired and offline; turning off; always on, sign-in needed |
| `ScreenTouchSection`, `ScreenRemoteSection`, `ScreenBehaviourSection` | default, changed or saved |
| `ScreenPairingSection` | paired, unpairing, not paired while required, needs update |
| `ScreenSoftwareSection` | update available, update failed, skips the version on offer, trusts another server's key, browser only |
| `ScreenRemoveSection`, `ScreenOverrideFooter` | default, blocked or saved |

Hover and focus are the shared blocks' own, shown in the main UI gallery.

### Pages editor

[ScreenRegionEditor](frontend/src/components/settings/shared/ScreenRegionEditor.vue) edits the page in its
selected tab, and "Put it on a page" fills a region of that page only. Region ids repeat from page to page, so
anything that finds a region names its page too. "Replace X?" names what the region on that page shows. Gallery:
`/ui-gallery.html?section=place-source` (choosing a region) and `&state=replace` (the confirm).

**Swap with…** (first in the inspector's Arrange group, absent with nothing to swap with) trades two regions of
the page: content and id move, each slot keeps its size. The menu lists every other leaf as name, a single
filtered source, then place (`Calendar · Family · top left`; the place is read from the edges a region touches,
its words wrap as one, and labels that still match are numbered). One row is in hand: the one last pointed at or
focused, so opening by tap, mouse or keyboard puts the first row in hand, and focus follows the pointer so that
Enter takes that row. It wears SelectPill's keyboard-row mark, `--row-tint` and a 2px inset `--focus-ring` ring,
over hover too (forced colours: the focus outline, or a dashed one without focus), and its region in the preview takes the
clock bar's drop-target look (`is-swap-target`: 28% `--focus` wash, solid and dashed focus edges, the size in
`--ink` clear of the dashes), so it differs from the selected region's lighter wash. A preview under 320px
(`narrow`) has cells too small for the dashed edge, so the target there is the wash and the solid edge. The menu
closes for good if a change elsewhere splits the selected region or takes the last other one. A swap into or out
of a split changes what is above Arrange, so choosing one scrolls the button back into the rail's view (instant,
`block: "nearest"`; by the choice, not by focus, which Safari does not give a tapped button). A hidden `role="status"` says what was swapped, and is emptied when the editor closes or the
page changes. `ui/Menu` items may carry an `icon` (with one, a long word breaks), and `mark-active` draws the row
in hand. No Undo: swapping the same two again puts everything back.

**Shows keeps settings.** Picking what a region already shows does nothing; another app keeps the region's view.
A change of kind starts from that kind's defaults and all sources, unless the region showed that kind while the
editor was open: then its settings come back (an app is always the one picked). Under the Shows button an
`InlineNote` (inside an always-present `role="status"`, its button level with the sentence) says **Calendar
settings were reset.** or **Calendar settings are back.** (an app goes by its own name, `Service` without one),
with a small **Undo** that puts the old content back and returns focus to the Shows button. The note goes with
another selection or page, or any other edit to the region but a resize. Its space stays, empty and hidden from
screen readers, until another region or page is selected (or the region is split), so the edit that ends the note
moves no control under the finger. What is remembered is per page and region, never saved, gone when the editor
closes, and forgotten for a region that is removed, split, rebuilt by a preset or rewritten from elsewhere.

**Preview faces** say Calendar, Photos or the app's own name, `Service` without one. The name never shrinks
away: a face with less than 2.5rem of height leaves the icon out. An app's name is one line, with an ellipsis in
a cell 5rem or wider; in a narrower cell it is clipped at the cell's edge like the kind words, so it shows at
least as much as `Service` would there, keeping its start. A face shorter than 5.5rem hides the size under 12rem
wide, and above that keeps an app's name clear of the corner that holds it (not in the phone preview, which draws
no size). Gallery `?section=region-swap` (`&state=menu`, `&state=swapped`, `&state=equal`: four regions with the
same name; `&state=reset`, `&state=back`: the Undo note; `&state=held`: its empty space; `&state=clockbar`:
a split with the clock bar on; `&state=stacked`: short stacked regions with long names; `&theme=ocean`,
`&mode=dark`).

### card-grid

[CardGrid](frontend/src/components/plugins/renderers/CardGrid.vue), gallery `renderer-gallery.html`: week with
today and an empty card, narrow cards (label over value), focused row, stale line, failure, nothing in range,
every day empty, older schema. A region's default card size (medium) sets no `--card-min`, so the plugin's
`auto-fit-<px>` decides the columns; the other sizes replace it. The stale line is worded by `stale_text` and
its lamp sits on the first line. A day name steps down in a narrow card rather than breaking. A failure is one
plain statement, never a stand-in card. Labels are sentence case here; other
renderers keep tracked capitals. Rows are one 44px target with an inset focus ring, and cards never stretch to
fill the region.

### Clock bar

| Component | Gallery | States |
| --- | --- | --- |
| `StatusRenderer` row | `renderer-gallery.html` statusbar strips | normal, warning/error, crowded (tiles dropped), short whole value kept |
| `ClockBarChip` / `ClockBarPart` | `ui-gallery.html?section=clock-bar&editable=1` (dragging and the inspector: e2e specs) | resting, selected, focus-visible, left out (no box) |
| `ClockBarHorizontal` / `ClockBarVertical` | `ui-gallery.html?section=clock-bar&bar=left\|right\|between\|top\|bottom` | four wide tiles (side bar capped), large clock (date wraps; `&with=center\|right`: beside the tiles), Marquee at 1.15, scale 0.9, light and dark |
| `ClockBarTileList` | `ui-gallery.html?section=clock-bar&bar=left&tiles=6&wall=1` (`&state=scrolled\|focus`, `&empty=first\|last`, `&editable=1`) | overflowing at the 480px wall height: resting ("+N more"), scrolled to the end, focused, a first or last tile without data, as the editor draws it; everything fits (no sign) without `wall=1` |
| `ClockBarEditor` | none (e2e specs) | horizontal/vertical, landscape/portrait, "Left out" chips: doesn't fit, shows n of m, hidden on narrow screens |
| `ClockBarOverview` | none (e2e specs) | mini preview, with a note when it leaves a tile out |
| `PluginStatusbarItems` | none (unit specs) | loading, retry, running, all tiles left out |

### Theme editor

| Component | Gallery (`ui-gallery.html?section=theme-editor`) | States |
| --- | --- | --- |
| `ThemeEditorDialog` | (default), `&state=faint`, `in-use`, `elsewhere`, `saving`, `error` | easy to read, too faint (Save held), in use here (no plain Save), another screen's (Use on it, no trial), saving, refused |
| `ThemePreview`, `ThemeActions`, `ThemeCardActions` | `&state=parts` | three corner presets; picker footer; under a made-here and an installed card |
| `ThemeFileDialog` | `&state=file` | name already here |
| `KeepLookBar` | `&state=keep` | counting down |

Only the preview takes the new colours while editing. Verdicts are words ("Easy to read", "Too faint"), never
ratios. Any theme applied to the screen this device shows (made, changed or picked) is tried for 15 s before
anything is written; Enter keeps, any other key goes back. For another screen there is no trial, and the button
says "Use on {screen}". The picker lists themes first; their actions sit under their cards
(on a short screen beside them, see the theme picker under Calendar and shared blocks). Closing returns focus
to the picker's button. Text is checked on cards, page and Controls.

### Photo slideshow

`PhotoSlideshow` (`frontend/src/components/PhotoSlideshow.vue`), gallery
`/ui-gallery.html?section=photo-slideshow&state=playing|paused|focus|hidden|fullscreen|frame|dimmed|corner`. Pause sits
between Previous and Next; its name and glyph say what a press does ("Pause slideshow" / "Play slideshow") and
it takes the `IconButton` active state while paused. A "Paused" chip sits bottom left on the photo, so a wall
with its controls hidden still says so: `--on-scrim` on 80% `--scrim-solid` (at least 12:1 over any photo),
`--radius-round`, outside the region's panel so that a dimmed region fades the photo but not the chip, in a
polite live region, with no motion. It stands above the show-controls corner when that is shown bottom left.
Fullscreen fills the dashboard's view cell, so no clock bar covers its buttons, and with the bar at the bottom
it also covers the gap above the bar; Pause sits beside Close; the
photo frame shows the chip only, since any tap or key wakes it. Pause is one in-memory flag for every
slideshow on the screen: Previous and Next keep it, only Play or a reload ends it, and no timer advances a
paused photo. The key is Space wherever the saved map leaves it free. The photo's stacking is isolated, so a
photo that fills the region never paints over the header or the fullscreen buttons.

## Principles

### Plugin renderers

1. **The region decides.** A renderer reads its own box (a container query), never the viewport.
2. **One bold move.** In spotlight it is the hero's name in the display face; everything else is quiet.
3. **No text on photos.** Nothing to lose under a scrim or in forced colours.
4. **A failure is one plain sentence.** The reason lives in Settings, never on the wall.

### Everywhere

1. Roles, not sizes: components use semantic tokens; raw scales live in `theme.css`.
2. One component per job; extend `components/ui/` rather than restyling a control in feature code.
3. Orange means "act here", "selected" or "focused"; never decoration.
4. The wall is read from across the room: dense calendar chrome, but every focus state must remain visible.
5. The goal is every rule checked by a test, not by memory.

### Clock bar

1. **Read from the wall.** A value is data only if it can be read; a fragment or a lone ellipsis is noise.
2. **Give way in order.** Names truncate before values; a value that would fall below about four characters
   takes its whole tile and divider with it.
3. **A short whole value wins.** "Yr 2°" keeps its value whole in a crowded bar and is the last to go.
4. **The editor tells the truth.** The preview is the real bar with the real bar's room: chip frames are
   outlines that take no width, and a preview of a narrow screen applies the phone rule. What it leaves out
   is named directly above it, never left as an empty chip.
5. **One bold move per surface.** The clock bar's data is the event; chrome stays quiet.

- 2026-12-23 — CLV-634 (calvin-mki7): status lines share `StatusRegion`. Rule: the region stays mounted,
  its text comes and goes.

## Quality floor, added

Works at 390px with no horizontal scroll, at 1280px, and on the 800×480 kiosk. Visible keyboard focus on
every control; focus rings stay inside clipping boundaries. Reduced motion honoured; forced-colors mode
keeps a visible outline. Contrast ≥ 4.5:1 for text and ≥ 3:1 for UI parts, in light and dark. Touch targets
are 44 px in the clock bar editor's left-out chips, shelf chips and rail; chips inside its preview bar are as
small as the scaled bar draws them.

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
Shots are 390 and 1280 px, light and dark. The clock bar's dashboard and editor need a login, so their e2e
specs mock every API route.

## Decisions

- 2026-11-04 — Clock bar editor spec: one resolved design, real bar components in the preview.
- 2026-11-08 — Names truncate before values across tiles (calvin-r7lb).
- 2026-11-30 — CLV-512: the calendar event chip's focus ring is an inset `--focus-ring` outline at
  `outline-offset: -2px` over a 2px inset `--on-event` separator, so the ring never sits directly on the
  event fill (where several colours are below 3:1) and the day cell's clipping boundary cannot cut it.
- 2026-11-30 — The UI gallery follows `prefers-color-scheme` when no `?theme`/`?mode` query is given, so
  design-shots' light and dark passes show both modes.
- 2026-12-01 — A value cut below ~4 characters drops its whole tile and divider; a short whole value is
  protected; the editor lists dropped tiles as dimmed "Doesn't fit at this size" chips (CLV-514).
- 2026-12-01 — One fit pass per bar with a fixed drop order replaces per-tile drops. The editor's list moved
  above the preview and also names partly shown tiles and parts hidden on narrow screens. In-preview chip
  frames became outlines, and portrait previews apply the live phone rule (CLV-514).
- 2026-12-01 — The floor counts four characters before the ellipsis. The preview scales by transform. The
  side bar is capped at its container's width. The phone left-out list is one line under the sheet's stack,
  and a re-shown part returns to its old place (CLV-514).
- 2026-12-01 — CLV-512 review: a focused chip clears its endcap margins and hover transform so the ring
  stays inside the cell at every width; forced colours thicken the outline (4px) instead of recolouring
  only; gallery fixtures include the real single-day start+end flags and a focused multi-day state.
- 2026-12-01 — CLV-512 review 2: endcaps stay 1px dashed at rest; focus or selection makes every side
  2px solid and takes 1px back from the inline padding on the sides that grew, so rest, selected and
  focused + selected keep the same text box and none rewrap. Phone chips keep develop's inline padding
  and get a 2px block-padding floor to clear the 4px forced-colours band at 390 and 800×480. That floor
  is an intentional exception at rare portrait sizes (320×568, 360×590: about +2.4px height per chip);
  at 390×844 it is within 0.12px of develop with no wrap change.
- 2026-12-03 — The renderer gallery follows the phone rule (one column, 16px page gutter); its statusbar
  strip wraps (clock first, then its status cells) and stays inside both gutters down to 320px, while the
  260px crowded-bar fixture stays one line (CLV-517).
- 2026-12-03 — CLV-515: the event panel fits its room. `min-width`/`max-width` are
  `min(400px|460px, calc(100% - 2 * var(--gap-4)))`, so a 390px phone keeps a 16px inset on both
  sides (the close button stays on screen) and the 400–460px range holds on wider screens. Title,
  location and description use `overflow-wrap: anywhere`, so a meeting link cannot push the body
  sideways. The gallery draws the real panel in a 390px stage and, above 600px, in a full-row
  stage (400px for short content, 460px for long content).
- 2026-12-04 — CLV-521: a sign-in that answers OK is confirmed with a server status read. If the
  server cannot read the new session, the success toast is never shown and one persistent
  error-toned rail message says so, in `--err` with no new token. A later admin 401 can still be an
  expired or revoked session, so it opens the normal sign-in prompt, and a retry after the error
  does too: an admin action is never answered with nothing. The person is told to open Calvin at
  its own address and allow cookies for it.
- 2026-12-04 — CLV-526: nothing shows as signed in until that status read has answered. The lock
  screen, first-run setup and the sign-in dialog stay as they are, with the button busy ("Signing
  in…", "Setting password…"), so no unlocked section mounts on an unconfirmed session and a lost
  cookie never raises a second sign-in prompt. An unanswered status read is retried once with
  longer to answer (20 s). If that fails too, nothing is shown as signed in: the lock screen or
  dialog stays with the existing "Couldn't reach Calvin" note, and first-run setup moves on to the
  sign-in card, because the password has been set.
- 2026-12-04 — CLV-519: a focused week/day chip at the edge of a clipped day cell is scrolled fully
  into the list. The browser's focus scroll stops on a whole pixel and the list's rounded scroll
  height leaves up to 2px of the chip (and its inset ring) under the clip, so the list keeps 2px of
  bottom slack and `CalendarView` corrects the residual after focus. The gallery adds a focused last
  chip at the bottom of an overflowing cell.
- 2026-12-04 — CLV-530: the calendar chip's continuation text no longer sits under an `opacity:
  0.9`; that dimmed the chip ink to 4.11:1 on `--event-4` at 9.6px. The text now uses the full ink
  on every shipped `--event-N` (the palette test pins each to 4.5:1), and the gallery a11y spec
  audits the chip section with `color-contrast` enabled at 390 and 800×480 in both themes.
- 2026-12-04 — CLV-530 review: hovering a chip no longer fades it (`opacity: 0.9` gave 3.92:1 on
  `--event-4`); the lift alone shows hover. `--on-event-ink-dark` went from `#10151a` to `#000000`,
  because "More colours" red and teal reached only 4.34 and 4.25 with either ink; changing the ink
  rather than the two swatches also covers custom and already saved colours. `eventInk.spec.js` pins
  every swatch, every `--event-N` and a sweep of the colour cube to 4.5:1.
- 2026-12-04 — CLV-519 review: the scroll correction applies to `:focus-visible` chips only, so a tap
  or click moves nothing. With effects full, easing border width, padding and
  margin rewraps long titles mid-transition and pushed the focused chip back under the clip, so
  `CalendarView` corrects the scroll again on `transitionend`.
- 2026-12-04 — The calendar header measures its width once at mount, before the first paint, and later
  widths from its `ResizeObserver` apply on the next frame. The view selector is held only while the header
  has no width, so no frame shows a header without it or with the wrong one (CLV-524, calvin-4cwc).
- 2026-12-04 — CLV-529: the Screens category's inline editors are components under
  `settings/categories/screens/`, with no visual change; their gallery is `/ui-gallery.html?section=screens`.
- 2026-12-05 — CLV-531: the selected calendar chip's 3px outer halo is gone, because the day cell
  clipped it. Selection is now inside the chip, the reverse of focus (band outside, ring inside),
  with a local `--select-ring` darkened from `--focus` so it keeps 3:1 against a white or black
  band. A selected chip also drops its endcap margins and hover lift, and forced colours, which
  drops box shadows, draws a `Highlight` line so selected differs from unselected.
- 2026-12-05 — CLV-531 review: in forced colours selection can no longer share the outline with focus
  (focus covered it, so the chip just opened showed no selection). It is a dashed `::after` line that
  stays inside the 4px the text already clears, so nothing rewraps; on a focused chip its dashes are
  `Canvas` over the `Highlight` band.
- 2026-12-06 — CLV-532: month-view ribbons and timed rows take the chip's pattern: focus and selection are
  painted inside the row (`.calendar-weeks` and the day's list clip), they read apart at rest, focused,
  selected and both, and forced colours gets a 4px `Highlight` focus outline and a 2px dashed selection
  line (dashes mean nothing else on a ribbon, whose "continues" is a chevron). A ribbon borrows 2px above
  and below from the strip's gaps while focused or selected instead of growing its lane; a timed row's
  inline padding is 0.3rem at rest.
- 2026-12-07 — CLV-532 review: a ribbon borrows 2px, not 3px, and the strip's bottom padding is 2px. Rule:
  a state that grows a row borrows no more than the room beside it.
- 2026-12-06 — CLV-535 (calvin-fk7q): sign-in polish, no new token or component. After any answer to a
  sign-in (a lost cookie, an unanswered status read) the lock screen, first-run setup and the dashboard
  dialog put keyboard focus back on the password, unless a handler already chose a field or the device is
  touch (a keyboard would pop up unasked); the field is disabled while the request is out, which drops focus
  to the page. The cookie-loss rail message is one message: a repeat replaces it and a confirmed sign-in
  dismisses it. First-run setup whose status read goes unanswered says "Your admin password is set. Sign in
  with it once Calvin answers." in the card's notice. During the slower retry of that read the button and
  the polite live region say "Still waiting for Calvin…"; the live region is visually hidden (lock screen and
  dialog), so the button carries the visible state and nothing shifts.
- 2026-12-06 — CLV-534: the selected calendar view segment showed no label in forced colours (Chromium
  paints a Canvas plate behind text on any non-Canvas fill, and `Highlight` is translucent there). The
  segment is now `forced-color-adjust: none` with `SelectedItem` / `SelectedItemText` and a `Highlight`
  focus outline. Rule: a forced-colours fill that carries text is drawn as an opaque system pair with
  the adjustment off, never `Highlight` with auto adjustment.
- 2026-12-07 — CLV-540: a new built-in kind `spotlight` (a hero plus a list), laid out by a size
  container on the renderer itself (≥ 44rem two columns 5 : 6; < 26rem tall drops second lines and
  makes the photo 2:1; < 22rem wide stacks the day over its line). Its empty and failure keys are
  its own at this commit; card-grid adopts the same names in CLV-539 (PR #443). A plugin can offer it beside card-grid as a display variant chosen per
  instance, and its photo goes through Calvin's cached image route.
- 2026-12-07 — CLV-540 review: spotlight's hero is bounded by its region (the photo shrinks first,
  the name clamps to three lines); a short stacked region (< 30rem) gets a small 3:1 photo, a 1.3em
  two-line name and no second lines, and loses the photo under 22rem; the hero's ring is inset with
  `--gap-1` of room; the rows sit in their own box so the no-pointer clamp keeps whole rows. Rule: a
  renderer that clips must bound every block by the region's height, not only the list.
- 2026-12-07 — CLV-539 (calvin-phkx): card-grid gained failure, stale and empty states, aligned 44px rows, a
  day title with a date, and a today mark through the new `--today-edge` / `--today-tint` tokens, which the
  calendar uses too with no visual change. Container queries are written `max-width`, since range syntax needs
  a newer WebKit than the oldest kiosk's.
- 2026-12-07 — CLV-539 review (owner): the month view's today cell takes `--today-tint` (a small calendar
  visual change), and card size medium defers to the plugin's columns. Of the card-grid plugins, Mealie
  (`auto-fit-220`) and system-monitor (2 columns) draw the same columns as before. All card-grid lines are set
  in `--font-ui`.
- 2026-12-07 — calvin-dugi.1 (CLV-541): theme_api 3 lets a theme pick a font pairing, a text scale
  (0.9–1.15) and a corner preset (Sharp, Soft, Round). Rule: the scale multiplies every screen's own
  text size through `--theme-text-scale` and never replaces it; control heights stay the screen's.
  Corners are a set of the three radius roles, each within the 800×480 and clock bar fit limits
  (`cornerPresets.spec.js`). Font precedence: the screen's own Font, then the theme's, then the
  household's. A theme_api 2 theme keeps today's font, scale 1 and today's corners.
- 2026-12-07 — calvin-dugi.1 review: corner presets reach every surface (new derived roles
  `--radius-inset/-field/-field-inset`, no primitive radius in components); the clock bar's sizes take
  the text scale (owner: it multiplies each screen's own size settings, the clock bar's included); a
  screen's own Font wins even when it equals the household's; the Font row notes a theme's font; the
  calendar title wraps between words (at most two lines) instead of losing its year. Rule: a size or
  radius a theme may change is read through a role or `--theme-text-scale`, never a fixed primitive.
- 2026-12-07 — CLV-543 (calvin-uodz, calvin-vm3n): the Settings Font row shows the saved household Font on the
  Default screen and on a screen that follows it. The gallery's theme-shape section controls take the panel
  inset. Rule: loose controls in a settings panel are inset by `--panel-pad-y/x`, never flush with its border.
- 2026-12-07 — CLV-542: a spotlight photo that fails to load is tried again after every successful
  poll, and the hero stays type only until the retried photo has loaded, so nothing jumps while it
  tries. No visual state is new.
- 2026-12-08 — CLV-546: public holidays. New component token `--holiday-ink`; a holiday is a red number
  and name on the weekend tint, replacing the unused red cell wash. A today cell keeps its own tint on a
  weekend or holiday in every view.
- 2026-12-08 — CLV-546 review: holiday names never split inside a word; the phone week strip hides them
  like the phone month; the day header stays one row; days off by custom (`de_facto`: Sweden, Zurich) are
  marked.
- 2026-12-08 — CLV-548: the day view's holiday name moves from the date header to the day column header,
  so it is readable on the wall and no header grows. The settings row says "holidays and customary days
  off".
- 2026-12-08 — CLV-547 (calvin-dugi.2): the theme editor. Colours are edited by role, light and dark side by
  side; "Save and try here" shows the look on this screen and writes nothing until Keep. No new tokens;
  `ColourField` compact gained `triggerText` (the editor shows the colour code).
- 2026-12-08 — CLV-547 review round: text must also reach 4.5:1 on Controls (`bg-2`); the trial covers picked
  themes; on a phone each role's name sits above its Light and Dark codes.
- 2026-12-08 — CLV-549: a `Popover` scrolls its initial focus target into view inside the panel, so focus is
  never below the fold (the theme picker opens on the theme in use).
- 2026-12-08 — CLV-552: plugin cards and catalog rows say the required Calvin version in one `InlineNote`; no new token or component.
- 2026-12-09 — CLV-562: a narrow month cell (the 800×480 wall) puts the holiday name under the day number.
  Events outrank the name: with timed events it keeps to one line. The phone day view's name uses
  `--text-dense`.
- 2026-12-09 — CLV-561 (calvin-azop): a Content source whose plugin can't start shows no switch and says so,
  instead of a switch that reads on. Rule: a control never shows a saved setting as what is happening when it
  is not.
- 2026-12-09 — CLV-563 (calvin-9gjp): a floating list never opens under the on-screen keyboard, and typing on
  that keyboard is typing in the list's search field.
- 2026-12-09 — CLV-564 (calvin-jua6): a busy wall month cell shows one readable title and its "+N more". The
  count moved from under the list to the day number's line (`MonthMoreCount`), and a timed row in a cell under
  ~104px (container `mv-timed`) drops its time. Rule: a month cell's count never takes list height.
- 2026-12-09 — CLV-565 (calvin-49ev): a month cell's Auto density shows every row it has room for, not one. The
  list (`.mv-timed`) fills what the header leaves (`flex: 1 1 0`) and the smallest non-holiday cell's height,
  over the chip's height plus the list gap, sets the count for the whole grid, so a week's rows are even and
  "+N more" is what was cut. Rule: measure the room for content, never the content's own box.
- 2026-12-09 — CLV-569 (calvin-9gjp.1): after Hide, the open list reserves the floating Keyboard button's
  space as its bottom inset (`oskHeight`), and a tap on that button is keyboard input, not an outside click.
  Chosen over hiding or moving the button: it is the only way back to the keyboard, so it stays put and the
  list gives way. Rule: a floating control never covers an open list.
- 2026-12-09 — CLV-566 (calvin-fi4p): a month cell whose header wraps (a "+N more" under the number) leaves a list
  of 16px (14px with today's border), shorter than the 24px row, so the row's bottom and today's title were
  clipped. The list is now a size container (`mv-timed`, height too) and a row in a list under 24px gives up its
  min height, border and padding. Chosen over trimming wall padding because it holds for any font or width, and
  the 24px touch row stays wherever there is room. Auto density now measures every day cell, holidays included
  (a holiday header's extra height overran the last row by 1–2px; a month of only holidays measured nothing).
- 2026-12-09 — CLV-566 review fixes: the squeezed row (list under 24px) fills the list (`height: 100cqh`) and
  uses line-height 1.2, not 1, because `.timed-title` clips its overflow and cut g/j/p/q/y; its focus ring is 1px
  at offset -1px (forced colours: 1px plus a Highlight inline-start border) since a 2–4px ring covered the title.
  Gallery "Wall cell" entries stand in for an 800x480 cell (76x58, list 26.4px); only the narrow entries (plus a
  focused and a today-focused one, list 14.5px) show the squeezed row. The density e2e asserts on those fixed
  cells, so it fails before the fix on any font.
- 2026-12-09 — CLV-570 (calvin-5f30): a month day's "+N more" is a button that opens that day's list
  (`DayEventsSheet`, in the shared `Dialog`). The existing day view was not reused: picking it would rewrite the
  region's saved view mode (and every screen showing it) for a peek. The 24×24 hit area is a pseudo-element, never a
  taller line, so PR #458/#460 density is unchanged. A control that needs Enter or Space for itself opts out of
  `KeyboardHandler` and the calendar's key handler with `data-native-activation`.
- 2026-12-09 — CLV-570 review: a dialog rendered inside a dashboard region is trapped in the region's stacking
  context, under the clock bar, whatever its `z-index`. The day list raises the boxes around it while open
  (`#app :has(.day-sheet__list)`) and does not teleport, so it still turns with a flipped panel and hides with its
  screen. A dialog with a long list sets `scrollBody`, so its title and close control never scroll away.
  A pseudo-element hit area is placed without a `transform`: WebKit did not hit a translated one below its header.
- 2026-12-09 — calvin-eo7n: a SelectPill's keyboard and chosen rows were `--bg-2`, invisible in light Calvin and in
  forced colours. New derived token `--row-tint`; ring for the keyboard row, bar for the chosen row, system colours
  in forced colours.
- 2026-12-09 — calvin-eo7n review 1: the chosen row's label sat on Chromium's Canvas plate in forced colours, a
  blank box on the `Highlight` fill. The row now opts out of the adjustment; the a11y spec reads its pixels.
- 2026-12-10 — CLV-574 (calvin-p862): typing on the on-screen keyboard is never a tap outside a floating
  surface. `SelectPill` and `Popover` share one test for it.
- 2026-12-10 — calvin-w3v5: all-day events drew a day early west of UTC (and a one-day event read as a two-day
  range east of it), because the API's UTC-midnight dates were read with local getters. Rule: an all-day date is a
  calendar date; read it with `utils/eventDays.js`, never `new Date(start).getDate()`. Same for a bare
  `YYYY-MM-DD` in a plugin's `date_format`.
- 2026-12-10 — calvin-efyr.1: the weather forecast labelled each day a day early west of UTC. A plugin's bare
  `YYYY-MM-DD` in any renderer goes through `parseDateValue` (`utils/eventDays.js`).
- 2026-12-10 — CLV-579 (calvin-qzki): a floating panel keeps its focused field whole when the keyboard shrinks
  it, and no Keyboard button outlives its field.
- 2026-12-10 — calvin-ohmr: the gallery's `wall-holiday` and `wall-holiday-long` entries are the real 800x480
  holiday cell (no bottom padding, list 27.8px, 24px row); they had been squeezing a row the wall does not.
  The gallery's wall cells keep the name at phone width, where `HolidayName` would drop it, and holiday numbers
  are in `--holiday-ink` at the title weight, as on the wall.
  Rule: a descender guard measures the title's line height against its font size (at least 1.15), since a
  clipped line's box and scroll heights are equal.
- 2026-12-10: the day list's header gets a hairline only while scrolled; the sheet raises its region with a data attribute,
  not an app-wide `:has()`; the phone's "+N more" hit area reaches up so it never overlaps the first row (calvin-ao9m).
- 2026-12-10 — calvin-fy80: only the keyboard row and the chosen row carry `--row-tint`. Hover is a 6% `--ink`
  wash over `--bg-1` (the page colour `--bg-0` was peach and stronger than the tint in Sunset light) and does
  not move the keyboard row, so Enter still picks the ringed row. The list sets `--font-ui` itself, and
  the theme editor's scoped preview re-derives `--row-tint`.
- 2026-12-11 — CLV-584 (calvin-3geo): the floating Keyboard button moves to the bottom left when at the right
  it would cover an open list's or popover's trigger. Chosen over scrolling the trigger clear, which cannot work
  for a row at the end of its scroll or fixed to the bottom, and would move content under a finger. An open
  list keeps its upward side while it fits, and ignores `<body>` changes that are not the keyboard's.
- 2026-12-11 — CLV-584 (calvin-3geo): the Keyboard button no longer moves to the bottom left, where it covered
  the row's label. It lifts above the open list's whole row instead.
- 2026-12-11 — CLV-586 (calvin-qnfn): forced colours turned the hover wash into the panel's own `Canvas`, so a
  hovered `SelectPill` row showed nothing. It now has a 1px dashed outline, weaker than the keyboard row's 2px solid.
- 2026-12-11 — CLV-587 (calvin-osbe): the lifted Keyboard button cut the row above's chips in two. Climbing
  clear of every control took the open list's room, so it never lifts past the trigger's row. It takes the
  bottom left corner when a control is where it would be (this may cover label text, the row's own included),
  and otherwise stays and may sit on a control. With nothing open it does not move.
- 2026-12-11 — calvin-efyr: a month ribbon's title wins over its duration tag; the tag shows only beside a whole
  title (a phone's one-day ribbon read "all da" with no title). The ribbon band is capped so every week keeps its
  header and one event row; ribbons past the cap count in the day's "+N more" (on the 800x480 wall six all-day
  events on one date stacked six lanes and pushed the timed rows out). Rule: a month cell's ribbons, like its
  timed rows, show what fits and count the rest.
- 2026-12-11 — calvin-efyr review fixes: the cap may be 0. With a ribbon in every week (a weekly all-day event)
  the wall's one-lane bands left 4px timed rows ("Uentist"); now the bands fold into "+N more" when even one lane
  per week leaves no row, rather than counting the squeezed timed rows, because a band takes its height from
  every day of its week while a folded ribbon costs only its own days. No timed row is drawn under its title's em
  (about 11.5px on the wall; WebKit's bordered today list, about 14px, sits just under one 1.2 line); a list too short for that shows none and counts them. "+N more" names the all-day events it hides
  ("5 more events, 4 all day"). Its 24px hit area is the existing `::after` (calvin-5f30), now also tested on a
  day whose count holds a folded ribbon. A month with no timed event keeps no row's room, so its bands stay.
- 2026-12-22 — CLV-597 (calvin-dvj6, calvin-0wme): the month's height is budgeted per week and per day, replacing
  the one row count and one lane cap for all weeks above. One short cell (today, whose edge made its "+N more"
  wrap) had folded every timed row of the wall's month, and one all-day event in each week had folded every
  ribbon. The owner chose: every week keeps a ribbon line, and "+N more" is only for what does not fit. Timed
  rows give way before the last ribbon line does, in the current week last. The least row is again its 1.2
  line, not its em, so no descender is cut. Rule: a cell's shortage is its own; never size the month by its
  smallest cell.
- 2026-12-22 — CLV-597 design review: the month's rows no longer depend on when the browser reports a resize. A day
  was cut by its list from before the plan that made room for it, so WebKit could paint, and at a high pixel ratio
  keep, a month with every timed event in "+N more". Rule: a resize only says "look again"; the sizes are read from
  the page the plan is on, and nothing half-fitted is painted. A holiday whose events are all in its "+N more" keeps
  its name to one line, as one with a drawn row does. In a wall cell the count's focus ring sits on its text.
- 2026-12-22 — CLV-597 review 2 (calvin-rger, calvin-6yyl): in a half-width region of the 800x480 wall a quiet
  month could end as "+1" on every day, because a count's line under the number was charged to the week on top of
  the row it replaces. Rule: a count never costs a week the row it replaces. A holiday's name gives up its second
  line only on a day with timed events, drawn or counted; a count of folded all-day events alone leaves it.
- 2026-12-22 — CLV-614 (calvin-twpa): "Put it on a page" changes the page in view only, and "Replace X?" names that
  page's content. The confirm keeps the page it asked about if a save elsewhere switches pages under it.
- 2026-12-19 — CLV-591 (calvin-bi4f, calvin-ossw, calvin-30qn): the sign-in dialog pads its own bottom with
  `--gap-5` (the fault is in how it uses `Dialog`, not in `Dialog`, whose other users with no `actions` footer, the day sheet, the handoff overlay and the full editors, set their own bottom space); the
  lock screen's "password is set" notice is `ok`, not `warn`; a Web pages & apps placement line spaces its words
  with `--gap-tight` and its page link wraps inside the row; the dialog's field, notes and buttons share
  `--gap-stack` and the answer is scrolled into view above the keyboard; the gallery gained the `auth` and `services-tab` sections, and its `SettingsSection`s
  take unique ids.
- 2026-12-22 — CLV-602 (calvin-5dg7, calvin-pirb): `Dialog` closes on an outside click only when the press
  began outside; a wrapped page link keeps the `--touch-target` width and breaks a long word; the "Where …
  show" rows wrap.
- 2026-12-22 — CLV-596 (calvin-p2g5): the side clock bar is capped at `min(40%, 18rem)`; its tiles stack, wrap
  and scroll instead of being cut or dropped. This replaces CLV-514's give-way rule for the side bar. While they
  do not all fit the list says "+N more", rests on whole rows and takes Up and Down when focused; tiles are
  grouped by space, not by a line.
- 2026-12-22 — CLV-596 (calvin-n12y): on a narrow top or bottom bar the date drops under the time.
- 2026-12-23 — CLV-596 review (calvin-55o2, calvin-hgfd, calvin-vk2g): the date wraps in any zone, once every tile
  is out and the bar still runs over; this replaces "only a Centre zone without tiles". A tile that draws nothing
  has no slot and is not counted, the list ends on a row's start, "+N more" is `--text-caption`, and only a
  keyboard focuses the list. Rule: an untouched list never moves; a control that takes keys shows its focus.
- 2026-12-19 — CLV-590 (calvin-qecq): the theme picker opened upward over the top bar's Done at 1280, and showed one
  theme at a time on the 800×480 wall. `Popover` takes `clear-of` (a selector) and keeps an upward panel below that
  element; on a short screen the picker lists compact rows (at least 44px, about 55px measured, actions on the row; usually 2–3 whole themes in a 210px panel at 800×480). AdminOverflow no longer passes `role="menu"` to
  `Popover` (its validator rejects it, and the `Menu` inside is already the one named menu): the panel has no role.
- 2026-12-22 — CLV-601 (calvin-rxr3): on short screens a theme's name wraps to two lines instead of being cut to one,
  and where the picker is narrower than 35rem the theme's actions go under it, so names that differ only at the end
  stay apart. The selected mark moved to the preview's corner.
- 2026-12-22 — CLV-601 (calvin-rxr3): WebKit draws the names and actions wider than Chromium, which cut the longest
  names at 115% text. The short-screen picker is 38rem (was 34rem), and below 20rem the preview sits above the name.
- 2026-12-22 — CLV-601 (calvin-rxr3, calvin-gbca, calvin-o08x): no floating list or panel passes the screen's edge; where
  neither side has room it covers its trigger. The compact theme preview keeps the accent and a status dot, hover no
  longer looks like selection, and a theme that needs an update dims its preview and name, never the reason.
- 2026-12-22 — CLV-626 (calvin-hx4a): a share link whose folder can't be found says so in a `warn` `InlineNote` inside its
  card, with the ways out and Check again. The server words it for the row and for a refused new link's Folder field.
  Rule: a button that asks again always answers, and never answers "found" on a reply that may not have looked.
- 2026-12-22 — CLV-625 (calvin-b9vq): the slideshow can be paused (button, chip, Space). No new token. Space
  on a focused button presses that button whatever the keyboard map says.
- 2026-12-22 — CLV-627 (calvin-ut6x): in light themes field borders and the off switch track are 60% `--ink`
  over `--bg-1` (owner's pick from the CLV-621 mocks), through the new `--field-border*` and `--field-halo`
  tokens; `--line` and dark themes are unchanged. Rule: a field's boundary reads `--field-border`, never
  `--line`.
- 2026-12-23 — CLV-627 review: a row that is off dims its lead and body text, not the row, so its switch keeps
  3:1 (a whole-row or whole-card fade took it under). A field in error keeps its red border on hover and
  focus. A gallery holds a state only as the component draws it.
- 2026-12-23 — CLV-632 (calvin-ycu0, calvin-ljml, calvin-ibd0): off means a faded lead and a 70% name, never faded
  information (new token `--off-dim`, replacing the row's 50% and the plugin card's 72%); a selected `ListRow`
  tint is 10%, was 16%; Calvin light `--ok` and `--warn`, and Ocean light `--ink-2`, `--warn` and `--warn-ink`,
  moved the least that passes. Rule: dim a name, not what it says, and measure a faded colour composited.
- 2026-12-23 — CLV-632 review: a dimmed tab takes a glyph and `--ink-3` instead of a 70% name, which was no
  step down from an ordinary tab's `--ink-2`; the "+N more" button under week and rolling days lost its 0.8
  opacity (3.6:1 at worst); a selected `ListRow` keeps its tint under a pointer. Rule: a state shown by
  quieter ink must be quieter than its neighbours, and needs a mark besides.
- 2026-12-23 — CLV-630 (calvin-7at6.1): Swap with… ships before dragging (owner). `ui/Menu` gained an optional
  item icon and an `active` event; the preview's swap target reuses the drop-target look. Rule: a place in words
  comes from the edges a region touches, never its centre.
- 2026-12-23 — CLV-630 review: the preview never marks a region without the menu marking its row, so one state in
  `ui/Menu` drives both (`mark-active`, opt-in; other menus look as before). Rule: a highlight elsewhere on screen
  is matched by a visible mark on the control that causes it, on touch too.
- 2026-12-23 — CLV-615 (calvin-h4ll, calvin-e9nj, calvin-2f5t): Settings explains a failed kiosk update in its own
  words and never shows the text a screen reported; an unknown reason gets a neutral sentence. A screen that skips
  the version on offer, or trusts another server's key, has no Update and is left out of Update all; the list says
  how many and why. A command inside that note
  (`KioskUpdateProblem`) stands on its own line in `--font-data`. Rule: text that a device
  reports picks a sentence, it is never the sentence.
- 2026-12-22 — CLV-594 (calvin-b898): the phone week view gives its side padding to the chip text so common
  words stay whole; an over-long word breaks rather than being cut.
- 2026-12-22 — CLV-594 (calvin-b898): chip focus no longer eases padding or border width.
- 2026-12-22 — CLV-594 (calvin-b898) review: a chip's text starts 3px in on every side in narrow week
  columns, endcap sides included, and the narrow spacing applies only to columns up to 4.5rem.
- 2026-12-23 — CLV-635: `color-scheme` follows Calvin's mode, so time pickers, selects and checkboxes are dark on
  a dark screen; iframes and web components keep `normal`. Rule: never give embedded content a scheme it did not
  ask for.
- 2026-12-23 — CLV-636 (calvin-7at6.2): changing Shows offers Undo in a note, not a confirm; old settings are
  remembered until the editor closes (owner). Rule: what an editor remembers about a region is dropped as soon as
  its id could mean another region.
- 2026-12-23 — CLV-636 (calvin-7at6.4, calvin-7at6.5): the Menu row in hand takes the keyboard row's ring, not the
  chosen row's bar, and focus follows the pointer there, so one row carries focus, mark and preview.
- 2026-12-23 — CLV-638 (calvin-zvwd, calvin-b1ma, calvin-m9vu): one way for every refused create (above).
  `SettingRow`'s stacked and flush rules reach only the row's own parts, since a form inside a stacked row has
  rows of its own, padded `--gap-2` above and below. `InlineNote` breaks a word with no spaces. The keyboard scrolls inside the pane it is in,
  not under the bar above it, and brings a field's error with it. Rule: a reply that did not look, whichever
  request brought it, neither ticks nor clears a warning. A message is said once: by the focus that reads it, or
  by a live region where focus does not move.
- 2026-12-23 — CLV-639 (calvin-tcml): a month too low for a ribbon line in every week folds as few weeks' ribbons as
  the height needs, the current week last; before, the first missing pixel folded them all. A holiday's name is
  never sliced by the cell's edge (a long one still ends in "…"): none in a cell under 3rem, and a tight week gets room for the part under the header where
  the spare height would not hold it, so a month that showed it whole does not move. Rows and ribbons come first: where they leave too little, that week draws no name.
- 2026-12-23 — CLV-639 (calvin-96bx, calvin-zv6c, calvin-p8jt): the week strip's spacing follows its own columns, not
  the phone rule, and one decision drives gap, cell and chip padding; a continued title is no longer cut at 15
  characters. Rule: a region is spaced for its own width; never gate a narrow layout on the screen.
- 2026-12-23 — CLV-639 review: a week strip in rows of seven sizes its rows by what they hold and counts what a day hides
  in the month's "+N more"; its equal rows hid today's appointments with no sign of them. Rule: a new layout that can hide an
  event says how many it hides (a strip in one row does not yet).
