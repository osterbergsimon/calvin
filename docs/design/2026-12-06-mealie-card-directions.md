# Mealie card: design directions (calvin-glgq)

Status: directions for the owner to pick. Nothing here is decided. No app or plugin code changed.
Mocks: [mocks/mealie-card/index.html](mocks/mealie-card/index.html), an overview of every frame. One frame
is [mocks/mealie-card/card.html](mocks/mealie-card/card.html)`?dir=current|a|b|c&state=week|empty|error|stale|noimage&layout=single|split&theme=light|dark`.
The mocks link the app's own `theme.css`, `base.css` and `main.css`, so every colour, size and radius is a
Calvin role token. Shots (PNG, not committed) are in the lane's git dir under `design-shots/`.

The owner asked for a design lane on the Mealie plugin: "perhaps we can make it look better?" This doc
starts from the card as calvin-plugins PR #37 (CPL-13) draws it, then sets out three directions, from least
to most change, and recommends one. The implementation comes after PR #37 merges and the owner picks.

## 1. The card today

**How it was shot.** The PR #37 plugin (`mealie/plugin.py` on its branch) was run against mocked Mealie
answers: a week with Wednesday empty and Friday's "Pizza night" without a recipe, an empty week, and a 401.
Its payloads were served to the real dashboard through the e2e API mock (`api-mock.js`). The card was shot
alone on a screen and beside the calendar, at 390×844, 800×480 and 1280×800, light and dark
(`design-shots/mealie-current/current-*`).

What works: one card per day reads as a planner, a meal opens its recipe, Today and Tomorrow are named,
and an overflowing card scrolls with the shared edge shade.

What does not:

1. **Days with nothing planned vanish.** Tuesday is followed by Thursday, with nothing to say Wednesday was
   skipped. The plugin drops a day with no meals (`if meals:` in `_shape_for_display`). This is calvin-d4r1,
   part 2.
2. **A failure is drawn as a meal.** The error becomes a card titled "Meal plan unavailable" whose one row
   is the plugin's message in body ink, for example "Authentication failed — check the API token."
   That is raw error text on the wall, with developer words in it; the no-developer-words spec (§1) says the
   dashboard shows no error text. This is calvin-6pdm.
3. **An empty week is one big blank card.** A card titled "Next 7 days" fills the region, with a bold,
   centred "Nothing planned." at the top and the rest of the screen empty.
4. **Today looks like every other day.** Beside the calendar, the calendar marks today and the meal card
   does not.
5. **The rows don't line up, and their tap targets are small.** The label column is `min-width: 70px`;
   "BREAKFAST" is wider, so its dish starts about 7px to the right of the others in the same card. Each row's
   button is only as tall as its text. Where rows are not stretched (phone, beside the calendar), a one-line
   row's target is about 21px (calvin-d4r1, part 1).
6. **Two typefaces in one row.** Measured in the real dashboard: meal names render in the body's system font
   stack (`-apple-system, …, sans-serif`), because `.card-grid__item-value` sets no font. Labels are
   IBM Plex Sans.
7. **The day is the quietest text on the card.** Day titles and meal types are 0.75rem tracked capitals in
   `--ink-3`, so the thing a person looks for ("is it Tuesday's card?") is the smallest, lightest text. The
   doctrine (§4.5) keeps eyebrows for section titles, though the plugin vocabulary in `main.css` asks for
   tracked capitals on labels; see question 3.
8. **Rows stretch to fill the card.** At 1280 a row is 83px tall. Friday's one row, "Pizza night", floats in
   the middle of a 320px card.
9. **The week doesn't fit the screens.** At 1280 the seven-day range draws six cards in a 5 + 1 grid, with
   one card orphaned on the second row. At 800×480 three cards show, and the rest are below the edge.

## 2. The plan

Directions B and C are new visual directions, so here is their token plan. All of it is existing Calvin
tokens; nothing new is added to `theme.css`.

| Role | Token | Light | Dark |
| --- | --- | --- | --- |
| Card surface | `--bg-1` | `#ffffff` | `#151c21` |
| Meal name, day name | `--ink` | `#1b242b` | `#eaf0f3` |
| Meal type, help text | `--ink-2` | `#5d6b75` | `#9aa7b0` |
| Date, "Nothing planned" | `--ink-3` | `#636e77` | `#818d96` |
| Today mark (border, 12% tint) | `--focus` | `#e08a1e` | `#f3b052` |
| Failure headline | `--err-text` | `#76302b` | `#eda7a1` |

