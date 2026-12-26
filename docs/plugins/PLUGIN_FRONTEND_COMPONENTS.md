# Plugin Display UI

Under plugin contract 1.0 a plugin draws its dashboard panel through exactly
one path: it declares a `display_schema` with a built-in `kind`, returns a
JSON payload from `fetch()`, and a built-in Vue renderer draws it. The
`web-component` kind is the escape hatch for custom UI — pre-built JS served
from the plugin's own directory.

**Gone and rejected at load:** shipping `.vue` sources, `render_template`,
`type: "api"` display schemas, and per-plugin frontend builds. Installing a
plugin never triggers a frontend rebuild.

Dispatch: [SchemaRenderer.vue](https://github.com/osterbergsimon/calvin/blob/develop/frontend/src/components/plugins/SchemaRenderer.vue)
looks up `schema.kind` in
[rendererRegistry.js](https://github.com/osterbergsimon/calvin/blob/develop/frontend/src/components/plugins/rendererRegistry.js).
The kind list must match `SUPPORTED_DISPLAY_KINDS` in
[definitions.py](https://github.com/osterbergsimon/calvin/blob/develop/backend/app/plugins/definitions.py) — the backend
rejects unknown kinds at plugin load, and
`backend/tests/unit/test_display_kind_sync.py` fails the build if the two
lists drift.

## Data binding conventions

All renderers share the same binding vocabulary:

- **JSON paths** — any `<key>_path` field is a JSONPath-lite expression
  resolved against the payload from `GET /api/plugins/{instance_id}/data`
  ([jsonPath.js](https://github.com/osterbergsimon/calvin/blob/develop/frontend/src/utils/jsonPath.js)). Supported syntax:
  `$`, `$.foo`, `$.foo.bar`, `$.items[0].name`. Missing paths yield
  `undefined` (the renderer omits the element).
- **Literals** — the same key without `_path` (e.g. `label` vs `label_path`)
  is a literal value. The `_path` variant wins when both are set.
- **Formatters** — `<key>_format` names a built-in formatter applied to the
  resolved value ([formatters.js](https://github.com/osterbergsimon/calvin/blob/develop/frontend/src/utils/formatters.js)):
  `weekday-short`, `weekday-long`, `date`, `time-12h`, `time-24h`, `percent`,
  `percent-raw`, `bytes`, `round-1`, `capitalize`. The date formatters read a
  bare `YYYY-MM-DD` as that calendar date in the viewer's zone; a full ISO
  timestamp is an instant and shows in local time.
- **`data_path`** — scopes the payload before per-item binding; an array
  yields one item per element.
- **`poll_interval_ms`** — number on the schema; the frontend re-fetches the
  data endpoint on that interval
  ([useSchemaData.js](https://github.com/osterbergsimon/calvin/blob/develop/frontend/src/composables/useSchemaData.js)).

## Shell fields (every kind)

Panels are wrapped in Calvin's shared region shell, which owns the header,
padding, clipping, and scroll boundary. Renderers draw body content only.

- `title_path` — resolved against the payload; wins when present.
- `title` — literal fallback. Final fallback: the instance name.
- `panel_variant` — `default` | `dense` | `media` | `iframe`. Controls panel
  chrome. Defaults to `iframe` for `kind: "iframe"`, else `default`
  (see [ServiceViewer.vue](https://github.com/osterbergsimon/calvin/blob/develop/frontend/src/components/service/ServiceViewer.vue)).

## Renderer kinds and their schema fields

Renderers live in
[frontend/src/components/plugins/renderers/](https://github.com/osterbergsimon/calvin/tree/develop/frontend/src/components/plugins/renderers).
Each row below lists the renderer-specific keys (every value key also accepts
its `_path` / `_format` variants as described above).

### `status` — readouts (label over value)

One renderer, three layouts ([Status.vue](https://github.com/osterbergsimon/calvin/blob/develop/frontend/src/components/plugins/renderers/Status.vue)):

```python
display_schema={
    "kind": "status",
    "layout": "tile",            # "tile" | "row" | "list"; default tile in panels, row in the statusbar
    "data_path": "$.readings",   # array -> one item per element; object -> single item
    "item": {
        "icon": "🌡", "label_path": "$.name",
        "value_path": "$.value", "value_format": "round-1",
        "unit": "°C", "status_path": "$.state",
    },
}
```

`layout: "row"` is made for the statusbar: the clock bar decides what gives way
in it (names first, then values, then whole cells). A row in a panel shrinks its
cells equally, so use `tile` or `list` there.

`item.status` takes `"ok" | "warn" | "error"` — `ok` renders monochrome;
`warn`/`error` light the square indicator lamp and tint the value. Color on
the wall means "needs attention"; don't mark everything.

### `card-grid` — cards with titled item lists

[CardGrid.vue](https://github.com/osterbergsimon/calvin/blob/develop/frontend/src/components/plugins/renderers/CardGrid.vue)

```python
display_schema={
    "kind": "card-grid",
    "data_path": "$.days",                       # array of cards
    "layout": {"columns": "auto-fit-220"},       # int | "auto-square" | "auto-fit-<minpx>"
    "card": {
        "title_path": "$.title",                 # + title / title_format
        "date_path": "$.date",                   # optional, + date_format
        "highlight_path": "$.today",             # optional: truthy marks today
        "items_path": "$.meals",                 # array of rows within the card
        "item": {"label_path": "$.type", "value_path": "$.name",
                 "click_url_path": "$.url"},     # click opens in a new tab
    },
    "error_path": "$.error",                     # optional: truthy means the fetch failed
    "error_text": "Couldn't get the meal plan",  # optional headline for that
    "stale_text": "Couldn't update the meal plan",  # optional, over old cards
    "empty_text": "Nothing planned for the next 7 days",
    "empty_help": "Meals you plan in Mealie show up here.",  # optional
}
```

All keys marked optional are additive: a Calvin without them ignores them, and a
schema without them keeps working.

| State | When | What is drawn |
|---|---|---|
| Failure | `error_path` resolves truthy | One statement in place of the cards: `error_text` (default "Couldn't get this") and when Calvin tries again, taken from `poll_interval_ms`. The resolved error value is never drawn. |
| Stale | failure, cards present, and the payload has `as_of` (ISO 8601 time, at the payload root) | The cards stay, under one line: `stale_text` (default "Couldn't update this") and "This is from 11:45." |
| Nothing at all | no cards (with `empty_text` or `empty_help`), or no card has a row and `empty_help` is set | `empty_text` and `empty_help` as one statement. |
| Empty card | a card with no rows | A dashed card. It reads `empty_text`, or "Nothing planned" when `empty_help` is set (`empty_text` then words the whole range). |

`card.date_path` is drawn at the far end of the card title. `card.highlight_path`
(resolved per card) gives the first matching card the theme's today mark
(`today-edge`, `today-tint`); put the word "Today" in its title too, so the mark
does not rest on colour.

Rows are at least 44px tall and their values line up within a card. A card
narrower than 15rem puts each label above its value, a phone gets one card per
row, and cards are never stretched to fill the region. Labels are shown in
sentence case.

`layout.columns: "auto-fit-<minpx>"` sets the card width at a region's default
(medium) card size; the other card sizes replace it with their own.

`item.click_url_path` makes rows clickable. **`item.link_action`** (optional,
`"handoff"` | `"embed"`) — hints how a clickable item's link should open on the
dashboard. `"handoff"` (default) shows a QR handoff overlay; `"embed"` opens
the destination in an in-app iframe overlay. A per-region tune override can
force `handoff`/`embed`/`off` regardless of the hint. Plugins never emit
`"off"`. The dashboard never navigates the wall away — that is why raw links
are not honored. The same field applies in `item-list`.

### `item-list` — timestamped feed/log

[ItemList.vue](https://github.com/osterbergsimon/calvin/blob/develop/frontend/src/components/plugins/renderers/ItemList.vue)

```python
display_schema={
    "kind": "item-list",
    "data_path": "$.entries",
    "item": {"timestamp_path": "$.time", "timestamp_format": "time-24h",
             "label_path": "$.title", "value_path": "$.detail",
             "click_url_path": "$.url"},
    "empty_text": "Nothing to show yet.",
}
```

### `iframe` — embedded web page

[IframeRenderer.vue](https://github.com/osterbergsimon/calvin/blob/develop/frontend/src/components/plugins/renderers/IframeRenderer.vue)

- `url` (literal) or `url_path`. Pair with `panel_variant: "iframe"`.
- Sites that refuse embedding (X-Frame-Options/CSP) get a built-in error
  overlay with an "open in new window" action.
- Calvin sends `Permissions-Policy` denying camera, microphone, geolocation and
  payment; an embedded frame cannot re-enable them, so a location-aware plugin
  takes coordinates from its config.

### `image-with-caption` — full-bleed image + caption overlay

[ImageWithCaption.vue](https://github.com/osterbergsimon/calvin/blob/develop/frontend/src/components/plugins/renderers/ImageWithCaption.vue)

- `image_url` / `image_url_path`
- `title` / `title_path` / `title_format`
- `caption` / `caption_path`
- `metadata` / `metadata_path` / `metadata_format` (tabular microtext line)
- Pair with `panel_variant: "media"`.

### `spotlight` — one thing first, then the rest as a list

[SpotlightRenderer.vue](https://github.com/osterbergsimon/calvin/blob/develop/frontend/src/components/plugins/renderers/SpotlightRenderer.vue)

A hero (an optional photo, a name in the display face, a meta line) and a list
of what comes after (a day, a main line, an optional second line). Built for
"tonight's dinner, then the week" (Mealie direction C); it fits any "next
thing first" panel.

```python
display_schema={
    "kind": "spotlight",
    "hero": {
        "path": "$.hero",                  # an object; absent or null = no hero
        "kicker_path": "$.label",          # or a literal "kicker": "Tonight"
        "title_path": "$.name",            # required for the hero to be drawn
        "meta_path": "$.meta",             # "Ready in 35 minutes, serves 4"
        "image_id_path": "$.image_id",     # through Calvin: fetch_image (PLUGIN_INTERFACE.md)
        # "image_url_path": "$.image_url", # or a URL the screen can load itself
        "click_url_path": "$.url",
    },
    "list": {
        "title": "This week",              # or title_path
        "items_path": "$.days",
        "item": {"day_path": "$.day", "main_path": "$.main",
                 "more_path": "$.more", "click_url_path": "$.url"},
        "none_text": "Nothing planned",    # a row with no main line
    },
    "empty_text": "Nothing planned for tonight",
    "empty_help": "Meals you plan in Mealie show up here.",
    "error_path": "$.error",
    "error_text": "Couldn't get the meal plan",
}
```

- **Layout** comes from the region's own size (a container query on the
  renderer): 44rem and wider puts the hero and the list side by side (5 : 6).
  Narrower stacks the hero over the list. Side by side and under 26rem tall
  (the 800×480 wall), the photo goes 2:1 and second lines are dropped, so a
  week fits; the photo also shrinks so the hero's name and meta line always
  fit the region, and a long name stops at three lines. Stacked and under
  30rem tall (a split on the wall), the photo goes small and 3:1, the name
  drops to two lines at a smaller size and second lines are dropped; under
  22rem tall the photo goes. A region under 22rem wide puts the day over its
  line.
- **No image** (none given, or it fails to load): the hero is type only, and
  the name grows.
- **Text never sits on the photo**, so there is no scrim to lose in forced
  colours. The photo is decorative (`alt=""`); the name carries the meaning.
- **States.** These keys are spotlight's at this commit; card-grid adopts the
  same names in CLV-539 (calvin-phkx, PR #443). When `error_path`
  resolves to anything truthy, the panel shows `error_text` in the error tone
  and a fixed host line pointing to Settings. The plugin's message is never
  drawn. With no hero, `empty_text` and `empty_help` take the hero's place;
  with no hero and no rows, they fill the whole panel, centred. A photo that
  fails to load is tried again after every successful poll, changed payload or
  not; the hero stays type only until the photo has loaded.
- Rows and the hero are buttons only when they have a link, and they follow
  the same `link_action` rules as card-grid.

### `metric-dashboard` — grid of big metric tiles

[MetricDashboard.vue](https://github.com/osterbergsimon/calvin/blob/develop/frontend/src/components/plugins/renderers/MetricDashboard.vue)

```python
display_schema={
    "kind": "metric-dashboard",
    "data_path": "$.metrics",                    # array of tiles
    "layout": {"columns": 3},                    # int | "auto-square"; default 2
    "tile": {"icon_path": "$.icon", "label_path": "$.name",
             "value_path": "$.value", "value_format": "percent-raw",
             "unit_path": "$.unit", "status_path": "$.status"},
}
```

`tile.status` follows the same `ok`/`warn`/`error` convention as `status`.

### `weather-forecast` — current conditions + daily forecast

[WeatherForecast.vue](https://github.com/osterbergsimon/calvin/blob/develop/frontend/src/components/plugins/renderers/WeatherForecast.vue)

- `current_path` (default `$.current`), `forecast_path` (default `$.forecast`)
- `current`: `icon`, `temperature`, `description`, `feels_like`, `humidity`,
  `pressure`, `wind_speed` (each with `_path` variant)
- `forecast` (per day): `date`, `icon`, `description`, `temp_min`, `temp_max`
- `units`: `{"temperature": "°C", "wind": "m/s"}` (defaults shown)
- A payload with `{"error": "...", "message": "..."}` renders as an error
  state instead of the forecast.

### `switch-grid` — on/off tiles a tap switches

[SwitchGrid.vue](https://github.com/osterbergsimon/calvin/blob/develop/frontend/src/components/plugins/renderers/SwitchGrid.vue)

The one renderer that acts. Each item is a tile; a tap runs the item's
`action` through the plugin's declared actions (`metadata.actions` and
`perform_action`, see [Declared actions](PLUGIN_INTERFACE.md#declared-actions)),
on the public route `POST /api/plugins/{instance_id}/actions/{name}`. The
renderer knows nothing about the plugin: what a tap sends is in the payload.

```json
{
  "display_schema": {
    "kind": "switch-grid",
    "poll_interval_ms": 15000,
    "unreachable_text": "Couldn't reach the hub",
    "empty_text": "No switches chosen yet."
  }
}
```

- `data_path` (default `$.items`) → a list of items:
  `{"id", "label", "group"?, "state": "on" | "off" | "unavailable", "action": {"name", "params"} | null}`.
  Tiles are grouped under `group` in first-seen order; items without one have
  no heading. Set `params` to the target state (`on: true` when the device is
  off), so a tap is explicit, never a blind toggle. `action: null` (or
  `state: "unavailable"`) makes the tile inert; it reads "Not responding".
- `perform_action` answers `{"item": {...}}` in the same item shape. The tile
  settles on that state (the real state wins over the tap; an answer without
  an `item` shows the data until it is fetched again), the cached data
  is patched with it (at `data_path`), and the plugin's data is fetched again so other tiles
  and screens stay true. Set `poll_interval_ms` so changes made elsewhere
  show up.
- **The answered `item` must carry its new `action`.** It takes the place of the
  tile's entry (fields it omits, such as `label`, are kept), but the old
  `action` is dropped: its `params` targeted the old state. An answer without an
  `action` leaves the tile inert until the next fetch brings one, never a tap
  that repeats the old target.
- While the action runs the tile reads "Turning on…" / "Turning off…" and
  ignores taps. A poll that lands meanwhile does not change it.
- A failure returns the tile to what it showed and puts one line in the
  grid's polite live region, cleared after 6 s or by the next good tap:

  | Answer | Tile | Note |
  |---|---|---|
  | `403 plugin_action_refused` | unavailable until the next data | "Can't be switched from here" |
  | `429 rate_limited` | reverts | "Too many taps. Try again in a moment." |
  | `429 action_busy` | reverts | "Still busy with the last tap. Try again in a moment." |
  | `504 plugin_action_timeout` | reverts | "No answer in time. Try again." |
  | `404 unknown_action`, `422 invalid_action_params` / `invalid_action_body` | reverts | "This switch can't be used right now." |
  | anything else (`404`/`409` for a removed or disabled instance, `502`, `500`, no answer) | reverts | `unreachable_text`, default "Couldn't reach it." |

  A failed tap is retried by tapping again; nothing retries on its own.
- `empty_text` is shown when there are no items.

### `multi-select-scan` — a settings field that lists choices from a scan

A settings field (not a renderer): the form shows a Scan button, the host calls
the plugin's `scan_options_with_config`
([PLUGIN_INTERFACE](PLUGIN_INTERFACE.md#baseplugin-surface)) with the form's
current values, and the answer is drawn as chips to pick from. Declare it in
`instance_config_schema`:

```python
"devices": {
    "type": "string",
    "label": "Devices",
    "ui": {"component": "multi-select-scan"},
},
```

- The saved value is **one string of ids joined by commas** (`"id1,id2"`). Ids
  must not contain commas: the host drops a scanned option whose `value` has one
  (or is over 200 characters), as it could not be saved back.
- Saved ids a scan does not find stay listed under their id, so a hub that is
  briefly unreachable never drops the selection.
- The scan sees the address and key as typed. A blank key is filled from the
  stored instance, **never when the address changed**, so mark the field the key
  is sent to `"ui": {"endpoint": True}` unless its name already contains `url`,
  `host`, `server`, `endpoint`, `domain` or `port` (or it has a `url` type). A
  plugin with a stored key and no recognisable address field gets a `400`.

### `web-component` — the escape hatch

[WebComponentHost.vue](https://github.com/osterbergsimon/calvin/blob/develop/frontend/src/components/plugins/WebComponentHost.vue)

```python
display_schema={
    "kind": "web-component",
    "element": "calvin-my-widget",   # required: the custom element tag
    "module": "dist.js",             # ES module in the plugin's frontend/ dir (default "dist.js")
    "stylesheet": "dist.css",        # optional, linked into <head> while mounted
}
```

Calvin sends `Permissions-Policy` denying camera, microphone, geolocation and
payment to the page the component runs in, so a location-aware plugin takes
coordinates from its config, not the browser.

Host behavior:

1. Imports the module from `/api/plugins/{plugin_id}/static/{module}` at
   runtime (the endpoint is confined to the plugin's `frontend/` directory).
2. Errors visibly if the custom element named by `element` isn't registered
   after import.
3. Mounts the element and assigns each `fetch()` payload to its **`data`
   property** — implement `set data(value)` and re-render.
4. Removes the stylesheet link on unmount.

In dark mode Calvin asks the browser for dark native controls, but not inside a
web component (or an iframe): they stay light there, so a field that sets only
its text or only its background stays readable. A component that styles both can
ask for dark ones in its `stylesheet`:

```css
.dark calvin-my-widget { color-scheme: dark; }
```

The module must be **pre-built** browser JS shipped in the plugin's
`frontend/` directory. The host serves whatever is present there; it does not
read `files.include`. No `.vue` sources, no build step on the host.

**Theming across shadow DOM:** CSS custom properties inherit into shadow
roots. Style with the shell's semantic tokens — `--ink`, `--ink-2`, `--ink-3`,
`--bg-0`, `--bg-1`, `--bg-2`, `--line`, `--line-soft`, `--font-ui`,
`--font-data`, `--focus` — plus the plugin-layer sizes below, and your
component follows Calvin's themes automatically.

For the tones, use the pair rather than picking a colour: `--ok`/`--warn`/
`--err`/`--focus` are fills (`*-ink` is the readable ink to put ON one of
them, `*-text` is the tone used AS text on a surface). Both clear WCAG AA in
every built-in theme. Type and spacing come from `--fs-*`, `--space-*` and
`--radius-*`; don't hard-code a font size.

Reference: the `chromecast` plugin in `calvin-plugins`.

Web components are wrapped by the same region shell: fill the host
(`width: 100%; height: 100%`) and don't draw your own panel header.

**Web-component plugins must not self-navigate** (`window.location` /
`window.open` / target-navigating anchors). Route link intents through the host
so kiosk-safe handling applies; direct navigation can strand a wall display.

## Statusbar items

`statusbar_schema` puts a compact item in the clock bar, rendered by the same
dispatch with `context="statusbar"`
([PluginStatusbarItems.vue](https://github.com/osterbergsimon/calvin/blob/develop/frontend/src/components/PluginStatusbarItems.vue)).
Its kind namespace is intentionally small — **`SUPPORTED_STATUSBAR_KINDS = {"status"}`**:
a statusbar item is a strip, not a panel, so it can't declare an iframe or
grid. In the statusbar, `status` defaults to `layout: "row"` (inline cells
with hairline dividers).

```python
statusbar_schema={
    "kind": "status",
    "item": {"icon": "☀", "value_path": "$.current.temperature",
             "value_format": "round-1", "unit": "°"},
    "poll_interval_ms": 600000,
}
```

## The `calvin-plugin-*` CSS vocabulary

The shared visual identity of every plugin surface — "instrument readouts on
an appliance" — defined in the plugin-surface section of
[frontend/src/styles/main.css](https://github.com/osterbergsimon/calvin/blob/develop/frontend/src/styles/main.css) and
derived entirely from the shell's semantic tokens. Built-in renderers use
these classes; web components should too.

Rules of the layer:

- Every datum is set in `var(--font-data)` with tabular numerals; labels are
  small tracked-uppercase `--ink-3`.
- State color appears **only** when something needs attention: `ok` is
  monochrome; `warn`/`error` light the lamp and tint the value.
- Separation inside a panel is hairline (`--line-soft`); raised surfaces
  (`--bg-2` + `--line`) are reserved for true grouping.

**Readouts (the core primitive)**

| Class | Use for |
|---|---|
| `calvin-plugin-readout` | Microlabel over tabular value. |
| `calvin-plugin-readout__label` / `__value` / `__unit` | The readout's parts. |
| `calvin-plugin-readout--warn` / `--error` | Alert tint on label + value. |
| `calvin-plugin-lamp` | The square indicator lamp (render only on alert). |

**Layout containers**

| Class | Use for |
|---|---|
| `calvin-plugin-fill` | Root that fills the panel body (100% w/h). |
| `calvin-plugin-section` | Vertical flex grouping with gap. |
| `calvin-plugin-toolbar` | Small horizontal action row. |

**Grids and lists**

| Class | Use for |
|---|---|
| `calvin-plugin-grid` | Base grid (1rem gap, fills body). |
| `calvin-plugin-grid--auto` / `--dense` / `--2` / `--3` | Column presets. |
| `calvin-plugin-list` | Vertical list; consecutive rows get hairline separators. |
| `calvin-plugin-list--scroll` | Internal vertical scrolling. |

**Surfaces and rows**

| Class | Use for |
|---|---|
| `calvin-plugin-surface` | Raised card (`--bg-2`, `--line` border, 1rem padding). |
| `calvin-plugin-row` | Quiet list row (padding only; separator comes from the list). |
| `calvin-plugin-metric` | Extra padding for prominent tiles. |
| `calvin-plugin-clickable` | Pointer cursor + hover/focus affordance. |
| `calvin-plugin-media` | Full-bleed image/video/canvas container (`panel_variant: "media"`). |

**Fallback states**

| Class | Use for |
|---|---|
| `calvin-plugin-empty` / `calvin-plugin-loading` / `calvin-plugin-error` | Empty / loading / error messages — write direction, not mood. |

**`--plugin-*` custom properties** (cross shadow-DOM boundaries, so web
components inherit them):

| Property | Meaning |
|---|---|
| `--plugin-value-size` | Readout value size (tile), `2rem`. |
| `--plugin-value-size-lg` | Hero metric, `2.6rem`. |
| `--plugin-value-size-sm` | Inline (row/statusbar) value, `1.05rem`. |
| `--plugin-lamp-size` | Indicator lamp square, `0.45rem`. |

Example web-component body:

```html
<div class="calvin-plugin-fill calvin-plugin-section">
  <div class="calvin-plugin-grid calvin-plugin-grid--auto">
    <article class="calvin-plugin-surface calvin-plugin-readout">
      <span class="calvin-plugin-readout__label">CPU</span>
      <span class="calvin-plugin-readout__value">42<span class="calvin-plugin-readout__unit">%</span></span>
    </article>
  </div>
</div>
```

## Adding a new renderer kind (host development)

1. Add the component under
   [renderers/](https://github.com/osterbergsimon/calvin/tree/develop/frontend/src/components/plugins/renderers).
2. Register it in
   [rendererRegistry.js](https://github.com/osterbergsimon/calvin/blob/develop/frontend/src/components/plugins/rendererRegistry.js).
3. Add the kind to `SUPPORTED_DISPLAY_KINDS` in
   [definitions.py](https://github.com/osterbergsimon/calvin/blob/develop/backend/app/plugins/definitions.py).

The kind-sync test enforces that all three stay together.

## Choosing a contract

Prefer schema renderers — they inherit Calvin's layout, theming,
accessibility, and test coverage for free. Use `web-component` only for
visualizations or interactions the built-in set genuinely can't express.
