# Plugin Persistence and Lifecycle

How plugins are persisted, what happens at install/uninstall, and how load
errors surface. Under plugin contract 1.0 **installation is live — no server
restart is required** at any point.

## How Plugins Are Persisted

Two database tables:

### 1. Plugin types (`plugin_types` table)

One row per plugin type, mirrored from the loader's registry by
[registry/loader.py](https://github.com/osterbergsimon/calvin/blob/develop/backend/app/plugins/registry/loader.py):

- `type_id` — unique identifier (e.g. `google`, `local`, `mealie`)
- `plugin_type` — family (`calendar`, `image`, `service`, `backend`, `theme`)
- `name`, `description`, `version` — from `PluginMetadata`
- `common_config_schema` — merged with any user-set values (user values win)
- `enabled` — whether the type is available (its instances can run and it is offered in
  pickers). Seeded once, when the row is first created: **built-in** types (shipped under
  `app/plugins/`) start **enabled** so a fresh install works out of the box; **installed**
  plugins start disabled and the Plugins screen switches them on right after install. After
  that the user's toggle sticks across restarts. Each instance also has its own `enabled`.
- `error_message` — set when the type failed to load, cleared on success

### 2. Plugin instances (`plugins` table)

One row per configured instance:

- `id` — instance id (fixed for single-instance plugins, identity-hash or
  config-hash otherwise — see `instance_id_for` in
  [PLUGIN_INTERFACE.md](PLUGIN_INTERFACE.md))
- `type_id`, `plugin_type`, `name`, `version`, `enabled`
- `config` — instance config as **bare scalar** values (JSON)

Instance rows are written by the host-side config-update flow
(`apply_plugin_config_update`); plugins never touch these tables directly.

## Install Lifecycle

`POST /api/plugins/install` (or install-from-GitHub) runs the whole chain
synchronously — when the call returns success, the plugin is usable:

1. **Validate + copy.** The package is validated
   ([PLUGIN_PACKAGE_FORMAT.md](PLUGIN_PACKAGE_FORMAT.md)) — including the
   required `api_version` — and extracted to
   `backend/data/plugins/{plugin_id}/`. Frontend assets stay inside that
   directory and are served at `/api/plugins/{plugin_id}/static/{asset}`.
2. **Pip dependencies.** `dependencies.packages` are installed into the
   persistent target on the data volume
   (`<data dir>/python/<major>.<minor>/site-packages`), which is appended to
   `sys.path` so core packages keep winning on conflicts. Any failure rolls
   the plugin directory back and fails the install.
3. **Import + discover.** The loader imports `plugin.py` and registers every
   `BasePlugin` subclass that declares a `metadata = PluginMetadata(...)`
   attribute. `PluginMetadata` is validated at class-definition time, so a
   bad `display_schema.kind` or a retired display key raises **here**.
4. **Validate the result.** If the module failed to import, recorded a load
   error, or declared no plugin class, the install **rolls back**
   (directory removed) and the API returns HTTP 400 with the reason.
5. **DB registration.** The new type is registered in `plugin_types`
   (disabled by default) via `load_plugin_types_for_single`, and a
   `plugin_installed` event is emitted.
6. **Visible immediately.** The type appears in `GET /api/plugins` and the
   settings UI right away. Enable it, configure an instance, done.

## Forced Reinstall

Installing over an installed plugin with `"force": true` (the GitHub and the local-path
install routes; a zip upload has no such option) changes the version **without a
restart**. The old version keeps serving until the new one is ready:

1. The old copy is moved aside and the new one goes through steps 1 and 2 above, then is
   imported in a child process.
2. The loader takes the old version out, with `plugin.py` **and** the plugin's own helper
   modules, and imports the new files. Types keep their place in the plugin list.
3. A new object is built for each of the plugin's instances, from its stored config, and
   for each enabled instance that had none (the old version did not load, or did not have
   its type). Nothing is started yet.
4. The type is registered and the old copy is deleted. **From here on the new version is
   final**: nothing a plugin does can undo it, and a restart keeps it.
5. The new objects take the old ones' places, all at once. Instance ids, names, config,
   enabled state, a deliberate stop and order stay, so pages that show them need no change.
6. Each instance restarts, independently of the others: the old object is shut down
   (scheduled job, event subscriptions, `stop_worker()`, `cleanup()`) **before** its
   replacement starts, so the two never hold the same connection. Cached images and
   calendar events are dropped.

If anything fails before step 4 is done, the request fails and the old version goes back, on
disk and in memory; its instances never stopped. `configure()` must therefore be safe to
call while an older instance still runs: open connections in `initialize()`, and close them
in `cleanup()`.

After step 5:

- `GET /api/plugins/{instance_id}/data` waits for the new instance to start, and a request
  that the old instance could not finish is answered by the new one. Actions and plugin
  images answer `409` until the new instance runs.
- A new version whose `initialize()` fails stays enabled. The install still succeeds; its
  response names the instances that did not start in `not_started` and in `message`. For a
  service plugin the data route retries the start. An instance of another kind stays down
  until someone starts it or Calvin restarts.
- An instance of a type that the new version no longer declares stops. Its row stays.
- Settings saved during the reinstall are applied before the new instance starts. Stop,
  disable and delete do not wait for an instance that is still starting; it is shut down as
  soon as the plugin answers.

### Limits and Locks

- Calvin waits 120 seconds for `configure()`, `initialize()`, `start_worker()` and the schedule
  and event hooks, and 10 seconds for `stop_worker()` and `cleanup()`. Then it cancels the
  call, logs it and goes on. Before step 4 that fails the reinstall; after it, only that
  instance. The limits also hold when a running Calvin starts, stops or edits an existing
  instance, but not while an instance is first created or while Calvin itself starts. A hook
  that blocks without `await` cannot be interrupted.
- Keep the network timeouts inside `configure()` and `initialize()` well below that limit, all
  requests together, and handle them there. An `initialize()` that needs longer is cancelled on
  every try. Note that `httpx.AsyncClient(timeout=30.0)` allows 30 seconds to connect and
  another 30 for each read.
- After an `initialize()` that fails or is cancelled, Calvin calls `cleanup()`, so `cleanup()`
  must cope with a start that got only part of the way.
- One change of the installed plugins runs at a time: a GitHub or local install up to
  step 5, a zip upload, an uninstall. The next one waits. A request that is cancelled
  while its change waits or runs does not stop the change. Stopping Calvin does.
- The start, stop and configuration of one instance are serialised by its own lock, which is
  only ever taken after the lock for plugin changes, never before it.

One thing still needs a restart: a package from `dependencies.packages` that the server has
already imported keeps its old version in memory, because other plugins may share it.

## Uninstall Lifecycle

`DELETE /api/plugins/installed/{plugin_id}` reverses the chain:

1. Running instances are stopped and cleaned up (backend-plugin scheduled
   tasks unregistered).
2. Instance rows and the type row are deleted from the database.
3. The loader unloads the plugin's modules and drops its type registrations
   (`unload_installed_plugin`) — the type disappears from
   `get_plugin_types()` without a restart.
4. The plugin directory (including frontend assets) is removed.
5. The packages in its `dependencies.packages` are uninstalled from the persistent
   target — **except** any package another plugin on disk needs, directly or through
   another package (`Requires-Dist`, extras included), any package that shares
   files with one that stays, and any package whose file list names a directory or a path
   outside the target. Uninstall is best-effort (logged, never fatal) and never
   touches Calvin's own environment.
6. A `plugin_uninstalled` event is emitted.

## Undoing an Install

Every install, first or forced, is on trial until its checks have passed. Before it
changes anything, the installer writes `plugins/.replaced/{plugin_id}.json` with the
packages the target holds, and moves a replaced copy to `plugins/.replaced/{plugin_id}/`.
While an install waits for its checks, another install of the same plugin is refused,
whether the one that waits is a first install or a reinstall.

If the install fails, or its checks do, Calvin puts things back in this order:

1. The plugin directory: the replaced copy returns, or a first install is removed.
2. The packages whose version changed since the install began, back to the version they
   had. A package stays at the newer version if a plugin that names it, or a package that
   plugin needs, does not accept the old one. A plugin that declares a dependency by bare
   URL (`https://…`, without `name @`) does not say which package or version it needs, so
   its package can be taken back to the old version. Declare it as `name @ https://…`.
3. Only once that has worked, packages the install added and no plugin needs are removed.

If the old versions cannot be restored (the package index is unreachable), nothing is
removed, so the packages that are there still import. The record stays, and the next
plugin install or the next start tries again.

An install that was interrupted (a crash, a power cut) is settled from the same record at
the next start:

- cut off while files or packages were still changing: undone, first install or reinstall;
- a reinstall cut off before it was accepted: undone, the old copy returns;
- a first install cut off after its packages were installed: **kept**, without the checks it
  was waiting for. If it does not load, the plugin list shows the load error.

What a plugin needs is read from `dependencies.packages` and the installed packages'
metadata. `_installed_packages` in the stored manifest is only a note from the installer;
a value a package ships is dropped.

### Package metadata set aside

Before Calvin runs `uv` on the target, and when the container restores packages at start,
it moves metadata out of the target that `uv` cannot read or that came with another
package. It goes to `<data dir>/python/<major>.<minor>/set-aside/`, one folder per copy.
No file is deleted and no module moves; entries for metadata that is gone are taken out of
the file lists of the other packages. A package that reads its own metadata when it is
imported fails until that metadata is restored.

If a plugin needs a package whose own metadata was moved, the container restores that
package at the next start, at a version the plugin accepts. Undoing an install tries this
first, at the version the moved metadata names, if every plugin accepts that one. Otherwise
a package that was taken back stays at the old version, even if another plugin excludes that
version (calvin-4d3i). This is a separate step after the old versions are back: if it fails,
the install still counts as undone. Both need the package index.

The container also moves metadata after each plugin it restores. If that moves an entry, it
checks the packages again at the next start. If that entry was moved before (it already has
an earlier copy in the folder), the container does not check again, and its metadata can stay
moved (calvin-p921). The folder can be removed by hand once the packages in it are restored.
What cannot be moved is reported in the log.

## Startup

On server startup ([main.py](https://github.com/osterbergsimon/calvin/blob/develop/backend/app/main.py) lifespan):

1. `initialize_database()` runs first.
2. The loader imports built-in plugin packages and all installed plugins from
   `backend/data/plugins/`. Installed plugins whose manifest `api_version`
   doesn't match the host are **skipped loudly** with a recorded load error.
3. Types are mirrored to `plugin_types`; enabled instances are constructed
   (`cls(plugin_id, name, enabled)`), configured, and initialized.

## Load Errors

Failures surface instead of silently hiding the plugin:

- The loader records per-plugin errors (`plugin_loader.get_load_error(id)`) —
  import/syntax errors, metadata validation errors, unsupported
  `api_version`.
- At **install time** these become an HTTP 400 with the message, and the
  broken plugin is rolled back so you can fix and retry.
- At **startup/registration time** they land in `plugin_types.error_message`
  and are included in the plugin listing (`error_message` field) so the
  settings UI can show why a type is broken.

## Notes

- `requirements.restart_required` in `plugin.json` is a legacy flag: it is
  still echoed in the install response but nothing in the lifecycle needs it.
  Don't set it.
- Config values are stored as bare scalars; legacy `{value}` wrappers are
  normalized once at the API write boundary.
