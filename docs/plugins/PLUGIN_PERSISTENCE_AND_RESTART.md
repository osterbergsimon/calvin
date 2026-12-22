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

## Uninstall Lifecycle

`DELETE /api/plugins/installed/{plugin_id}` reverses the chain:

1. Running instances are stopped and cleaned up (backend-plugin scheduled
   tasks unregistered).
2. Instance rows and the type row are deleted from the database.
3. The loader unloads the plugin's module and drops its type registrations
   (`unload_installed_plugin`) — the type disappears from
   `get_plugin_types()` without a restart.
4. The plugin directory (including frontend assets) is removed.
5. The packages in its `dependencies.packages` are uninstalled from the persistent
   target — **except** any package another plugin on disk needs, directly or through
   another package (`Requires-Dist`, extras included), and any package that shares
   files with one that stays. Uninstall is best-effort (logged, never fatal) and never
   touches Calvin's own environment.
6. A `plugin_uninstalled` event is emitted.

## Undoing an Install

Every install, first or forced, is on trial until its checks have passed. Before it
changes anything, the installer writes `plugins/.replaced/{plugin_id}.json` with the
packages the target holds, and moves a replaced copy to `plugins/.replaced/{plugin_id}/`.
A second reinstall of the same plugin is refused while that copy exists.

If the install fails, or its checks do, Calvin puts things back in this order:

1. The plugin directory: the replaced copy returns, or a first install is removed.
2. Package versions the install changed. A package stays at the newer version if a
   plugin installed in the meantime needs it.
3. Only once that has worked, packages the install added and no plugin needs are removed.

If the old versions cannot be restored (the package index is unreachable), nothing is
removed, so the packages that are there still import. The record stays, and the next
plugin install or the next start tries again. An install that was interrupted (a crash,
a power cut) is undone from the same record at the next start.

What a plugin needs is read from `dependencies.packages` and the installed packages'
metadata. `_installed_packages` in the stored manifest is only a note from the installer;
a value a package ships is dropped.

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