**Type.** IBM Plex Sans (`--font-ui`) for everything in the card. Day name: `--text-label`,
`--weight-title`. Meal name: `--text-label`, `--weight-body`, line-height 1.3. Meal type: `--text-meta`,
`--weight-strong`, sentence case. Date: `--text-meta`. State headline: `--text-title`. C's hero name is
IBM Plex Sans Condensed (`--font-display`) at `--text-display`. That is the one display-face use, and it
is a recipe name, not a panel title.

**Spacing.** Card inset `--gap-3`; row padding `--gap-2` with `min-block-size: var(--touch-target)` (44px);
`--gap-3` between label and name and between cards; hairline `--line-soft` between rows.

```
B, a week strip at 1280                       B, one card on a phone
┌─Today──6 Dec┐┌Tomorrow─┐┌Tuesday─┐ …        ┌───────────────────────────────┐
│Breakfast    ││Lunch    ││Breakfast│          │ Today                Sun 6 Dec │
│Overnight    ││Chicken  ││Pancakes │          │ Breakfast  Overnight oats …    │
│oats …       ││caesar … ││with …   │          │ Lunch      Tomato soup and …   │
│Dinner       ││Dinner   ││Dinner   │          │ Dinner     Salmon with dill …  │
│Salmon …     ││Beef …   ││Pad thai │          └───────────────────────────────┘
└─────────────┘└─────────┘└─────────┘          (Wednesday: dashed card, "Nothing planned")

C at 800×480
┌──────────────────────┬──────────────────────────────────────┐
│ [ recipe photo 2:1 ] │ This week                            │
│ Tonight              │ Tomorrow   Slow-cooked beef stew …   │
│ Salmon with dill     │ Tuesday    Pad thai with prawns      │
│ potatoes             │ Wednesday  Nothing planned           │
│ Ready in 35 minutes, │ Thursday   Spaghetti carbonara       │
│ serves 4             │ Friday, Saturday …                   │
└──────────────────────┴──────────────────────────────────────┘
```

**Principles.**
1. The day is the headline: it is the first text in a card, at full ink.
2. Every day of the range has a place. A day with nothing planned keeps its place and steps back.
3. Today wears the calendar's own today mark, and nothing else is marked. This is the one bold move.
4. A failure is one plain sentence in the error tone, never a fake meal. The reason is in Settings.
5. A row is one 44px target, end to end.

**Critique of the plan.** The first draft put day names in the condensed display face, and the doctrine
forbids that inside a plugin surface, so B uses Plex Sans at `--text-label`. The first draft also stretched
cards to the region's height, and in the 1280 shot that left tall empty columns, so rows now take their
tallest card. Adding a meal-type icon was the obvious default; it was dropped because the words already say
it, and an icon is one more shape to read from across the room.

## 3. Direction A: the same renderer, a better payload (plugin only)

Mocks: `card.html?dir=a`. A needs no host change, so it was also shot in the real dashboard
(`design-shots/mealie-current/a-real-*`).

**Plugin changes** (calvin-plugins, `mealie/plugin.py`):
- List every day of the range. A day with no meals is a card with no rows, which the renderer draws as
  "Nothing planned."
- Word the failure for the wall: card "Meal plan", one row "Couldn't get the meal plan. Trying again every
  15 minutes." The exact reason ("the token was refused") stays in Test connection.
- Send meal types as Mealie shows them ("Dinner", not "dinner"). This makes no visual difference today,
  because the renderer uppercases them.
- Optional: a "Meals to show" setting (for example dinner only), for households that plan only dinners.

**Host changes:** none.

**Cost:** small, one calvin-plugins lane (payload shaping and its tests).

**What it does not fix:** findings 2 (still a fake meal row, though worded plainly), 4, 5, 6, 7 and 8.
It also makes one thing worse: an empty day's "Nothing planned." is the renderer's EmptyState title,
1.15rem semibold, so it is the loudest text on the whole card, louder than any meal (see the real-app
1280 shot). A strip of seven narrower columns was tried and rejected: at 160px today's rows break names
mid-word ("Ove/rnig/ht oats").

**Risks:** none new. The 800×480 wall behaves as it does today.

## 4. Direction B: the card renderer grows (host and plugin)

Mocks: `card.html?dir=b` with `state=week|empty|error|stale`, `layout=split`, and `focus=1` for a forced
focus ring.

