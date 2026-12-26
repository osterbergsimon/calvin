# Plugin Interface Reference (contract 1.0)

The host-side reference for the interface between Calvin core and plugins.
A plugin is **one `BasePlugin`-family subclass with a
`metadata = PluginMetadata(...)` class attribute**. The loader discovers the
class; registration, instantiation, config normalization, and config-update
handling are all derived from it. There are no module-level registration
hooks — Pluggy and the hook system are gone.

Authoritative code:

- [definitions.py](https://github.com/osterbergsimon/calvin/blob/develop/backend/app/plugins/definitions.py) — `PluginMetadata`, kind sets, `CURRENT_PLUGIN_API_VERSION`
- [base.py](https://github.com/osterbergsimon/calvin/blob/develop/backend/app/plugins/base.py) — `BasePlugin`
- [protocols.py](https://github.com/osterbergsimon/calvin/blob/develop/backend/app/plugins/protocols.py) — the four family protocols
- [loader.py](https://github.com/osterbergsimon/calvin/blob/develop/backend/app/plugins/loader.py) — class discovery and the type registry
- [instance_manager.py](https://github.com/osterbergsimon/calvin/blob/develop/backend/app/plugins/utils/instance_manager.py) — host-side config-update flow

Author-facing walkthrough: [`calvin-plugins/CREATING_PLUGINS.md`](https://github.com/osterbergsimon/calvin-plugins/blob/main/CREATING_PLUGINS.md).

## PluginMetadata

Declared as a class attribute; validated by Pydantic at class-definition time
(`extra="forbid"` — unknown fields are errors).

| Field | Type / default | Meaning |
|---|---|---|
| `type_id` | `str`, required | Unique plugin type id. Keep it equal to `plugin.json` `id`: the `calvin-plugins` validator checks this, though the host itself does not cross-check. |
| `name` | `str`, required | Human-readable name. |
| `description` | `str \| None` | One-line description. |
| `icon` | `str \| None` | Optional tile icon (CLV-45, CLV-94): an `mdi:<name>` icon from the host's curated set (`"mdi:cast"`, `"mdi:silverware-fork-knife"`), an emoji (`"🖼"`), or a file in the plugin's own `frontend/` dir (`"icon.svg"`, served from `/api/plugins/{id}/static/`). The UI resolves `mdi:` from a small curated map and renders it as an SVG glyph; an unknown name, an emoji, or an absent icon falls back to the plugin name's first letter. A malformed `mdi:` form is a load-time warning, never a load failure. Optional addition to contract 1.0 — plugins that never set it load unchanged. |
| `version` | `str = "1.0.0"` | Release label (not a contract signal — that's `api_version` in `plugin.json`). |
| `supports_multiple_instances` | `bool = True` | `False` for single-instance plugins. |
| `instance_label` | `str \| None` | Noun for one instance in the settings UI (e.g. `"Server"`). |
| `default_instance_name` | `str \| None` | Default name for new instances. |
| `fixed_instance_id` | `str \| None` | Fixed id for single-instance plugins (default `{type_id}-instance`). |
| `instance_identity` | `list[str] \| None` | Config keys that identify an instance — same values → same instance id (see `instance_id_for`). |
| `common_config_schema` | `dict = {}` | Per-type settings schema (rare). |
| `instance_config_schema` | `dict = {}` | Per-instance settings schema — **the single config declaration** (drives the form, normalization, validation, and `self.config`). |
| `ui_actions` | `list[dict] = []` | Settings buttons: `{id, type, label, style, scope}`. `type: "test"` wires the Test Connection button to `test_connection`; `type: "geocode"` enables the geocode helper. |
| `ui_sections` | `list[dict] = []` | Structured settings sections (e.g. upload). |
| `display_schema` | `dict \| None` | Panel declaration; `kind` required, must be in `SUPPORTED_DISPLAY_KINDS`. Or a set of named variants that an instance setting picks from (see [Display variants](#display-variants)). |
| `statusbar_schema` | `dict \| None` | Statusbar item; `kind` must be in `SUPPORTED_STATUSBAR_KINDS` (`status` only). |
| `browser_origins` | `list[str]` (default `[]`) | Origins **intrinsic to the plugin** that the kiosk browser may reach (CSP host-sources). Extends the kiosk CSP's `frame-src`, `img-src`, `connect-src` for enabled plugins. Empty by default — see below. |
| `actions` | `list[PluginActionSpec] = []` | Actions a screen can run through the public route `POST /api/plugins/{instance_id}/actions/{name}` (see [Declared actions](#declared-actions)). Service plugins only. Each entry: `{name, label?, params: {key: {type: "string" \| "boolean", required: true}}}`. Optional addition to contract 1.0 — plugins that never set it load unchanged. Not to be confused with `ui_actions`. |
| `plugin_type`, `plugin_class` | runtime | Filled by the loader — **plugins never declare them**. `plugin_type` is derived from the family base class. |

Validation at class definition (so errors surface at import, not render):

- `display_schema.kind` must be one of `SUPPORTED_DISPLAY_KINDS`:
  `status`, `card-grid`, `item-list`, `iframe`, `image-with-caption`,
  `metric-dashboard`, `weather-forecast`, `web-component`, `switch-grid`,
  `spotlight`.
  `spotlight`'s state keys (`error_path`, `error_text`, `empty_text`,
  `empty_help`) are spotlight's own at this commit; card-grid adopts the same
  names in CLV-539 (calvin-phkx, PR #443), so one plugin payload serves both
  [display variants](#display-variants).
- A `display_schema` with `variants` must follow the rules in
  [Display variants](#display-variants); each variant is checked like a plain
  `display_schema`.
- `statusbar_schema.kind` must be in `SUPPORTED_STATUSBAR_KINDS` (`status`).
- `display_schema.panel_variant`, if present, must be one of
  `default`, `dense`, `media`, `iframe`.
- Retired pre-1.0 display keys are rejected loudly: `type` (as in
  `type: "api"`), `api_endpoint`, `render_template`, `component`,
  `data_schema`.
- `browser_origins` entries must each be a valid CSP host-source: a host
  (`grafana.lab`), `host:port`, a `*.` wildcard (`*.lab.example.com`), or an
  `http(s)://` URL. **CIDR / IP ranges are rejected** (not expressible in CSP —
  use a wildcard domain). A malformed entry rejects the plugin at load. Entries
  are normalized (host lowercased) and deduped.
- `actions`: each `name` and each param key must match `^[a-z][a-z0-9_]{0,63}$`;
  a param `type` is `string` or `boolean`; names must be unique; unknown keys
  in an entry are rejected. The loader also rejects a plugin that declares
  `actions` without implementing `perform_action`, implements `perform_action`
  without declaring `actions`, or declares them on a non-service plugin.
- `icon`, when written as `mdi:<name>`, must use lowercase letters, digits and
  hyphens (`^mdi:[a-z0-9-]+$`). The host logs a load-time warning for a
  malformed form and keeps loading; the UI falls back to the first letter. The
  curated names are listed in `frontend/src/utils/pluginIcon.js`; an unknown
  (but well-formed) name is not a host error.

**When to set `browser_origins`.** Leave it empty (the default) unless the
plugin's frontend genuinely must load from a *fixed* external origin the plugin
author knows and that is the same for every install (e.g. a fixed SDK host).
**Site-specific** origins — the operator's own self-hosted services — belong in
the operator's Security → Allowed origins list, not here. Variable, per-user
hosts (e.g. album-art CDNs that differ by casting app) are not a fit for a fixed
list; proxy those through Calvin or add them to the admin allowlist. Backend-side
network access needs no declaration — it is invisible to the kiosk browser.

**`browser_origins` is operator-revocable — degrade gracefully.** Declaring an
origin is a request, not a guarantee. An operator can enable **sealed mode**
(Settings → Security), a lockdown that collapses the kiosk CSP to self-only:
while it is on, every plugin's `browser_origins` is suppressed from the CSP, and
enabling a plugin that declares any is refused (`403`). Treat kiosk-browser reach
to an external origin as best-effort — the plugin's frontend should stay usable,
or fail visibly rather than silently, when its declared origins are blocked.

Renderer schema fields per kind: [PLUGIN_FRONTEND_COMPONENTS.md](PLUGIN_FRONTEND_COMPONENTS.md).

### Display variants

A plugin can let each instance choose how it is drawn, for example as a
card grid or as a spotlight, through a setting in the instance's own settings
form. Declare the schemas as named variants and name the setting that picks
one:

```python
from app.plugins.sdk.schema import select_field

class MealPlanPlugin(ServicePlugin):
    metadata = PluginMetadata(
        ...,
        instance_config_schema={
            "layout": select_field(
                "How the plan is shown",
                [("cards", "A card per day"), ("spotlight", "Tonight first")],
                default="cards",
            ),
            ...
        },
        display_schema={
            "variant_key": "layout",
            "default_variant": "cards",
            "variants": {
                "cards": {"kind": "card-grid", ...},
                "spotlight": {"kind": "spotlight", ...},
            },
        },
    )

    async def fetch(self, start_date=None, end_date=None):
        if self.config.get("layout") == "spotlight":
            return self._spotlight_payload()
        return self._cards_payload()
```

Rules, checked when the plugin loads (a broken set fails the load, like a bad
`kind`):

- A variant set has exactly the keys `variant_key`, `default_variant` and
  `variants`; it has no `kind` of its own.
- `variants` declares at least one variant; each name is a non-empty string,
  and each value is a complete `display_schema` (a `kind`, no retired keys, a
  valid `panel_variant`).
- `default_variant` names one of the variants.
- `variant_key` is a key of `instance_config_schema`. If that setting declares
  options (`ui.options` or `options`), every option value names a variant. A
  variant need not be offered as an option.

How the host resolves it:

- `GET /api/plugins/{type_id}/instances` gives each instance a `display_schema`:
  the variant its saved setting names. A missing, empty or unknown value (an
  instance saved before the setting existed) gets `default_variant`.
- `GET /api/plugins` and `GET /api/plugins/{type_id}` report the default
  variant as the plugin's `display_schema`. A caller that knows no instance
  always sees one plain schema with a `kind`.
- The dashboard draws each instance with its own schema. The plugin reads the
  same setting in `fetch()` and shapes the payload for that variant.
- `PluginMetadata.display_schema_for(config)` and `default_display_schema()`
  return these. `display_variant_names()` lists the variants.

Optional addition to contract 1.0 (`api_version` stays 1). A plugin without
variants is unchanged. An older Calvin rejects a variant set at load (`kind` is
required there), so a plugin that uses one should declare the minimum Calvin
version in `plugin.json` `requirements`.

### Config field shape

Each `instance_config_schema` entry is a field dict in one canonical shape:

```python
"field_key": {
    "type": "string" | "integer" | "number" | "boolean" | "password",
    "label": "Calendar address",   # optional — form label
    "description": "The .ics address to read events from.",  # hint line
    "hidden": False,         # optional — true keeps the field out of the form
    "default": ...,          # optional — omit to leave a field genuinely unset
    "ui": {
        "component": "input" | "password" | "number" | "checkbox"
                     | "select" | "directory" | "textarea",
        "placeholder": "...",   # optional
        "help_text": "...",     # optional
        "options": [...],       # select only
        "validation": {         # all constraints live here
            "required": bool,   # enforced by the default validate_config
            "min": num, "max": num,   # enforced by the number renderer
            "type": "url",      # semantic hint (e.g. URL fields)
        },
        "endpoint": True,       # optional — this field is the address a secret is sent to
    },
}
```

- **`label` names the field; `description` is the hint under it.** Without a
  label the form humanises the key (`feed_url` → "Feed URL") in sentence case.
- **`hidden: true` keeps a field out of the form** while its default still
  applies to the saved config. Type-level internals such as `display_order`
  are never shown even if a plugin leaves the flag off.
- **Declare every secret as a password field** (`"type": "password"`, or
  `password_field()`). Calvin blanks the value of a password field when it
  returns saved settings. It treats these names as secret whatever their type: `password`,
  `email_password`, `api_key`, `api_token`, `token`, `access_token`,
  `refresh_token`, `secret`, `client_secret` and `ical_url` (upper or lower
  case). A schema that declares one of them without the password type still
  loads, but Calvin logs a warning that names the plugin and the field.
- **A request changes only the settings it carries.** Saving over an existing
  instance leaves the other settings, the name and the on/off state as stored,
  and a blank secret keeps the stored one. Turning the plugin on or off carries
  no settings. Saves of one plugin are stored in the order they come in, before
  `validate_config()` and `configure()` run. If `configure()` raises, that save is
  taken back setting by setting and answered with an error, and `configure()` runs
  again with the accepted settings; what other saves changed meanwhile stays. A
  `configure()` that runs out of time keeps the settings. If it would refuse
  them, later saves fail until that setting is changed. A save that changes no
  setting of a loaded instance, as `normalize_config()` reads them, does not run
  `configure()`; a restore always does.
- **`ui.endpoint: true` names the address a secret is sent to.** A stored
  secret (`password` field) is reused when the settings form sends it blank,
  but never when the same request changes the address, which would make Calvin
  send it to any host. A blank address counts as the field's default; one
  written another way, for example with a slash at the end, counts as another
  address. The host finds the address field by `ui.endpoint: true`,
  a `url` type or validation type, or a key name containing `url`, `uri`,
  `host`, `server`, `endpoint`, `domain` or `port`. Name your address field
  anything you like, but mark it `ui.endpoint: true` unless it matches one of
  those. The `POST /plugins/{type_id}/scan` route fails closed: with a stored
  secret to fill and no address field found, it answers `400` and does not
  call the plugin. That decision is the host's: it looks at the plugin's
  schema (or a stored config written before the field was marked), never at
  keys the request adds, so an extra endpoint-looking key does not open it.
- **Booleans render as the shared on/off switch**, not a native checkbox.
- **`type`** drives `normalize_config` conversion — numeric fields must be
  `integer`/`number`, never `string`, or the value won't convert.
- **Constraints belong under `ui.validation`** — this is the single validation
  namespace. `min`/`max` at `ui.min`/`ui.max` are **not** read.
- **Omit `default` when a field should start unset.** A default is injected by
  `normalize_config`, and for numeric fields `to_float(None)` yields `0.0`; a
  spurious default can make an empty config look valid (see calvin-8p0).

**Authoring helpers** ([`app/plugins/sdk/schema.py`](https://github.com/osterbergsimon/calvin/blob/develop/backend/app/plugins/sdk/schema.py))
build this shape so plugins don't hand-roll nested dicts. `text_field()`,
`password_field()`, `url_field()`, `number_field()`, `select_field()`,
`toggle_field()` — mix freely with raw dicts:

```python
from app.plugins.sdk.schema import number_field, password_field, select_field, toggle_field, url_field

instance_config_schema={
    "url": url_field(
        "The web address to show.", label="Address", placeholder="https://example.com", required=True
    ),
    "api_token": password_field("The token from your account page.", label="API token", required=True),
    "days_ahead": number_field("How many days to include.", label="Days ahead", default=7, min=1, max=30, integer=True),
    "mark_as_read": select_field("When to mark items read.", [("true", "Yes"), ("false", "No")], label="Mark as read"),
    "fullscreen": toggle_field("Open this service in fullscreen by default", label="Fullscreen"),
}
```

The `iframe` plugin uses these as the reference example.

## BasePlugin surface

### Construction and config

- `__init__(plugin_id, name, enabled=True)` — the standard signature. **Never
  add config parameters to `__init__`**; the host constructs instances with
  exactly these three arguments, then applies config.
- `configure(config)` (async) — normalizes `config` against
  `metadata.instance_config_schema` and stores it in `self.config`. Override
  only to react to config changes, and call `await super().configure(config)`
  first.
- `normalize_config(config)` (classmethod) — schema-driven conversion:
  `string`/`password` → `str`, `integer` → `int`, `number` → `float`,
  `boolean` → `bool`; applies schema defaults; unwraps legacy `{value}`
  wrappers. Keys not in the schema pass through.
- `validate_config(config)` (async classmethod) — awaited by the host before
  an instance is created or updated. Default: every field whose
  `ui.validation.required` is truthy must be present and non-empty after
  normalization. Override for plugin-specific rules; start with
  `normalized = cls.normalize_config(config)`.
- `get_config()` — returns a copy of `self.config`.

### Identity

- `instance_id_for(config)` (classmethod) — derives a stable instance id from
  the config keys named in `metadata.instance_identity` (an md5 short-hash:
  `{type_id}-{digest}`). Returns `None` when no identity is declared; the
  host then falls back to a hash of the whole config. Same identity → same
  instance across config edits.

### Class-level operations (no instance required)

- `test_connection(config)` (async classmethod) — test a possibly-unsaved
  config; return `{"success": bool, "message": str}` or `None` (no test
  path). Served at `POST /api/plugins/{type_id}/test`.
- `scan_options(field_key)` (async classmethod) — discover options for a
  config field (e.g. enumerate devices); return
  `{"options": [{"value", "label"}]}` or `None`. Served at
  `GET /api/plugins/{type_id}/scan?field=...`.
- `scan_options_with_config(field_key, config)` (async classmethod) — the
  same, for a scan that needs the settings form's values (an address and a
  key, e.g. to list a hub's devices). Served admin-only at
  `POST /api/plugins/{type_id}/scan` with body
  `{"field", "config", "instance_id"?}`. `config` is what the form holds;
  secrets left blank are filled from the stored instance of this type (or the
  type config), and never when the request changes the address they belong
  to (that is a `400` asking to re-enter the key). The address field is the
  one found by [`ui.endpoint`](#config-field-shape) or its name or type; with
  none, nothing stored is filled (`400`). Use `config` for this one
  call only: never store or log it. Return
  `{"options": [{"value", "label"}], "error"?: str}` or `None`; the host keeps
  only those strings (at most 1000 options, labels cut to 200 characters), so
  nothing else you return reaches the browser. An option whose `value` is over
  200 characters or contains a comma is dropped (the field stores ids joined
  by commas). An exception becomes a generic
  `error` with no exception text. `error` is shown in Settings, so it must
  hold no secrets. Used by the `multi-select-scan` field
  ([frontend components](PLUGIN_FRONTEND_COMPONENTS.md)).
- `prepare_instance_config(config, context)` (classmethod) — adjust the
  config persisted for an instance; `context` carries
  `instance_name` / `instance_enabled` / `type_enabled`. Default: unchanged.

### Lifecycle

- `initialize()` (async) — connect/validate; runs after `configure`. Default no-op.
- `cleanup()` (async) — release resources. Default no-op.
- `enable()` / `disable()`, `start()` / `stop()`, `is_running()` — enable
  state and running state; the host drives these around config updates and
  install/uninstall.
- `emit_event(event_type, event_data, wait_for_handlers=False)` (async) —
  publish to the cross-plugin event system ([EVENT_SYSTEM.md](../EVENT_SYSTEM.md)).

## Family protocols

Every plugin subclasses exactly one family protocol; the loader derives
`plugin_type` from it.

| Family | Base class | MUST implement | CAN implement |
|---|---|---|---|
| `service` | `ServicePlugin` | — | `fetch(start_date=None, end_date=None)` → the JSON payload the display/statusbar schema binds to; served at `GET /api/plugins/{instance_id}/data`. `perform_action(name, params)` → dict, only together with `metadata.actions` (see [Declared actions](#declared-actions)). `fetch_image(image_id)` → image bytes or `None` (see [Plugin images](#plugin-images)). |
| `calendar` | `CalendarPlugin` | `fetch_events(start_date, end_date)` → `list[CalendarEvent]` | — |
| `image` | `ImagePlugin` | `get_images()`, `get_image(id)`, `get_image_data(id)`, `scan_images()` | `upload_image(data, filename)`, `delete_image(id)`, `get_thumbnail_path(id)` |
| `backend` | `BackendPlugin` | — | `fetch()` (on-demand "check now"), `get_schedule_config()` / `run_scheduled_task()`, `start_worker()` / `stop_worker()`, `provide_service()` / `get_provided_services()`, `handle_event()` / `get_subscribed_events()` |

### Declared actions

A service plugin can let a screen *do* something (for example, switch a
device) by declaring `metadata.actions` and implementing
`async perform_action(self, name, params) -> dict`.

```python
class SwitchPlugin(ServicePlugin):
    metadata = PluginMetadata(
        type_id="switches",
        name="Switches",
        actions=[{"name": "set_onoff",
                  "params": {"device": {"type": "string"}, "on": {"type": "boolean"}}}],
        ...
    )

    async def perform_action(self, name, params):
        if params["device"] not in self._chosen_devices():
            raise PluginActionRefused("Can't be switched from here")
        ...
        return {"item": {...}}  # the new state, in the same shape as a fetch() item
```

What the host guarantees before `perform_action` runs:

- The instance exists, is a service plugin (else `404`), is enabled and running
  (else `409`; the route never starts an instance).
- `name` is one of the declared actions (else `404`).
- `params` match the declaration: declared keys only, required keys present,
  strict types (`"true"` and `1` are not booleans), strings at most 256
  characters (else `422`). The plugin receives a validated copy.
- At most 5 actions per second per instance (else `429` with `Retry-After: 1`).
  The limit is shared per instance, not per client, so any LAN client can use
  it up; that is fine on a home LAN.
- At most 2 actions run at once per instance (else `429` with `Retry-After: 1`,
  and the plugin is not called). An action that has not returned after 10
  seconds is cancelled by the host and answered `504`
  (`plugin_action_timeout`), so `perform_action` must be safe to cancel and
  should use its own shorter upstream timeouts. Only the host's own deadline is
  that `504`: a `TimeoutError` raised by the plugin (an aiohttp/httpx/asyncio
  timeout, say) is any other unexpected exception and gets the generic `500`.
- Each call is logged at info level with the instance id, action and params,
  never with config.

What stays with the plugin:

- **The route is public.** Anyone at a screen can call it with no login (the
  usual Host/Origin checks still apply). The host cannot know which targets a
  plugin should accept, so the plugin **must enforce its own allowlist** and
  raise `PluginActionRefused` (`403`) for anything outside it.
- **Error messages are shown on screen to anyone.** Raise
  `PluginActionError("Couldn't reach the hub")` for a failure the caller should
  see (`502`); the message is trimmed to 200 characters and must hold no
  secrets, config values or exception text. The message is shown to the caller
  and also written to the server log, so a plugin must never put secrets in it
  (the same goes for the `PluginActionRefused` message). Any other exception,
  including a `TimeoutError` the plugin raises itself, becomes a generic `500`
  and only its type and raise site are logged.
- **The returned dict goes to anonymous callers unchanged.** Never put config
  or secrets in it.

Both error classes live in `app.plugins.actions`. Error bodies are
`{"detail": {"code", "message"}}` with codes `plugin_not_found`,
`plugin_disabled`, `plugin_stopped`, `unknown_action`, `invalid_action_params`,
`invalid_action_body`, `rate_limited`, `action_busy`, `plugin_action_refused`,
`plugin_action_failed`, `plugin_action_timeout` and `plugin_action_error`. The
two `422` codes also carry `errors`, a list of short strings that name keys and
types only and never echo values: `invalid_action_params` lists one entry per
bad param, and `invalid_action_body` lists the unknown top-level keys (at most
10 names, each cut to 64 characters). A body that is not a JSON object is
rejected by request validation with the app's generic `422` shape,
`{"detail": [...], "body": "Validation error"}`.

### Plugin images

A service plugin can show images from its own server, such as a recipe photo,
without the screen ever reaching that server. The server may need a sign-in,
sit behind an auth proxy, or be plain `http` under an `https` Calvin. Put an
opaque image id in the `fetch()` payload, and implement
`async fetch_image(self, image_id) -> bytes | None`:

```python
class MealPlanPlugin(ServicePlugin):
    async def fetch(self, start_date=None, end_date=None):
        return {"hero": {"name": "Salmon", "image_id": recipe_id, ...}, ...}

    async def fetch_image(self, image_id):
        if image_id not in self._recipe_ids_in_the_plan():
            return None  # serve only what the payload could name
        return await self._client.get_bytes(f"/api/media/recipes/{image_id}/images/min-original.webp")
```

The screen asks Calvin for
`GET /api/plugins/{instance_id}/images/{image_id}?w=<width>`. A renderer builds
this URL for you: `spotlight`'s `hero.image_id_path`, for example.

What the host does:

- **Access.** The route is a public read, like `/data`: it takes no login,
  and the guest gate and Host checks still apply. It adds no auth bypass:
  it answers only for an instance that exists and is an enabled, running
  service plugin. An unknown instance or a plugin without `fetch_image` gets
  `404`. A disabled or stopped instance gets `409`, and the route never starts
  an instance.
- **Ids.** An id must match `^[A-Za-z0-9._~:-]{1,200}$` (else `400`; the plugin
  is not called). The id comes from the URL, so anyone at a screen can ask for
  any id. Serve only images your payload could name, and never build a path
  or a URL from an id without checking it.
- **Bytes.** `None` is `404`. The bytes must sniff as JPEG, PNG, WebP or GIF by
  their magic number; anything else (SVG and HTML included) is `502`. The
  `Content-Type` the plugin's server sent is never trusted. At most
  `PLUGIN_IMAGE_MAX_ITEM_MB` (10 MB by default) is accepted. A plugin that
  takes longer than 20 seconds gets `504`. Any exception is `502`, and only its
  type is logged.
- **Decode budget.** The size in the image's header is checked before any
  pixel is decoded: more than 16 megapixels, or a side over 8192 px, is `502`
  `plugin_image_too_large`. Plugin images are decoded one at a time, so a wall
  of large photos cannot exhaust a 1 GB Pi.
- **One fetch per image.** When several screens ask for the same uncached image
  at once, the plugin is called once; the other requests wait and read the
  cache.
- **Display size.** `w` is rounded up to 640, 960 or 1280 (the default, and the
  cap); a non-positive width is `400`. The image is fitted into that box and
  never upscaled. It is re-encoded as JPEG, or as PNG when it has alpha, and
  served with `Cache-Control: public, max-age=3600`.
- **Cache.** On disk under `<data dir>/image_cache/plugin-images`
  (`settings.image_cache_dir`), keyed by instance and id, so two instances never
  share an image. An entry expires `PLUGIN_IMAGE_CACHE_TTL_HOURS` (24 by
  default) after it was fetched; the next request fetches it again. The cache
  is capped at `PLUGIN_IMAGE_CACHE_MAX_MB` (100 by default) and evicts the least
  recently used entries.

Error bodies are `{"detail": {"code", "message"}}`, with these codes:
`plugin_not_found`, `no_images`, `plugin_disabled`, `plugin_not_running`,
`invalid_image_id`, `invalid_width`, `image_not_found`, `plugin_image_invalid`,
`plugin_image_too_large`, `plugin_image_failed` and `plugin_image_timeout`.
Optional addition to contract 1.0.

`fetch()` is the one data verb for service and backend plugins. It replaces
the retired per-plugin fetch variants and the deprecated fetch hooks; there is
no other data path.

## How the host derives everything

There are no plugin-implemented registration or config-update hooks. The host
does all of this from the class:

- **Discovery** — the loader imports built-in plugin packages
  (`app.plugins.{calendar,image,service}`) and each installed plugin's
  `plugin.py`, then registers every `BasePlugin` subclass that declares **its
  own** `metadata` attribute (inherited metadata doesn't count — that's how a
  subclass can reuse an implementation under a new `type_id`, see the
  `ical`/`proton` built-ins). Duplicate `type_id`s keep the first class and
  log an error.
- **Registration** — `plugin_loader.get_plugin_types()` returns each class's
  `metadata` with `plugin_class` and `plugin_type` filled in; the registry
  loader mirrors types into the `plugin_types` DB table (new types default to
  disabled).
- **Instantiation** — `plugin_loader.create_plugin_instance(...)` calls
  `cls(plugin_id=..., name=..., enabled=...)`; callers then apply config via
  `await instance.configure(config)`.
- **Config update** — `apply_plugin_config_update` in
  [instance_manager.py](https://github.com/osterbergsimon/calvin/blob/develop/backend/app/plugins/utils/instance_manager.py)
  builds an `InstanceManagerConfig` from `metadata`
  (multiplicity, fixed id, default name) plus the class's `normalize_config`,
  `validate_config`, `instance_id_for`, and `prepare_instance_config`, and
  routes through `handle_plugin_config_update_generic` (create/update DB row,
  configure the live instance, start/stop as needed).
- **Config values are bare scalars.** The API normalizes legacy
  `{value}`/`{default}` wrappers once at the write boundary
  ([routes/plugins/config.py](https://github.com/osterbergsimon/calvin/blob/develop/backend/app/api/routes/plugins/config.py));
  the DB stores plain values; `self.config` holds plain values.

### HTTP surface per plugin method

| Endpoint | Dispatches to |
|---|---|
| `GET /api/plugins/{instance_id}/data` | `instance.fetch(start_date, end_date)` (service plugins); `409` when the instance is disabled or was stopped on purpose (never restarted by this route); an enabled instance that failed to start (e.g. at boot) is retried, and `503` is returned if that retry fails |
| `GET /api/plugins/{instance_id}/images/{image_id}?w=` | `instance.fetch_image(image_id)` through the display-size disk cache (see [Plugin images](#plugin-images)); public read |
| `POST /api/plugins/{type_id}/fetch` | `instance.fetch()` on each enabled instance of the type |
| `POST /api/plugins/{instance_id}/actions/{name}` | `instance.perform_action(name, params)` after the checks in [Declared actions](#declared-actions); public (no login), body `{"params": {...}}` |
| `POST /api/plugins/{type_id}/test` | `cls.test_connection(config)` |
| `GET /api/plugins/{type_id}/scan?field=` | `cls.scan_options(field)` |
| `POST /api/plugins/{type_id}/scan` | `cls.scan_options_with_config(field, config)`; admin-only, body `{"field", "config", "instance_id"?}` |
| `PUT /api/plugins/{type_id}/config` | `apply_plugin_config_update` (see above) |

## Core code rules (host-side)

1. No `hasattr()`/`getattr()` probing for plugin functionality — go through
   `BasePlugin` and the protocol methods only.
2. `isinstance()` checks before invoking family-specific methods.
3. Never call private methods (`_`-prefixed).
4. Optional methods return `None` when unsupported — check return values.

```python
# CORRECT
if isinstance(plugin, ServicePlugin):
    data = await plugin.fetch()  # None if the plugin has no data path
    if data is not None:
        return data

# WRONG
if hasattr(plugin, "_fetch_meal_plan"):
    data = await plugin._fetch_meal_plan()
```
