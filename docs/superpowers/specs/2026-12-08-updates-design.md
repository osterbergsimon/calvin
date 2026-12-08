# Updates: plugin version requirement, kiosk auto-update, plugin updates (calvin-nzhd)

Status: design (calvin-nzhd.4, CLV-551). Docs only. It fixes the mechanics for the three build lanes the owner
ordered on 2026-12-08: 1) the required Calvin version for plugins (calvin-nzhd.1), 2) kiosk auto-update
(calvin-nzhd.2), 3) plugin update-available, one-click update and opt-in auto-update (calvin-nzhd.3). The
section [What a person sees](#5-what-a-person-sees) fixes the Settings copy, with one mock per new state in
[docs/design/mocks/updates/](../../design/mocks/updates/index.html). Open questions for the owner, each with a
default, are at the end.

## 1. Where things stand (develop @ 52c92ed2)

These facts drive the decisions below. File references are to this commit.

**Plugins.**

- The catalog is the official calvin-plugins repository (`DEFAULT_PLUGIN_CATALOG_REPO` in
  `backend/app/config.py`), read at the head of `main`: the frontend asks
  `POST /api/plugins/github/enumerate`, which downloads the whole repository zip and lists `plugins.json`
  plus each `plugin.json` (`PluginInstaller.enumerate_plugins_from_repo`). Nothing caches it server-side and
  nothing checks it on a schedule.
- `plugin.json`'s `requirements` holds `config_required`, `permissions` and the legacy `restart_required`
  ([PLUGIN_PACKAGE_FORMAT.md](../../plugins/PLUGIN_PACKAGE_FORMAT.md#requirements)). **Nothing reads a
  Calvin version.** Mealie 2.2.0 (calvin-plugins branch `cpl-14-mealie-layouts`) already declares
  `"requirements": {"calvin": ">=0.1.0-rc.4"}` because it needs the `spotlight` kind and display variants.
- The loader skips a plugin whose `api_version` is not 1 and records a load error
  (`PluginLoader.load_installed_plugins`). Load errors are not shown in Settings › Plugins.
- Settings › Plugins already offers **Update to v…** on an installed card when the official catalog has a
  newer version (`catalogUpdates` in `PluginsCategory.vue`, `isNewerVersion` in `utils/pluginVersions.js`).
  That button calls the install route **without** `force`, so it always ends in "Plugin … is already
  installed". The catalog list's **Reinstall** calls it **with** `force`, which uninstalls the old copy
  (directory and pip packages) **before** it tries the new one: if the new one fails its check, the plugin is
  gone and its sources point at nothing.
- Dependencies go into one persistent target on the data volume (`<data dir>/python/<major>.<minor>/`), shared
  by all plugins; `_installed_packages` in the stored manifest records what one install added, by name only.
- Every install is checked in a child interpreter (`run_isolated_plugin_check`) and again after load
  (`_validate_just_installed_plugin`); a failure rolls back the install.

**Calvin's own version.**

- `app.__version__` (release-please bumps it) is `0.1.0-rc.3`. `app.version.get_version()` prefers the
  image's `CALVIN_VERSION`, which `docker-build.yml` sets **only for tag builds**. Develop images and
  checkouts report `__version__`, which lags: a develop build after rc.3 carries rc.4's features and says
  `0.1.0-rc.3`. Hosts update from `develop` by default (`scripts/update-calvin.sh`, `GIT_BRANCH=develop`).

**Kiosks.**

- The bundle version is the first 16 hex of a sha256 over the bundle files' names and hashes
  (`kiosk_bundle._version_from`). It has no order: "newer" can only mean "different from the server's".
- Every config poll (about once a minute) returns `agentAvailableVersion` and `agentUpdateRequested`. The
  agent fires `calvin-kiosk-update.service` only when the flag is set and its version differs
  (`maybe_update`); the flag is set by `POST /api/kiosks/{id}/update` (Settings' **Update** button) and is
  cleared once the kiosk reports the available version.
- `update-kiosk.sh` already: verifies the manifest's HMAC **when a key is on the kiosk** (no key means "trust
  the LAN"), checks every file's sha256 against the manifest, `py_compile`s the Python files, `bash -n`s the
  scripts, self-checks a new updater, pins names, modes and target paths, backs up the files it changes,
  swaps them, restarts only affected units, and rolls back when the agent is not active with a fresh ready
  marker within 30 s. It records `{status, phase, message}`, which the agent reports and Settings shows.
- The signing key reaches a kiosk only when setup is given `--signing-key(-file)`. Many kiosks have none.
- The household time zone is the config key `timezone`; a screen's schedule (`screen_power`) says when it is
  off.

## 2. Required Calvin version (calvin-nzhd.1)

### 2.1 Field and syntax

**Decision: `requirements.calvin` in `plugin.json`, a version specifier with only `>=` and `<` clauses,
comma-separated.** Examples: `">=0.1.0-rc.4"`, `">=0.2.0, <0.4.0"`. Versions are written the way Calvin
writes its own (semver spelling, `0.1.0-rc.4`). Absent means "any Calvin that speaks `api_version` 1".

- Why not a bare minimum (`"min_calvin": "0.1.0-rc.4"`): Mealie 2.2.0 already ships the specifier form, and
  an upper bound will be needed once Calvin removes something a plugin relies on without bumping
  `api_version`. Why not `^`/`~`: Python's `packaging` does not parse them and they add nothing here.
- Comparison uses `packaging.specifiers.SpecifierSet(...).contains(version, prereleases=True)` on PEP 440
  normal forms (`0.1.0-rc.4` reads as `0.1.0rc4`). That gives the order release-please produces:
  `rc.3 < rc.4 < rc.10 < 0.1.0 < 0.1.1-rc.1`. `prereleases=True` is required, otherwise `>=0.1.0` would refuse
  `0.2.0-rc.1`. `packaging` becomes a direct dependency in `pyproject.toml` (today it is only transitive).
- Anything else (`==`, `~=`, `^`, an unparsable version) is refused by the calvin-plugins validator, and
  Calvin reads it as **not met**, with the reason "This plugin's version requirement can't be read."
- `plugins.json` repeats it per entry as `"calvin"`, so a listing never needs each manifest. The calvin-plugins
  validator fails when the two differ.

### 2.2 What Calvin compares against

**Decision: a release build compares `get_version()`. A development build meets every requirement.**

- A **release build** is an image built from a `v*` tag (`CALVIN_VERSION` set) or a checkout whose `HEAD` is the
  tag `v{__version__}` (checked once, cached, like `get_revision`).
- Everything else is a **development build**: develop images (`docker-build.yml` adds `CALVIN_CHANNEL=develop`
  as a build arg; the lane adds it) and checkouts off a tag. Develop always contains the latest release, and
  its `__version__` lags, so comparing it would refuse Mealie 2.2.0 on exactly the hosts that can run it. The
  install-time child check and load check still stop a plugin that really needs a host it does not have.
- `GET /api/system/version` (or the existing System readout) gains `channel: "release" | "development"` so
  Settings can say why nothing was refused.

### 2.3 Where it is enforced

| Point | What happens when the requirement is not met |
| --- | --- |
| Catalog listing (`enumerate`, and the server-side catalog of §4.1) | Each entry gains `requires_calvin` and `compatible: bool`. Not hidden: the row says why it can't be added. |
| Install (GitHub, local folder, zip upload, provider picker) | Refused **before anything on disk changes**: 409 `plugin_needs_newer_calvin` with `{requires, running}`. A forced reinstall checks first, then uninstalls (fixes the data-loss path in §1). |
| Update (one-click and automatic) | Calvin picks the newest catalog version that **is** met (§4.1); when none is newer than the installed one, it offers no update and says a newer version needs a newer Calvin. |
| Load at startup and on reload | Beside the `api_version` check: the plugin is not imported, its load error is `needs_calvin` with the specifier. Files, instances and their config stay untouched. |

### 2.4 An installed plugin that no longer qualifies

This happens after restoring a backup onto an older Calvin, or a manual downgrade. The plugin is **kept and
turned off, never removed**: it is not imported, its instances keep their config and show as off, and Settings
› Plugins says so (state P3 in §5). When Calvin is updated, the next start loads it again with no step from
the person. When the catalog has an older version that is met (§4.1 `releases`), the card offers it.

### 2.5 Mealie 2.2.0 merging to calvin-plugins main

What each Calvin does with `main` once Mealie 2.2.0 is there:

| Calvin | Install Mealie | Installed Mealie 2.1.0 | Risk |
| --- | --- | --- | --- |
| rc.3 release (no requirement check) | 2.2.0 fails its check and is rolled back; nothing remains | "Update to v2.2.0" fails with "already installed" (harmless); **Reinstall** in the catalog list deletes 2.1.0, then 2.2.0 fails: Mealie is gone | Reinstall path |
| develop today (no check, has spotlight) | works | works (Reinstall) | none |
| rc.4 or develop with calvin-nzhd.1 | works | update offered and works (calvin-nzhd.3) | none |
| a later release that drops something | refused with the reason | kept, off, reason shown | none |

**Recommendation:** merge Mealie 2.2.0 to `main` only after rc.4 is tagged with calvin-nzhd.1 in it, bump
calvin-plugins' `CALVIN_REF` to `v0.1.0-rc.4` in the same PR, and tag the current Mealie as `mealie-v2.1.0`
first so `releases` (§4.1) can offer it to any Calvin that can't run 2.2.0. rc.3 cannot be changed after the
fact; its one bad path (Reinstall on an installed Mealie) is a deliberate click in the repository browser,
and the rc.4 release notes tell rc.3 households to update Calvin before touching Mealie.

## 3. Kiosk auto-update (calvin-nzhd.2)

### 3.1 Trigger

**Decision: the server decides, by setting the update flag kiosks already obey.** A server job (every
minute, beside the display power scheduler) sets a kiosk's `_agentUpdateRequested` when all hold:

1. the kiosk's reported `agent_version` differs from `kiosk_bundle.bundle_version()`;
2. automatic updates are on for that screen (§3.2);
3. the screen can verify a signed bundle (§3.7);
4. its update time has come (§3.3) and its turn in the rollout has come (§3.4);
5. the updater has not recorded this bundle version as failed on this kiosk (`last_failed_version`, already
   reported as `agent_update_status`/`message`), and the server has not marked it as failed (§3.5).

Because the trigger is the existing flag, an agent from before this work follows it too; nothing about the
poll changes. A kiosk **ahead** of the server (the server was rolled back) gets the server's bundle: the
server's bundle is the truth, there is no "newer".

### 3.2 On or off, per screen

A screen setting `agentAutoUpdate` (household default plus a screen's override, the same layers as every
screen setting). **Default: on.** A screen that cannot verify a signed bundle shows the switch disabled with
the reason (state K5). The manual **Update** button stays and ignores the switch, the time and the rollout.

### 3.3 When: at night or while the screen is off

An update may start when **either** holds, in the household time zone (`timezone`; the screen's own zone if
it sets one):

- the screen is scheduled off right now (`screen_power` in Schedule mode, past the off boundary by at least
  10 minutes and at least 20 minutes before the next on boundary), or
- it is inside the household update window, `updateWindow`, **default 03:00–05:00**.

A window that has started is not used once it has less than 20 minutes left. Settings shows the next start as
"tonight" or "when the screen turns off".

### 3.4 Staged rollout

**Decision: one screen first, the rest a night later.**

- The first screen is the first in the Screens list that is on, paired and eligible. It updates in its first
  window.
- The others become due when the first has reported the new version, its update ended `success`, and it has
  polled normally for **20 hours** since (so a night and a day of use). They then update in their own next
  window, one at a time (the job never has two screens updating at once).
- When the first screen's update fails or rolls back, the rest hold for that bundle version. A later bundle
  version starts the rollout again.
- A household with one screen skips the wait.

### 3.5 Health check and automatic rollback

Today's check (agent active and a fresh ready marker within 30 s) stays as **phase 1**. Added:

- **Phase 2, settle (10 minutes).** The updater, before it exits, starts a transient timer
  (`systemd-run --on-active=10min … update-kiosk.sh --confirm`). The new agent writes
  `agent-confirmed.json` with the version once it has (a) completed three config polls that the server
  answered, and (b) seen the kiosk browser unit active (when the update restarted it). `--confirm` finds the
  confirmation or rolls back.
- **Keep the previous agent.** The backup becomes `agent-previous/` with the whole previous file set and its
  receipt, not only the files that changed, and it is kept until the **next** confirmed update. Rollback
  installs it, restarts the same units and writes `status: error, phase: rollback`.
- **Server side.** When an auto-requested kiosk has not polled for 15 minutes after the request, the server
  records `agent_update_status = "error"`, `message = "didn't come back after the update"`, holds the rollout
  and logs a warning. It cannot fix the kiosk; the kiosk's own timer does.
- A version that failed is not retried automatically. **Try again** in Settings clears the mark.

### 3.6 What the screen does during it

- An agent-only change (most bundles): nothing visible. The panel keeps its power state: restarting the agent
  must never turn the panel on (a test pins it).
- A change to the browser's flags or the kiosk unit restarts the browser: a few seconds of black, then the
  dashboard. That is why it waits for an off or night window.
- Compositor units are never restarted (they apply at the next reboot, as today). Auto-update never reboots,
  never changes the OS and never runs apt.

### 3.7 Security: never run an unverified bundle

- **Decision: automatic updates need a signature the kiosk can check.** Per-file sha256 against the manifest
  stays; the manifest's signature is what an attacker on the LAN cannot forge.
- **Decision: the key stays the HMAC key of
  [2026-07-16-kiosk-manifest-signing-design.md](2026-07-16-kiosk-manifest-signing-design.md)**, baked into a
  kiosk out of band at setup (`--signing-key-file`), never served over the network. That spec rejected
  public-key signatures (no native crypto library on the kiosk) and any trust-on-first-use window; nothing
  here changes those reasons, so an unattended update leans on the same key a manual one already checks.
- **A kiosk without the key never updates automatically.** Today the updater falls back to "trust the LAN"
  when no key is configured; that stays for the manual button only. The agent reports a feature
  `signed-updates` when `/etc/default/calvin-kiosk-signing` holds a key, and only those kiosks are eligible
  (§3.1 point 3). For the unattended path the updater also gets `--require-signature`, which the agent passes
  when the update was not asked for by a person (the server sends `agentUpdateAuto: true` beside the flag):
  with it, a missing key or a missing signature is an error, never a fallback.
- Settings says what to do for a kiosk without the key (K5): set it up again with the key, as the setup
  guide already describes.
- Ed25519 with openssl's CLI (`openssl pkeyutl -verify -rawin`, OpenSSL 3 on Bookworm) would avoid the
  Python library the earlier spec worried about, and would let a key sit on every kiosk without letting one
  kiosk forge for another; it is open question 6, not part of these lanes.

### 3.8 Logging

- Kiosk: the updater writes to the journal (`journalctl -u calvin-kiosk-update`), phases and outcome in
  `agent-update-state.json` as today, plus `agent-previous/receipt.json`.
- Server: one info line per auto-request (`kiosk {id}: auto-update {from} -> {to}`), per outcome and per
  rollout hold. The registry adds `agent_updated_at`, `agent_previous_version` and
  `agent_update_auto: bool`, so Settings can say "Updated automatically last night".

## 4. Plugin updates (calvin-nzhd.3)

### 4.1 How Calvin learns of a newer version

- A **server-side catalog cache**: the server fetches the official catalog's `plugins.json` (the raw file at the
  branch head over HTTPS, not the whole zip) once a day inside the update window, when Settings › Plugins
  opens (at most every 10 minutes), and after Calvin itself updates. It stores id, name, version, `calvin`
  and `releases` in `<data dir>/plugin-catalog.json` with the time read. A failed read keeps the last cache.
- `plugins.json` entries may list **older releases** a Calvin can fall back to:
  `"releases": [{"version": "2.1.0", "calvin": ">=0.1.0-rc.1", "ref": "mealie-v2.1.0"}]`. `ref` is a tag
  in the catalog repository. Calvin's choice for each installed plugin is the **newest version whose `calvin`
  is met**; when that is newer than the installed one, an update is available.
- `GET /api/plugins/updates` returns, per installed plugin: `installed`, `available` (or null),
  `newest` and `newest_requires` when the newest is not met, `auto` (§4.4), `last_result`. Settings reads
  this instead of comparing in the browser; `isNewerVersion` stays for the catalog list.
- Only the official catalog feeds updates. A plugin installed from another repository, a folder or a zip shows
  no update; its card says "Installed from a file" or the repository name.

### 4.2 One-click update, keeping sources and settings

**Decision: stage, check, then swap; the old copy is moved aside, never deleted first.**

1. Download the catalog at the chosen ref, extract the plugin to `<plugins dir>/.staging/{id}/`.
2. Check the manifest: same `id`, `api_version` 1, version newer, `calvin` met (§2).
3. Record the dependencies: for each package in the old `_installed_packages`, its installed version
   (`importlib.metadata` in the target), as `name==version`.
4. Install the new `dependencies.packages` into the target.
5. Run the child check on the **staged** directory, and in the same child validate every stored instance
   config against the new `instance_config_schema` (required fields, `validate_config`). A new required field
   with no default fails here, and the reason names the field.
6. Swap: unload the old module, rename `{id}` to `.previous/{id}`, rename `.staging/{id}` to `{id}` (same
   filesystem, so both renames are atomic), load, `_validate_just_installed_plugin`, re-register the type, and
   reconfigure the existing instances with their stored config.
7. Instances, their ids, their config (secrets included) and their place on every screen stay as they were:
   they live in the database keyed by instance id, and the update never touches them.

### 4.3 Rollback

- Any failure in steps 1–6 restores the old copy (rename back), reinstalls the recorded `name==version`
  packages, removes packages the new version added that no other plugin declares
  (`_packages_required_by_others`), reloads the old module and reports `last_result: {status: "rolled_back",
  version, reason}`. Nothing is shown as updated.
- "Contract tests" on the device are the checks above: the child import, the metadata validation and the
  instance config validation. The repository's pytest suite is not shipped with a plugin (`files.exclude`)
  and does not run on the device.
- After a successful update each enabled instance fetches once. A failed first fetch does **not** roll back
  (the service may be down tonight); the card says which source could not fetch, and offers **Go back to
  2.1.0** while `.previous/{id}` exists (7 days, or until the next update).

### 4.4 Opt-in automatic updates

- **Decision: one household switch, Settings › Plugins › "Update plugins automatically", default off**, plus a
  per-plugin exception in the plugin's settings, "Don't update this one automatically". Per-plugin switches
  alone would make the common case (all on) a chore; a global switch alone leaves no way to hold one plugin.
- Applied inside the update window (§3.3's `updateWindow`, household zone), one plugin at a time, through the
  installer lock, never while a manual install runs. A plugin with dependencies to install is updated like
  any other: the switch is the consent the pip warning asks for at a manual install, and the Settings text
  says so.
- A version that rolled back is not tried again automatically; a newer version, or **Try again**, does.
- Every automatic update is logged (`plugin {id}: auto-update {from} -> {to}: ok|rolled back: reason`) and
  shown on the card for 7 days.

## 5. What a person sees

Copy follows [no-developer-words](../../design/2026-10-31-no-developer-words.md) and
[plugin-copy](../../design/2026-10-31-plugin-copy.md): plain verbs, sentence case, the version only where the
person compares two. Mocks: [docs/design/mocks/updates/](../../design/mocks/updates/index.html), each state
at 390 and 1280 px, light and dark side by side, PNGs in `png/` named `<state>-<width>.png` (`p1-390.png` … `k6-1280.png`); `index.html?s=<state>` shows one. They reuse today's blocks: `PluginCard` (ListRow, Tag,
Button, ToggleSwitch), `SettingRow`, `SettingsSection`, `InlineNote` with its tones, and the Screens
`ScreenSoftwareSection`. No new token and no new component.

### 5.1 Settings › Plugins

| State | Where | Copy |
| --- | --- | --- |
| P1 Update available | installed card | today's meta line and button **Update to v2.2.0** (exists; fixed to work, §4.2); while it runs the button says "Updating…" |
| P2 Newer version needs a newer Calvin | installed card | note: "Version 2.2.0 needs a newer Calvin (0.1.0-rc.4 or later)." link **Update Calvin** (System › Updates). No update button. |
| P3 Turned off: needs a newer Calvin | installed card, warn tone | "Off until Calvin is updated. This version needs Calvin 0.1.0-rc.4 or later. Its sources are kept." link **Update Calvin**; **Install 2.1.0 instead** when the catalog has a release that is met |
| P4 Can't add from the catalog | catalog row | **Add** disabled; "Needs Calvin 0.1.0-rc.4 or later." |
| P5 Update didn't work | installed card, err tone | "Couldn't update to 2.2.0, so 2.1.0 is still in use. Kitchen menu needs a value for Layout." button **Try again** |
| P6 Updated | installed card, ok tone, 7 days | "Updated to 2.2.0 last night." or "Updated to 2.2.0." Link **Go back to 2.1.0** while the old copy is kept |
| P7 Automatic updates | top of Plugins, and in a plugin's settings | Row "Update plugins automatically", switch, description "New versions install at night, between 03:00 and 05:00. A version that doesn't work is undone. Plugins that need extra Python packages get them too." Per plugin: "Don't update this one automatically", described "Mealie stays at 2.1.0 until you press Update." |

### 5.2 A screen's settings › Software

| State | Copy |
| --- | --- |
| K1 Automatic, up to date | Row "Update automatically", switch on, "At night, or while this screen is off. One screen goes first; the rest follow a day later." Software line as today ("… up to date") |
| K2 Waiting for its time | today's line ("… e4f5a6b available") and a note: "It will install tonight." (or "It will install when the screen turns off."). Button **Update now** |
| K3 Waiting for the first screen | today's line and a note: "It will install after Hallway has run it for a day." Button **Update now** |
| K4 Went back | err tone: "Update to e4f5a6b didn't settle, so this screen went back to a1b2c3d. It won't try that version again on its own." Button **Try again** |
| K5 Can't update automatically | switch disabled; note: "This screen has no update key, so it can't check that updates come from your Calvin. It only updates when you press Update." link **How to add the key** ([KIOSK_INSTALL.md step 0](../../setup/KIOSK_INSTALL.md#step-0-get-the-signing-key-from-the-server-recommended)) |
| K6 Updated | ok tone: "Updated to e4f5a6b last night." |

### 5.3 Plan (no new direction)

Tokens reused: `--bg-0/1/2`, `--ink/-2/-3`, `--line/-soft`, `--focus` (the one orange, on the primary
action and the on switch), `--ok/-text`, `--warn/-text`, `--err/-text`, `--text-meta/-body/-label`,
`--gap-*`, `--radius-control/-card/-panel`. Principles:

1. **A state is one sentence on the row it is about.** No banners, no badges that count.
2. **Say what stays.** Every failure names what is still running ("so 2.1.0 is still in use").
3. **One action per state**, and the action names its outcome ("Update to 2.2.0", "Go back to 2.1.0").
4. **Nothing moves under the finger.** The note replaces the meta line in place; the button keeps its slot.
5. **Orange is only the action.** Waiting and done are neutral or ok tone, never orange.

## 6. Build lanes

Each lane is one PR to develop, in this order. calvin-plugins changes are their own CPL lanes.

1. **calvin-nzhd.1 — required Calvin version.** `app/plugins/compat.py` (parse, met/not met, release vs
   development build), `packaging` direct dependency, `CALVIN_CHANNEL` build arg; checks in
   `plugin_installer` (before any disk change, forced reinstall included), the loader (`needs_calvin` load
   error), `enumerate` (`requires_calvin`, `compatible`), the installed list (`needs_calvin` state and load
   errors surfaced). Frontend: P2–P4 in `PluginCard` and the catalog row. Docs:
   PLUGIN_PACKAGE_FORMAT `requirements.calvin`. Tests: specifier table (rc order, release over rc, upper
   bound, unparsable), development build passes, install refused with nothing on disk, forced reinstall keeps
   the old copy, loader skips and keeps instances, enumerate flags, frontend unit and a11y. **Then:** CPL lane
   for the validator (syntax, `plugins.json` mirror), `mealie-v2.1.0` tag, `releases`, Mealie 2.2.0 to main
   and `CALVIN_REF` after rc.4 (§2.5).
2. **calvin-nzhd.2 — kiosk auto-update**, two PRs:
   - **2a signed-only unattended path.** `update-kiosk.sh --require-signature`, the agent's
     `signed-updates` feature and `agentUpdateAuto` handling, `agent-previous/` (whole previous set) and the
     phase-2 settle timer with `--confirm`, the agent's confirmation file, panel power kept across an agent
     restart. Tests: bats for require-signature (no key, no signature, bad signature, good), confirm and
     rollback from `agent-previous/`; agent tests. Highest-risk paths (`kiosk_*`, `scripts/*.sh`,
     `deploy/kiosk-agent`).
   - **2b the server's schedule and Settings.** `agentAutoUpdate` and `updateWindow` settings, the server job
     (§3.1–3.4), `agentUpdateAuto` in the poll, the didn't-come-back mark, registry columns (Alembic),
     Settings K1–K6. Tests: job unit tests with a fake clock (window, scheduled-off, rollout wait, hold after a
     failure, one at a time, no key means never), routes, frontend unit and a11y.
3. **calvin-nzhd.3 — plugin updates**, two PRs:
   - **3a update-available and one-click.** Catalog cache and `releases`, `GET /api/plugins/updates`, the
     staged update and rollback (§4.2–4.3) replacing uninstall-then-install, **Go back**, P1/P5/P6. Tests:
     staged update keeps instances and config, every failure step rolls back files and packages, required
     new field refused with its name, `.previous` expiry, first-fetch failure kept, routes, frontend.
   - **3b opt-in auto-update.** `pluginAutoUpdate` and per-plugin hold, the nightly job, no retry of a failed
     version, logging, P7. Tests: job with a fake clock, hold respected, failed version skipped.

## 7. Open questions for the owner

Each has the default the lanes build if no answer comes.

1. **Development builds and requirements.** Default: a development build meets every requirement (§2.2).
2. **Kiosk auto-update default.** Default: on, for screens that can verify a signed bundle.
3. **Plugin auto-update shape.** Default: one household switch, off, with a per-plugin "Don't update this one
   automatically".
4. **The update window.** Default: 03:00–05:00 household time, plus any time a screen is scheduled off.
5. **Rollout.** Default: the first screen in the list goes first; the rest follow after 20 hours.
6. **Signatures.** Default: keep the HMAC key baked at setup and require it for automatic updates; the
   manual button keeps today's behaviour. Asked: should a later lane add Ed25519 verified by openssl's CLI,
   with the public key still baked at setup (no trust on first use)?
7. **Older plugin versions.** Default: calvin-plugins tags each plugin release and lists fallbacks in
   `releases`; Calvin offers the newest version it can run.
8. **Mealie 2.2.0 timing.** Default: merge to calvin-plugins main after rc.4 is tagged with calvin-nzhd.1.
9. **Keep the previous plugin copy.** Default: 7 days, for **Go back**.
10. **A failed first fetch after a plugin update.** Default: keep the update and say so; never roll back for
    a source that can't be reached.