**Host changes** (`CardGrid.vue`, its schema keys, the renderer gallery, `PLUGIN_INTERFACE.md`). Every
card-grid plugin gets these:
1. **A failure state.** New schema keys `error_path` and `error_text`. When the error path resolves, the
   cards are replaced by one state: a small `--err` lamp and "Couldn't get the meal plan" in `--err-text`,
   then "Calvin tries again every 15 minutes. Settings › Plugins shows what went wrong." in `--ink-2`.
   The plugin's own message is never drawn on the wall. Closes calvin-6pdm.
2. **A stale state.** If the payload has an error and still carries cards plus an `as_of` time, the cards
   stay and one line goes above them: a `--warn` lamp and "Couldn't update the meal plan. This is from
   11:45." A wall keeps last week's plan instead of going blank because Mealie restarted.
3. **Empty states.** When the whole payload is empty, one compact statement, sized to its text:
   "Nothing planned for the next 7 days", then "Meals you plan in Mealie show up here." That comes from
   `empty_text` and a new `empty_help`. A card with no rows becomes a dashed card with a quiet "Nothing
   planned" in `--ink-3`, `--text-body`: the day keeps its place and steps back.
4. **Rows.** One subgrid per card, so every name in a card starts at the same x. Meal type in sentence case
   (`--text-meta`, `--ink-2`). Meal name in `--font-ui` at `--text-label`, which fixes finding 6. Each row
   is one button with `min-block-size: var(--touch-target)`, a hover of 4% ink, and an inset focus ring
   (`outline-offset: -2px`), because the card clips its overflow. Closes calvin-d4r1, part 1.
5. **Narrow cards stack.** A container query on the card: below 15rem the meal type goes above the name,
   so a strip of seven at 1280, or a side region, stays readable. A phone gets one card per row
   (`@media (--bp-phone)`).
6. **No stretching.** Each row of cards is as tall as its tallest card, and cards never stretch to fill the
   region.
7. **Day title.** Day name at `--text-label`, `--weight-title`, `--ink`, with the date in `--text-meta`,
   `--ink-3` on the right. In a narrow card the date wraps below the name.
8. **Today mark.** New `card.highlight_path`. The marked card gets the calendar's today treatment, the same
   CSS as `CalendarView .calendar-day.today`: a 2px `--focus` border and a 12% `--focus` tint. One card at
   most. In forced colours the border goes to 4px, and the word "Today" carries the meaning without colour.

**Plugin changes:** everything in A, plus `today: true` on today's card, a date label per day,
`error_path: "$.error"`, a last-good copy of the week returned with `as_of` while Mealie is failing, and
columns `auto-fit-160`, which gives a strip of seven at 1280 single and four per row at 800×480. Until
every Calvin in use has the new renderer, the plugin keeps its stand-in error card and declares the minimum
Calvin version in `plugin.json` `requirements`. New schema keys are optional, and an older Calvin ignores
them (`definitions.py` checks only `kind`).

**Cost:** medium. One calvin lane (CardGrid, gallery entries for every state in both themes, unit and e2e
specs, docs) and one calvin-plugins lane. No `api_version` change; the new keys are additive.

**Risks:**
- *Orange for today.* The doctrine reserves orange for action, selection and focus. The calendar already
  marks today this way, and beside the calendar the two read as one (see the split shots), so I recommend it.
  The alternative is a 2px `--ink` border without the tint (question 2). The mark's border is not the only
  cue (the title says "Today"), so it is not held to 3:1.
- *Sentence-case labels* change the plugin vocabulary's tracked-capitals rule for card-grid. Other renderers
  keep it unless the owner extends this (question 3).
- *800×480:* the first row shows Today to Wednesday, and Thursday onwards scrolls under the edge shade, much
  as today. Rows are taller than today's stretched-to-content rows only where they were under 44px.
- *Readability across the room:* meal names grow from 0.95em in the system face to 1rem Plex. Day names
  grow from 0.75rem caps in `--ink-3` to 1rem semibold in `--ink`. Measured contrast in the mocks is at least
  4.92:1 in light and 5.07:1 in dark (meal type on today's tint 4.92 / 5.52; "Nothing planned" 5.21 / 5.07;
  failure headline 9.43 / 8.72).
