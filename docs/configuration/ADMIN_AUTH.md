# Admin authentication

Calvin asks for one admin password before anything that changes the server or
reveals a secret. Viewing the dashboard, and the touch interactions people use
on a kiosk (next photo, switch screen, calendar view, theme), stay open.

## First run

On a fresh install — or after upgrading from a version without admin auth — open
**Settings**. Calvin shows one card: a **setup code** and an admin password to
choose. The password can be any characters, at least 8. Whoever does this first
claims the install, and is signed in immediately. How long that session lasts
depends on the device; see [Sessions](#sessions).

The setup code is what stops someone else on the network from claiming the
install before you do. Calvin generates an 8-character code (shown as
`XXXX-XXXX`) the first time it starts without an admin password and:

- logs it at startup as `Calvin setup code: XXXX-XXXX`, and
- writes it to `setup-code.txt` (mode `0600`) next to `admin-auth.json` in the
  [data directory](DATA_DIR.md).

Enter that code with the new password. The code is single-use: once a password
exists Calvin deletes the file and the code stops working. A restart keeps the
same code until it is used. A wrong code is rate limited like a wrong password
(5 within 60 seconds → `429`, then a cooldown).

Where to read it:

| How Calvin runs | Read the code |
|---|---|
| Docker / Compose | `docker logs calvin` — look for `Calvin setup code:` |
| Unraid | Docker tab → Calvin → Logs, or `docker logs calvin` |
| Pi all-in-one | `sudo journalctl -u calvin-app -n 100` |
| Native / development | the server's terminal output, or `<data dir>/setup-code.txt` |
| Kiosk on the same server | the kiosk's setup screen shows it when the browser reaches Calvin over loopback (`http://localhost:8000`). Through Docker's port mapping the request no longer looks like loopback, so use `docker logs calvin`. |

Kiosks do not open Settings, so the card appears on the server's own screen or a
phone/laptop. The setup code is never returned to a public request.

If you want no window in which another LAN device could claim the install, set
[`CALVIN_ADMIN_PASSWORD`](#calvin_admin_password) before the first start.

## `CALVIN_ADMIN_PASSWORD`

Set this environment variable (Unraid field, Docker Compose, systemd
`Environment=`, or `.env`) to the password you want. On every start Calvin
compares it with the stored password:

- **different** → it replaces the stored password and signs every other session
  out;
- **same** → nothing changes, so a restart does not log anyone out.

An empty or unset value leaves the stored password alone. The value must be at
least 8 characters.

## `CALVIN_SETUP_CODE`

Set this to pre-seed the [one-time setup code](#first-run) instead of letting
Calvin generate one — useful for headless installs where you would rather hand
the owner a known code. Case does not matter and `-`/spaces are ignored, so
`abcd-efgh` matches `ABCD-EFGH`. It is ignored once an admin password exists.
Leave it unset to use the generated code in the log and
`setup-code.txt`.

## Forgot the password

Either:

- delete `<data dir>/admin-auth.json` (override the path with `ADMIN_AUTH_PATH`)
  and restart, then choose a new password in Settings with the new setup code
  from the log; or
- set `CALVIN_ADMIN_PASSWORD` to a new value and restart.

Deleting the file also discards the session-signing secret, so every old cookie
becomes invalid. The file is never in the database, a backup, or
`GET /api/config`; see [Data directory](DATA_DIR.md).

## Sessions

How long you stay signed in depends on where you signed in, and the server
enforces it (the page only mirrors it):

| Where | Signed out after | Renewed by |
| --- | --- | --- |
| A kiosk (a wall screen anyone can walk up to) | 5 minutes without touch, or when the screen goes to sleep | touching the screen |
| A phone or desktop | 30 days without use | using Settings |

A kiosk is recognised by the server, from any of these signals (one is enough):

- the page says it is a kiosk: `kiosk` (its `?kiosk=` id) or `display` (the
  all-in-one kiosk's own display, which opens `?display=kiosk` and has no kiosk
  id) in the sign-in body. This is what covers an all-in-one kiosk;
- the **network address** the sign-in comes from is one a kiosk's polls came from
  in the last two hours (the newest kiosk wins when a lease was reused). A visitor
  at the screen cannot change it. It is ignored for any request that carries a
  proxy header (`Forwarded`, `X-Forwarded-*`, `X-Real-IP`), and such polls never
  register an address, because behind a reverse proxy or NAT every visitor shares
  the proxy's address. A page's own kiosk id beats the address.

All of them can only make a session *shorter*. Lying gains nothing, and a wrong
match only means more sign-ins. The kind is inside the signed cookie, so it cannot
be edited into a longer one. `GET /api/auth/status` and `POST /api/auth/touch`
report the session's kind and idle limit (`session`, `idleSeconds`); the page's
own timer follows them. The page signs out at the limit and the server allows 30
seconds more (the page throttles its touches), so the page always acts first.

The screen going to sleep also ends the kiosk's sessions: the display agent
reports it (`POST /api/kiosks/{id}/screen-sleep`, or `POST /api/screen-sleep` on
an all-in-one kiosk), retrying a failed report a few times. The per-kiosk route
accepts it only from an address that kiosk's own polls came from, and the local
one only from loopback, so someone else on the network cannot sign a kiosk out.
A paired screen proves itself with its own secret instead. An unpaired kiosk that
reaches Calvin through a reverse proxy has neither, so its report is refused; the
agent notes that once, does not retry, and the idle limit still applies. Turning
the display
off from Calvin does the same; and when a display timeout is set the idle limit is
never longer than it. A restart of Calvin forgets a reported sleep, and the idle
limit still applies. A display check started on the kiosk holds its session until
the run ends, so the page does not sign out mid-check.

- Cookie `calvin_admin`: `HttpOnly`, `SameSite=Strict`, `Path=/`, `Max-Age` = the
  limit above (330 or 2592000 seconds).
- Stateless value `v2.<kind>.<kiosk>.<issued>.<last used>.<generation>.<HMAC>`,
  signed with a server secret kept in `admin-auth.json` (mode `0600`, next to the
  kiosk signing key). A cookie from before session kinds existed (400 days, no
  kind) is refused and cleared once, so every browser signs in again one time.
- Changing the password bumps the generation, so every other browser is signed
  out. Sign out just clears the cookie.
- Login failures are limited per peer IP: 5 within 60 seconds → `429`, then a
  60-second cooldown that doubles on each further lockout, capped at 15 minutes.
  The counter is in memory and resets on restart. `X-Forwarded-*` is not trusted;
  behind a proxy everyone shares one bucket.

## Host and Origin checks

**Host (DNS rebinding).** Calvin accepts the normal LAN ways of reaching it:

- IP literals (IPv4 and IPv6), `localhost`, `*.localhost`
- single-label names such as `calvin` or `raspberrypi`
- `.local`, `.lan`, `.home`, `.home.arpa`, `.internal`, `.localdomain`
- the host in `PUBLIC_URL`
- anything listed in `CALVIN_ALLOWED_HOSTS` (comma-separated, case-insensitive;
  `*` turns the check off)

Anything else — `evil.example`, or a name that merely ends in an allowed suffix
like `calvin.local.evil.example` — gets `400` with a plain-text message naming
`CALVIN_ALLOWED_HOSTS` and `PUBLIC_URL`. Set `PUBLIC_URL` when you reach Calvin
through a real domain, or list the name in `CALVIN_ALLOWED_HOSTS`.

**Origin (cross-site writes).** Every unsafe request (`POST`/`PUT`/`PATCH`/
`DELETE`) under `/api` must come from the same host and port as the request's
`Host` header, or from an origin listed in `CORS_ORIGINS`. The scheme is
ignored, so a TLS proxy in front still matches. Requests with no `Origin` (curl,
the kiosk agent) pass; `Sec-Fetch-Site: cross-site` without an `Origin` is
rejected. A refusal is `403 {"detail":{"code":"cross_origin"}}`.
`CORS_ALLOW_ALL` (development only) skips this check.

## What needs the admin password

| Tier | Routes |
|---|---|
| **Public read** | dashboard data and kiosk delivery — `GET /api/config`, `/api/calendar/*`, `/api/images/*`, `/api/plugins*` (except the two admin reads below), `/api/kiosks/*`, `/api/keyboard/*`, `/api/security/*`, `/api/system/*` (except `update/stream`) |
| **Viewer write** (same-origin, no login) | `POST /api/images/next`, `POST /api/images/previous`, `POST /api/calendar/refresh`, `POST /api/plugins/{id}/fetch`, `POST /api/system/display/power/on`, `POST /api/system/display/power/off`, `POST /api/config` (display keys only) |
| **Admin** | every other write, plus `GET /api/backup/*`, `GET /api/config/git/branches`, `GET /api/plugins/{id}/scan`, `GET /api/plugins/local/suggest`, `GET /api/system/update/stream` |

The write policy is default-deny: every `POST`/`PUT`/`PATCH`/`DELETE` needs
admin unless its route is on the short viewer-write list above, so new routes are
protected without anyone remembering to add them. Plugins cannot add routes.

`POST /api/config` accepts these keys without admin, because the dashboard itself
writes them: `dashboardScreensChange` and `dashboardScreens` (screen state only, see
below), `regionsLocked`,
`themeMode`, `selectedTheme`, `darkModeStart`, `darkModeEnd`, `typeTheme`,
`displaySettingsMigrated`. A request that mixes one of them with anything else
(for example `gitBranch`) is rejected as a whole.

The dashboard sends `dashboardScreensChange`: only what was changed on it. Calvin
applies it to the pages as they are stored, so a screen that has not loaded the
newest pages cannot undo them. It holds one or more of:

| Field | Value | Without admin |
|---|---|---|
| `activeScreenId` | the page to show | saved |
| `regionView` | `screenId`, `regionId` and the changed `view` settings (such as month or week, or the card size); `null` goes back to the default | saved |
| `regionSizes` | `screenId` and the new `sizes` by region id, for a whole row or split | `401` |

A change for a page or region that is no longer there is answered `409` and saves
nothing. The key itself is never stored.

`dashboardScreens` is the whole set of pages, as the page editor saves it. Without
admin it saves only the screen state in it: the page shown, the active region of a
page, and the regions' view settings. The pages themselves - names, regions, sizes,
sources, clock bar - need admin. A request that changes only those is answered
`401`; next to a page switch they are left out and the switch is saved.

Pages an admin saves are checked: at most 50 pages, names of at most 200 letters,
8 regions in a row or split, splits 3 levels deep, and 256 KiB in total. Anything
else is a `422`. A household that already has more pages or a longer name can keep
saving them, but not add pages or make that name longer.

An unauthenticated admin request answers
`401 {"detail":{"code":"admin_required"}}`. Before a password exists it answers
`401 {"detail":{"code":"setup_required"}}`. Kiosk dashboards should never see
either.

## Request bodies

A `POST`, `PUT`, `PATCH` or `DELETE` is checked in this order, before the route
reads its body: the Host and Origin checks, the credential the route needs (the
table above), then the size of the body.

| Requests | Largest body |
|---|---|
| Everything not listed below (JSON) | 1 MB |
| `POST /api/images/upload` | 10 MB photo + 1 MB for the form |
| `POST /api/themes/install` | 2 MB file + 64 KB for the form |
| `POST /api/backup/preview`, `POST /api/backup/restore` | 512 MB + 1 MB for the form |
| `POST /api/plugins/inspect`, `POST /api/plugins/install` | the same as a backup |
| `POST /api/mcp` | a 10 MB photo as base64 + 1 MB |
| `POST /api/guest/{token}/uploads` | 25 MB photo + 1 MB for the form |
| `POST /share/{token}/receive` | 256 MB |

A larger body answers `413`. The body is also counted as it arrives, so one
without a `Content-Length` stops at the limit. Two exceptions:

- The guest routes and the theme upload need a `Content-Length` and answer `411`
  without one.
- The share target (`POST /share/{token}/receive`) answers these refusals with a
  `303` back to the share page, with the reason in `?error=`, not with `411` or
  `413`.

The server cuts a body at its declared `Content-Length`, so the bytes after it
are not part of the request. As a second guard for a server that does not, the
body gate answers `400 {"detail":{"code":"length_mismatch"}}` to a longer body.
The code is `backend/app/security/body_gate.py`.

## Screens and pairing

A screen proves which screen it is with its own pairing secret, approved once from
Settings by someone signed in as admin. That secret is **not an API key**: it never
reaches the key store, never counts as a failed key, never reaches the MCP server and
never makes a request admin. The browser keeps a separate signed `calvin_kiosk`
cookie; it is not an admin session and an admin cookie never becomes a kiosk one.

The routes, and who may call them:

| Route | Who |
|---|---|
| `POST /api/kiosks/{id}/pair`, `GET /api/kiosks/{id}/pair`, `POST /api/kiosks/{id}/browser-session` | the screen itself (its secret or its cookie). A browser-only screen may start with `{"browser": true}`. |
| `POST /api/kiosks/pairings` | an admin **session**. An admin API key is refused with `403 session_required`, as key management is. |
| `DELETE /api/kiosks/{id}/pairing` | any admin: a session or an admin key. |
| `POST /api/kiosks/install-codes` | an admin **session**. |

The household choice **Only paired screens** is the config key `kioskPairing`. It is
admin-only and is not one of the display keys the dashboard may write. The list of
removed screen ids (`kioskRemoved`) is written by Calvin itself, never by a settings
update.

What does not change: `GET /api/kiosks/{id}/config` never answers `401`, so an
unpaired screen keeps its dashboard. `GET /api/kiosks/{id}/display-check` also stays a
public read, and its run id is not a protection on its own; on a paired or
required-mode screen the report is protected by the screen's own secret.

## API keys

Apps and scripts (Home Assistant, a cron job) can use Calvin without the admin
password by sending a key. Create, list and revoke keys in **Settings › Security
› API keys**, or through the API below.

```bash
curl -H "Authorization: Bearer clv_YOUR_KEY_HERE" http://calvin.local:8000/api/backup/files
curl -X POST -H "Authorization: Bearer clv_YOUR_KEY_HERE" \
     -H "Content-Type: application/json" -d '{"showUI": true}' \
     http://calvin.local:8000/api/config
```

Scopes form a ladder, `host` ⊇ `admin` ⊇ `read`:

| Scope | May do |
|---|---|
| `read` | Every public `GET`, but not the admin-only reads (backup export and files, scans, git branches, update stream): those need `admin`. The viewer writes anonymous callers have (next/previous photo, calendar refresh, display power, display settings in `POST /api/config`) work too. Every other unsafe method (`POST`/`PUT`/`PATCH`/`DELETE`) is refused. |
| `admin` | Everything a signed-in admin may do, except the host-acting routes below. |
| `host` | `admin`, plus the host-acting routes that anonymous viewers can't call: `POST /api/system/update`, `/reboot`, `/restart-backend`, `/restart-frontend`, `/reload-ui`, `/display/timeout/configure`. |

### Limited keys

A key can instead be limited to named permissions. Today there is one:

| Permission | Shown as | Opens |
|---|---|---|
| `screens.power` | Turn screens on and off | `PUT` and `GET /api/kiosks/{kiosk_id}/screen-power` |

A limited key gets what an anonymous caller gets (public `GET`s and the viewer
writes) plus exactly the routes its permissions open. It never gets the
admin-only reads, any other unsafe method, the host-acting routes or the
[MCP server](../integrations/MCP.md) (`403 insufficient_scope`, "This API key is
limited to: Turn screens on and off."). Make one with
`POST /api/auth/keys {"name": "Homey", "scope": "read", "permissions": ["screens.power"]}`
(any other scope with `permissions`, an empty list or an unknown name is a
`422`), or pick **Turn screens on and off** in Settings. The key list shows
`permissions` and `limited` for every key. See
[Home automation](../integrations/HOME_AUTOMATION.md) for the screen-power call.

A limited key is stored as a `read` key with a `permissions` list in
`api-keys.json`, and keys without the field behave exactly as before. If you
roll back to a Calvin release from before limited keys, the file still loads:
the limited key becomes an ordinary read key that can no longer switch screens,
and every other key keeps working. A permission name a newer Calvin wrote and
this one doesn't know is ignored for that key, never removed from the file.

A `host` key does not bypass `CALVIN_HOST_CONTROL`: with it off, host routes
answer `409 host_control_disabled` for everyone, keys included, and creating a
`host` key is refused with `403 host_control_disabled`. A key never gets less than an anonymous caller (display power on/off stay open
to every key, subject to `CALVIN_HOST_CONTROL`). A key of too low a scope
gets `403 insufficient_scope`.

Rules:

- The key goes in the `Authorization: Bearer` header only, never in the URL. A
  bearer request ignores any cookie. A malformed, unknown or revoked key answers
  `401 invalid_api_key`, even on public routes: it never falls back to anonymous.
- Keys cannot manage keys. `GET`/`POST /api/auth/keys` and
  `DELETE /api/auth/keys/{id}` need an admin **session** (the cookie); a key of
  any scope gets `403 session_required`. Changing the admin password needs the
  session too.
- `POST /api/auth/keys {"name", "scope"}` returns `201 {"key": {...}, "secret"}`.
  The secret (`clv_` + 43 URL-safe characters) is shown only in that response.
  `409` for a duplicate name (case-insensitive), `422` for an unknown scope or a
  name that is empty or over 40 characters. `GET` returns
  `{"keys": [{id, name, scope, prefix, createdAt, lastUsedAt, permissions, limited}]}`,
  never the secret.
- Revoking (`DELETE`, `204`) takes effect on the very next request.
- **Changing the admin password does not revoke keys.** Revoke them one by one.
- Bearer requests skip the cookie Origin/CSRF check (a header can't be forged
  cross-site) but still get the Host check. Failed bearer attempts are rate
  limited per IP like logins (5 in a minute, then `429` with `Retry-After`), in
  their own counter, so a stale script can't lock you out of the password form.
- Only a SHA-256 of each secret is stored, in `api-keys.json` next to
  `admin-auth.json` (mode 0600). `last_used_at` is updated at most once a minute
  per key. Key-shaped strings are redacted from the logs.
- Deleting `api-keys.json` revokes every key.

## Limits

- Calvin is normally served over plain HTTP on the LAN; TLS remains a reverse
  proxy job.
- Anyone on the LAN can still switch pages, change a region's view settings and
  change the theme. That is deliberate: display state is writable without a password,
  but code, secrets and backups are not.
- One password, no usernames or multiple admins. API keys are the only other credential.
- Installed plugins run in the server process, as before. An upload is first
  imported once in a short-lived child interpreter
  (`python -I -m app.plugins.check_plugin`), so a plugin that crashes, calls
  `sys.exit()` or hangs at import is rejected without the server importing it.
  The child runs as the same user: that is a "don't load rejected code into the
  server" guard, not a sandbox.