- *1 GB Pi:* no images, no new requests. Container queries and subgrid are CSS only (WebKit 16 and later; check
  the kiosk's WPE version before building).
- *Other plugins:* in calvin-plugins only Mealie uses card-grid today. The renderer gallery's card-grid sample
  changes look.

## 5. Direction C: tonight first (a new built-in kind)

Mocks: `card.html?dir=c` with `state=week|noimage|empty|error`.

**What it shows.** Tonight's dinner as the hero (or the next planned meal, worded "Tomorrow's lunch" and so
on): the recipe photo, the name in the condensed display face at `--text-display`, and "Ready in 35 minutes,
serves 4" when Mealie has a time and a yield. The rest of the week is one list: the day, the dinner, and the
day's other meals on a second line in `--ink-2`. On the short wall the second line is dropped, so all six days
fit. Wednesday says "Nothing planned". With no photo, the hero is type only and the name grows.

**Layout from the region's own size** (a container query on the panel body): 44rem and wider gives two columns
(hero 5 : list 6). Narrower stacks the hero over the list. At under 26rem tall (the 800×480 wall) the photo is
2:1, so the name keeps its display size. Text never sits on the photo, so there is no scrim to lose in forced
colours.

**Which renderer carries it:**
- *A new built-in kind, `spotlight`* (a hero plus a list). Recommended if C is picked. It is reusable (next
  departure, next calendar event) and gets the host's theming, fit-clamp and focus rules. It needs a renderer,
  the kind in `SUPPORTED_DISPLAY_KINDS` (the kind-sync test), gallery entries and docs.
- *A web component:* the plugin ships its own JS and CSS. There are no host renderer changes, but it loses
  Calvin's theming and fit rules, adds a bundle to the Pi, and its CSS is served without PostCSS. Not
  recommended.
- *image-with-caption plus item-list:* a plugin has one `display_schema`, so two kinds cannot be composed, and
  image-with-caption puts the caption on a gradient scrim over the photo, which fails in forced colours.

**Getting the photo to the screen.** Mealie serves recipe images at
`/api/media/recipes/{id}/images/min-original.webp`. The kiosk cannot be assumed to reach that address: the
owner's Mealie may sit behind Authelia (calvin-ebzp), an http Mealie on an https Calvin is mixed content, and
whether media needs the token has to be checked on the owner's version. The safe route is a Calvin route that
asks the plugin for the image and caches it on disk at display size. That is a new plugin-contract verb.

**Cost:** large. A new renderer and kind, an image route (a contract change), plugin work (hero choice,
image, time and yield), and tests: two or three lanes.

**Risks:**
- *800×480:* the shot fits the hero and six days, but the photo takes about a third of the wall for one meal.
- *1 GB Pi:* one photo of about 40 to 80 KB per refresh, decoded once. Load it with a fixed aspect ratio
  (no layout shift) and `decoding="async"`.
- *Missing data:* many recipes have no photo or time. The type-only hero then becomes the common case; the
  mock shows it.
- *Hero choice:* "dinner, else the next planned meal" is a rule the owner should confirm.
- *Copy:* "Tonight", "This week", "Ready in 35 minutes, serves 4"; no developer words.

## 6. Recommendation

**B.** It fixes all nine findings, closes calvin-6pdm and calvin-d4r1, helps every card-grid plugin, and adds
no images, requests or contract break. A alone leaves the fake meal row, the unmarked today and the 21px
targets, and makes empty days the loudest text on the card. C looks the best on a big screen, but it costs a
new kind plus an image route whose sign-in question is still open. If photos are wanted later, C can come
afterwards as a `spotlight` layout that reuses B's empty, failure and stale states.

## 7. Questions for the owner

1. A, B or C, or B now and C later?
2. Today's mark: the calendar's orange today (recommended), or a neutral ink border?
3. Sentence-case labels in card-grid only, or across the whole plugin vocabulary?
4. For C only: does your Mealie serve recipe photos without signing in, and is it behind Authelia?
5. Show every planned meal type, or offer a "Meals to show" setting (for example dinner only)?

## 8. Shots

All shots are in the lane's git dir, `design-shots/`:
- `mealie-current/current-{single,split}-{week,empty,error}--{390x844,800x480,1280x800}--{light,dark}.png`:
  today's card in the real dashboard. `a-real-*` is direction A in the real dashboard.
- `mealie-mocks/{a,b,c}-…`: every direction, state and size in both themes, plus `b-…-stale-…`,
  `c-…-noimage-…`, `…-focus-…` (a forced focus ring) and `index--{1280,390}.png`.
- `before/` and `after/`: the renderer gallery, unchanged by this lane.
