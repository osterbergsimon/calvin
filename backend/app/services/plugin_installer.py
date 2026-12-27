"""Plugin installation service for managing installed plugins."""

import asyncio
import json
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import zipfile
from collections.abc import Callable, Iterable
from dataclasses import asdict, dataclass, replace
from pathlib import Path
from typing import Any

from loguru import logger

from app.config import settings
from app.plugins.compat import check_requirement, require_compatible, requirement_of
from app.plugins.definitions import CURRENT_PLUGIN_API_VERSION
from app.services.plugin_package_state import (
    STAGING_PREFIX,
    Needs,
    TargetPackage,
    brought_by,
    copy_metadata,
    find_needs,
    packages_set_aside,
    read_target,
    requirement_name,
    set_aside_metadata,
    unusable_metadata,
)
from app.services.plugin_packages import (
    dependency_stamp_path,
    ensure_plugin_packages_dir,
    ensure_plugin_packages_on_path,
    plugin_packages_dir,
    python_version_key,
    write_dependency_stamp,
)
from app.services.validation import (
    resolve_child_dir,
    validate_directory_structure,
    validate_manifest_api_version,
    validate_manifest_required_fields,
    validate_plugin_id,
    validate_plugin_optional_fields,
    validate_plugin_type,
    validate_zip_structure,
)
from app.utils.git_refs import validate_git_branch


def _is_within(base: Path, target: Path) -> bool:
    """True if ``target`` resolves inside ``base``.

    Guards the subdirectory-extraction loop against zip path traversal: a member
    like ``pkg/../../evil.py`` (or an absolute member) resolves outside the plugin
    dir and would otherwise be written to disk. See calvin-8cv.
    """
    try:
        return target.resolve().is_relative_to(base.resolve())
    except (ValueError, OSError):
        return False


# Where a reinstall keeps the copy it is replacing until the new one has loaded.
# It has no plugin.json of its own, so nothing lists or loads it. Next to the
# copies is one ``<plugin id>.json`` per install that is not settled: its _Trial.
REPLACED_DIR = ".replaced"
# Older versions of Calvin kept the package versions in the replaced copy.
_OLD_VERSIONS_FILE = ".package-versions.json"

# Phases of a _Trial.
INSTALLING = "installing"  # files and packages are changing
INSTALLED = "installed"  # waiting for finish_install or rollback_install
UNDOING = "undoing"  # rolling back; stays until the packages are restored
FINISHING = "finishing"  # accepted; the replaced copy is going


@dataclass
class _Trial:
    """An install that may still have to be undone, and what it takes to do so."""

    phase: str
    # No copy was replaced, so undoing it removes the plugin directory.
    fresh: bool
    # The package target before the install; None if that is not known.
    before: dict[str, TargetPackage] | None

    def to_json(self) -> str:
        before = None
        if self.before is not None:
            before = {
                name: {"version": pkg.version, "requires": pkg.requires}
                for name, pkg in self.before.items()
            }
        return json.dumps(
            {**asdict(replace(self, before=None)), "before": before, "python": python_version_key()}
        )

    @classmethod
    def from_json(cls, text: str) -> "_Trial":
        data = json.loads(text)
        before = None
        # Packages of another Python live in another target.
        if data["before"] is not None and data["python"] == python_version_key():
            before = {
                name: TargetPackage(pkg["version"], tuple(pkg["requires"]))
                for name, pkg in data["before"].items()
            }
        return cls(data["phase"], data["fresh"], before)


ORIGIN_KINDS = ("catalog", "github", "local", "zip")


# The only repo address an origin may name: a GitHub repo, rebuilt as
# ``plugin_catalog.github_origin`` writes it (no credentials, path or query).
_GITHUB_REPO_RE = re.compile(r"https://github\.com/([A-Za-z0-9_.-]+)/([A-Za-z0-9_.-]+)")


def _github_repo(repo: Any) -> str | None:
    match = _GITHUB_REPO_RE.fullmatch(repo) if isinstance(repo, str) else None
    if match is None or any(set(part) == {"."} for part in match.groups()):
        return None
    return repo


def _branch(ref: Any) -> str | None:
    if not isinstance(ref, str) or not ref:
        return None
    try:
        return validate_git_branch(ref)
    except ValueError:
        return None


def read_origin(value: Any) -> dict[str, str | None] | None:
    """A stored ``_installed_from`` record, or None for anything else.

    The record may come from a backup, so only a known shape is accepted:
    ``repo`` is kept only as a plain GitHub repo address for ``catalog`` and
    ``github`` (else the record is dropped), ``ref`` only as a valid branch name,
    and ``local`` and ``zip`` keep neither. Whether the repo is the catalog is
    for ``plugin_catalog.github_origin`` to say.
    """
    if not isinstance(value, dict) or value.get("kind") not in ORIGIN_KINDS:
        return None
    kind = value["kind"]
    if kind in ("local", "zip"):
        return {"kind": kind, "repo": None, "ref": None}
    repo = _github_repo(value.get("repo"))
    if repo is None:
        return None
    return {"kind": kind, "repo": repo, "ref": _branch(value.get("ref"))}


def _declared_packages(manifest: dict[str, Any]) -> list[str]:
    """The ``dependencies.packages`` of a stored manifest, whatever its shape."""
    dependencies = manifest.get("dependencies")
    packages = dependencies.get("packages") if isinstance(dependencies, dict) else None
    if not isinstance(packages, list):
        return []
    return [pkg for pkg in packages if isinstance(pkg, str) and pkg.strip()]


def _names(requirements: Iterable[str]) -> set[str]:
    return {name for name in map(requirement_name, requirements) if name}


def _compat_fields(manifest: dict[str, Any]) -> dict[str, Any]:
    """What a catalog listing says about the plugin's required Calvin version."""
    result = check_requirement(requirement_of(manifest))
    return {
        "requires_calvin": result.requires,
        "compatible": result.met,
        "calvin_update_helps": result.update_helps,
    }


class PluginInstaller:
    """Service for installing, updating, and uninstalling plugins."""

    def __init__(self):
        """Initialize plugin installer."""
        # Plugin installation directory (from config)
        self.plugins_dir = settings.plugins_dir.resolve()
        self.plugins_dir.mkdir(parents=True, exist_ok=True)

    def get_plugin_path(self, plugin_id: str) -> Path:
        """
        Get the installation path for a plugin.

        Args:
            plugin_id: Plugin identifier

        Returns:
            Path to plugin directory

        Raises:
            ValueError: If the id is invalid or would escape the plugins dir
        """
        return resolve_child_dir(self.plugins_dir, plugin_id)

    def validate_plugin_package(self, plugin_path: Path) -> dict[str, Any]:
        """
        Validate a plugin package structure.

        For zip files, ensures exactly one plugin is present.
        For directories, validates the single plugin.

        Args:
            plugin_path: Path to plugin directory or zip file

        Returns:
            Plugin manifest dictionary

        Raises:
            ValueError: If plugin package is invalid
        """
        # For directories, validate directly
        if not plugin_path.suffix == ".zip":
            return self._validate_plugin_directory(plugin_path)

        # For zip files, use shared validation
        manifest = validate_zip_structure(
            zip_path=plugin_path,
            manifest_filename="plugin.json",
            required_file="plugin.py",
        )

        # Validate plugin-specific fields
        required_fields = ["id", "name", "version", "type"]
        validate_manifest_required_fields(manifest, required_fields, "plugin.json")
        validate_plugin_id(manifest["id"])
        validate_plugin_type(manifest["type"])
        validate_manifest_api_version(
            manifest, CURRENT_PLUGIN_API_VERSION, manifest_type="plugin.json"
        )
        validate_plugin_optional_fields(manifest)

        return manifest

    def _validate_plugin_directory(self, plugin_dir: Path) -> dict[str, Any]:
        """
        Validate a plugin directory structure.

        Args:
            plugin_dir: Path to plugin directory

        Returns:
            Plugin manifest dictionary

        Raises:
            ValueError: If plugin directory is invalid
        """
        # Use shared validation for directory structure
        manifest = validate_directory_structure(
            directory=plugin_dir,
            manifest_filename="plugin.json",
            required_file="plugin.py",
        )

        # Validate plugin-specific fields
        required_fields = ["id", "name", "version", "type"]
        validate_manifest_required_fields(manifest, required_fields, "plugin.json")
        validate_plugin_id(manifest["id"])
        validate_plugin_type(manifest["type"])
        validate_manifest_api_version(
            manifest, CURRENT_PLUGIN_API_VERSION, manifest_type="plugin.json"
        )
        validate_plugin_optional_fields(manifest)

        return manifest

    def install_plugin(
        self,
        source_path: Path,
        plugin_id: str | None = None,
        check_version: bool = True,
        force: bool = False,
        installed_from: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        """
        Install a plugin from a directory or zip file.

        Args:
            source_path: Path to plugin directory or zip file
            plugin_id: Optional plugin ID (if not provided, uses manifest ID)
            check_version: If True, checks for existing version and raises if older
            force: If True, replaces an existing plugin. The old copy is moved
                aside, restored if this install fails, and kept until the caller
                calls ``finish_install`` or ``rollback_install``.
            installed_from: Where it came from (``kind``, ``repo``, ``ref``),
                stored in the manifest. A package's own claim is dropped.

        Returns:
            Plugin manifest dictionary

        Raises:
            ValueError: If plugin package is invalid or already installed
            PluginNeedsNewerCalvinError: Before anything on disk changes
        """
        # Validate plugin package (for zip, this validates without extracting)
        manifest = self.validate_plugin_package(source_path)

        # Use provided plugin_id or manifest ID
        install_id = plugin_id or manifest["id"]
        require_compatible(install_id, manifest)
        # What was installed is for the host to say, never for the package.
        manifest.pop("_installed_packages", None)

        self._settle_unfinished()

        # Only the host says where a plugin came from, never the package.
        manifest.pop("_installed_from", None)
        origin = read_origin(installed_from)

        # Check if plugin already installed
        plugin_path = self.get_plugin_path(install_id)
        if plugin_path.exists():
            if force:
                logger.info(f"Force installing plugin {install_id}, replacing the installed copy")
            else:
                # Check version if requested
                if check_version:
                    existing_manifest = self.get_plugin_manifest(install_id)
                    if existing_manifest:
                        existing_version = existing_manifest.get("version", "0.0.0")
                        new_version = manifest.get("version", "0.0.0")
                        # Simple version comparison (assumes semantic versioning)
                        try:
                            from packaging import version

                            if version.parse(new_version) < version.parse(existing_version):
                                raise ValueError(
                                    f"Plugin {install_id} version {new_version} is older than "
                                    f"installed version {existing_version}. "
                                    "Uninstall the existing plugin first."
                                )
                        except ImportError:
                            logger.warning(
                                f"`packaging` library not available; skipping version check "
                                f"for plugin {install_id} (existing={existing_version}, "
                                f"new={new_version})"
                            )
                        except Exception as e:
                            logger.warning(
                                f"Version comparison failed for plugin {install_id} "
                                f"(existing={existing_version}, new={new_version}): {e}. "
                                "Proceeding with install."
                            )

                raise ValueError(
                    f"Plugin {install_id} is already installed. "
                    "Uninstall the existing plugin first or use force=True to override."
                )

        trial = self._begin_trial(install_id)

        try:
            # Create plugin directory
            plugin_path.mkdir(parents=True, exist_ok=True)

            # If source is a zip file, extract it
            if source_path.suffix == ".zip":
                with zipfile.ZipFile(source_path, "r") as zip_ref:
                    # Find plugin.json to determine plugin directory structure
                    plugin_json_path = None
                    for name in zip_ref.namelist():
                        if name.endswith("plugin.json"):
                            plugin_json_path = name
                            break

                    if not plugin_json_path:
                        raise ValueError("plugin.json not found in plugin package")

                    # Determine plugin root directory in zip
                    plugin_dir_in_zip = "/".join(plugin_json_path.split("/")[:-1])
                    if not plugin_dir_in_zip:
                        # plugin.json is at root, extract all
                        zip_ref.extractall(plugin_path)
                    else:
                        # plugin.json is in a subdirectory
                        # Extract only files from that directory and below
                        plugin_dir_prefix = plugin_dir_in_zip + "/"
                        for member in zip_ref.namelist():
                            if member.startswith(plugin_dir_prefix) or member == plugin_json_path:
                                # Extract to root of plugin_path, removing the subdirectory prefix
                                target_path = (
                                    member[len(plugin_dir_prefix) :]
                                    if member.startswith(plugin_dir_prefix)
                                    else member
                                )
                                if target_path:
                                    target = plugin_path / target_path
                                    if not _is_within(plugin_path, target):
                                        raise ValueError(
                                            f"Unsafe path in plugin package (path traversal): {member!r}"
                                        )
                                    if member.endswith("/"):
                                        target.mkdir(parents=True, exist_ok=True)
                                    else:
                                        target.parent.mkdir(parents=True, exist_ok=True)
                                        with zip_ref.open(member) as source:
                                            with open(target, "wb") as f:
                                                f.write(source.read())
            else:
                # Copy directory
                if source_path.is_dir():
                    # Copy all files except __pycache__ and .pyc files
                    for item in source_path.iterdir():
                        if item.name in ["__pycache__", ".git", ".gitignore"]:
                            continue
                        if item.is_dir():
                            shutil.copytree(item, plugin_path / item.name, dirs_exist_ok=True)
                        else:
                            shutil.copy2(item, plugin_path / item.name)
                else:
                    raise ValueError(f"Invalid source path: {source_path}")

            # Frontend assets stay inside the plugin's data directory; the
            # host serves them through /api/plugins/{id}/static/* and either
            # picks them up via display_schema (kind=...) or imports a
            # built ESM module (kind=web-component). No copy into the host
            # source tree, no rebuild required.

            # Install plugin-specific Python packages
            installed_packages = self._install_pip_requirements(manifest)
            if installed_packages:
                manifest["_installed_packages"] = installed_packages
            if origin:
                manifest["_installed_from"] = origin

            # Save manifest
            manifest_path = plugin_path / "plugin.json"
            with open(manifest_path, "w", encoding="utf-8") as f:
                json.dump(manifest, f, indent=2)

            trial.phase = INSTALLED
            self._write_trial(install_id, trial)
            self._write_stamp()

            return manifest

        except Exception as e:
            # Undo it all: the directory and every package this attempt added or
            # changed (calvin-10s). What cannot be undone now (a locked file on
            # Windows, no network) must not mask the real install error; the next
            # install or start tries again.
            try:
                self._undo(install_id)
            except Exception:  # noqa: BLE001
                logger.exception("Could not undo the failed install of plugin {}", install_id)
            raise ValueError(f"Failed to install plugin: {e}") from e

    # ------------------------------------------------------------------
    # Every install is on trial until it has proved itself
    #
    # The trial records what the package target held before. Undoing it puts the
    # changed versions back first, and removes what it added only once that has
    # worked. A package that any plugin needs, also through another package, is
    # neither removed nor taken back to a version that plugin does not accept.
    # ------------------------------------------------------------------

    def _replaced_path(self, plugin_id: str) -> Path:
        return resolve_child_dir(self.plugins_dir / REPLACED_DIR, plugin_id)

    def _trial_path(self, plugin_id: str) -> Path:
        # Plugin ids have no dots, so this cannot be another plugin's copy.
        return self._replaced_path(plugin_id).with_name(f"{plugin_id}.json")

    def _read_trial(self, plugin_id: str) -> _Trial | None:
        path = self._trial_path(plugin_id)
        if not path.exists():
            if not self._replaced_path(plugin_id).exists():
                return None
            # Left by an older Calvin: only the directory can be put back.
            return _Trial(INSTALLED, fresh=False, before=None)
        try:
            return _Trial.from_json(path.read_text(encoding="utf-8"))
        except (OSError, ValueError, KeyError, TypeError, AttributeError):
            logger.exception("Could not read the install record of plugin {}", plugin_id)
            return _Trial(INSTALLING, fresh=False, before=None)

    def _write_trial(self, plugin_id: str, trial: _Trial) -> None:
        path = self._trial_path(plugin_id)
        path.parent.mkdir(exist_ok=True)
        partial = path.with_name(f"{path.name}.tmp")
        partial.write_text(trial.to_json(), encoding="utf-8")
        partial.replace(path)

    def _drop_trial(self, plugin_id: str) -> None:
        self._trial_path(plugin_id).unlink(missing_ok=True)
        try:
            (self.plugins_dir / REPLACED_DIR).rmdir()
        except OSError:
            pass  # Another plugin's trial.

    def _trial_ids(self) -> list[str]:
        """Plugins with a trial record, a replaced copy, or both."""
        replaced_dir = self.plugins_dir / REPLACED_DIR
        if not replaced_dir.is_dir():
            return []
        items = list(replaced_dir.iterdir())
        return sorted(
            {p.stem for p in items if p.suffix == ".json"} | {p.name for p in items if p.is_dir()}
        )

    def _begin_trial(self, plugin_id: str) -> _Trial:
        """Record what the target holds, and set an installed copy aside."""
        replaced = self._replaced_path(plugin_id)
        earlier = self._read_trial(plugin_id)
        if replaced.exists() or (earlier and earlier.phase in (INSTALLING, INSTALLED)):
            raise ValueError(
                f"An earlier install of plugin {plugin_id} has not finished. Try again when "
                "it has, or restart Calvin to settle it."
            )
        plugin_path = self.get_plugin_path(plugin_id)
        self._set_aside_metadata()
        before = read_target(plugin_packages_dir())
        if earlier and earlier.phase == UNDOING and earlier.before is not None:
            # Its packages are not restored yet; do not forget what they were.
            before = earlier.before
        trial = _Trial(INSTALLING, fresh=not plugin_path.exists(), before=before)
        self._write_trial(plugin_id, trial)
        if not trial.fresh:
            try:
                plugin_path.rename(replaced)
            except OSError:
                # Nothing has changed, so this install must not block the next one.
                if earlier:
                    self._write_trial(plugin_id, earlier)
                else:
                    self._drop_trial(plugin_id)
                raise
        return trial

    def _undo(self, plugin_id: str) -> None:
        """Put back what was there before the install. Safe to run again."""
        trial = self._read_trial(plugin_id)
        if trial is None:
            return
        trial.phase = UNDOING
        self._write_trial(plugin_id, trial)
        plugin_path = self.get_plugin_path(plugin_id)
        replaced = self._replaced_path(plugin_id)
        if (trial.fresh or replaced.exists()) and plugin_path.exists():
            shutil.rmtree(plugin_path)
        if replaced.exists():
            replaced.rename(plugin_path)
            (plugin_path / _OLD_VERSIONS_FILE).unlink(missing_ok=True)
        trial.fresh = False  # The directory is settled; only packages are left.
        self._write_trial(plugin_id, trial)

        if trial.before is None:
            # Let the container's own restore check the target at the next start.
            self._drop_trial(plugin_id)
            dependency_stamp_path().unlink(missing_ok=True)
            return
        self._set_aside_metadata()
        if self._restore_packages(plugin_id, trial.before):
            self._drop_trial(plugin_id)
        self._write_stamp()

    def _restore_packages(self, plugin_id: str, before: dict[str, TargetPackage]) -> bool:
        """Take the target back to ``before``, except for what other plugins need now.

        Returns False, having removed nothing, if the versions could not be restored.
        """
        target = plugin_packages_dir()
        now = read_target(target)
        changed = {
            name
            for name, pkg in before.items()
            if name not in now or now[name].version != pkg.version
        }
        # A plugin installed since may need the newer version of a package, and
        # then also the newer version of what that one depends on.
        held: set[str] = set()
        while True:
            planned = {**now, **{name: before[name] for name in changed - held}}
            needs = self._needs({**planned, **self._wanted_from_set_aside(planned)})
            broken = {
                name
                for name in changed - held
                if name in now and needs.broken_by(name, before[name].version, now[name].version)
            }
            if not broken:
                break
            held |= broken
        if held:
            logger.warning("Keeping {}: another plugin needs the newer version", sorted(held))

        # A changed package that no plugin needs is not worth a failed restore.
        restore = sorted(name for name in changed - held if needs.keeps(name))
        if restore:
            error = self._install_versions({name: before[name] for name in restore}, needs)
            if error is not None:
                logger.error(
                    "Could not restore packages {} for plugin {}; the next plugin install or "
                    "start tries again: {}",
                    restore,
                    plugin_id,
                    error,
                )
                return False
        self._restore_set_aside()
        self._remove_packages(set(now) - set(before))
        self._update_other_trials(plugin_id, now)
        return True

    def _install_versions(self, packages: dict[str, TargetPackage], needs: Needs) -> str | None:
        """Install exactly these versions in one uv call. Returns the error, or None."""
        pins = []
        for name, pkg in packages.items():
            urls = [req.url for req in needs.requirements.get(name, []) if req.url]
            pins.append(f"{name} @ {urls[0]}" if urls else f"{name}=={pkg.version}")
        # --no-deps: exactly these packages, so nothing else moves with them.
        error = self._run_uv("install", "--no-deps", *pins)
        self._set_aside_metadata()
        restored = read_target(plugin_packages_dir())
        if error is None and not all(name in restored for name in packages):
            error = "uv did not install them"
        return error

    def _restore_set_aside(self) -> None:
        """Try to restore needed packages at the version their moved metadata names.

        Best effort: the index may not have that version. What stays missing keeps the
        stamp away, so the container restores a version the plugins accept.
        """
        packages = read_target(plugin_packages_dir())
        wanted = self._wanted_from_set_aside(packages)
        needs = self._needs({**packages, **wanted})
        versions = {n: pkg for n, pkg in wanted.items() if needs.accepts(n, pkg.version)}
        if versions:
            error = self._install_versions(versions, needs)
            if error is not None:
                logger.warning(
                    "Could not restore packages {}, whose metadata was set aside; the "
                    "container restores them at the next start: {}",
                    sorted(versions),
                    error,
                )

    def _set_aside_metadata(self) -> list[str]:
        """Before uv runs: move metadata out of the target that would stop it."""
        moved = set_aside_metadata(plugin_packages_dir(), logger.warning)
        if moved:
            logger.warning("Moved package metadata out of the plugin package target: {}", moved)
        return moved

    def _wanted_from_set_aside(
        self, packages: dict[str, TargetPackage]
    ) -> dict[str, TargetPackage]:
        """Packages whose metadata was set aside and that would be better than ``packages``.

        Those a plugin needs that are missing, and those at a version a plugin excludes
        when all plugins accept the one set aside. Of several copies, an accepted version
        counts first, then the last one moved.
        """
        aside = packages_set_aside(plugin_packages_dir())
        wanted: dict[str, TargetPackage] = {}
        while True:  # What is added can need another one.
            planned = {**packages, **wanted}
            needs = self._needs(planned)
            found = {}
            for name in needs.requirements.keys() & aside.keys() - wanted.keys():
                accepted = [pkg for pkg in aside[name] if needs.accepts(name, pkg.version)]
                if name not in planned:
                    found[name] = (accepted or aside[name])[0]
                elif accepted and not needs.accepts(name, planned[name].version):
                    found[name] = accepted[0]
            if not found:
                return wanted
            wanted |= found

    def _needs(self, packages: dict[str, TargetPackage]) -> Needs:
        """What every plugin on disk needs, replaced copies included."""
        manifests = self.get_installed_plugins()
        manifests += [self._replaced_manifest(plugin_id) for plugin_id in self._trial_ids()]
        declared = [pkg for manifest in manifests for pkg in _declared_packages(manifest)]
        return find_needs(declared, packages)

    def _replaced_manifest(self, plugin_id: str) -> dict[str, Any]:
        try:
            text = (self._replaced_path(plugin_id) / "plugin.json").read_text(encoding="utf-8")
            manifest = json.loads(text)
        except (OSError, ValueError):
            return {}
        return manifest if isinstance(manifest, dict) else {}

    def _remove_packages(self, names: set[str]) -> None:
        """Uninstall those of ``names`` that no plugin needs. Best-effort."""
        packages = read_target(plugin_packages_dir())
        wanted = self._wanted_from_set_aside(packages)
        # What is there now, and what it is to be once the container has restored it.
        needs = [self._needs(packages), self._needs({**packages, **wanted})]
        going = {n for n in names if n in packages and not any(need.keeps(n) for need in needs)}
        staying: set[str] = set()
        for name, copies in packages_set_aside(plugin_packages_dir()).items():
            if name not in packages:
                staying = staying.union(*(pkg.files for pkg in copies))
        for name, pkg in packages.items():
            if name not in going:
                staying |= pkg.files
        for name in sorted(going):
            # uv deletes whatever the package lists as its files.
            if not packages[name].removable or packages[name].files & staying:
                logger.warning("Keeping package {}: its files are not only its own", name)
                continue
            error = self._run_uv("uninstall", name)
            if error is None:
                logger.info("Uninstalled package {}", name)
            else:
                logger.warning("Could not uninstall package {}: {}", name, error)

    def _update_other_trials(self, plugin_id: str, was: dict[str, TargetPackage]) -> None:
        """Undoing another trial must not bring back what was just taken out."""
        now = read_target(plugin_packages_dir())

        def version(packages: dict[str, TargetPackage], name: str) -> str | None:
            return packages[name].version if name in packages else None

        moved = {name for name in {*was, *now} if version(was, name) != version(now, name)}
        for other_id in self._trial_ids():
            trial = self._read_trial(other_id)
            if other_id == plugin_id or trial is None or trial.before is None:
                continue
            stale = {n for n in moved if version(trial.before, n) == version(was, n)}
            if not stale:
                continue
            for name in stale:
                if name in now:
                    trial.before[name] = now[name]
                else:
                    del trial.before[name]
            self._write_trial(other_id, trial)

    def _write_stamp(self) -> None:
        """Tell the container's entrypoint that it can trust the target (calvin-26c).

        Not while versions or metadata still have to be restored: then its restore at the
        next start helps.
        """
        trials = [self._read_trial(plugin_id) for plugin_id in self._trial_ids()]
        wanted = self._wanted_from_set_aside(read_target(plugin_packages_dir()))
        if wanted or any(trial and trial.phase == UNDOING for trial in trials):
            dependency_stamp_path().unlink(missing_ok=True)
        else:
            write_dependency_stamp(self.plugins_dir)

    def finish_install(self, plugin_id: str) -> None:
        """The install passed its checks: drop the copy it replaced, if any."""
        trial = self._read_trial(plugin_id)
        if trial is None or trial.phase == UNDOING:
            return
        old = _declared_packages(self._replaced_manifest(plugin_id))
        trial.phase = FINISHING
        self._write_trial(plugin_id, trial)
        replaced = self._replaced_path(plugin_id)
        shutil.rmtree(replaced, ignore_errors=True)
        if replaced.exists():
            logger.warning("Could not delete all of {}; trying again later", replaced)
            return
        self._set_aside_metadata()
        now = read_target(plugin_packages_dir())
        self._remove_packages(_names(old))
        self._update_other_trials(plugin_id, now)
        self._drop_trial(plugin_id)
        self._write_stamp()

    def rollback_install(self, plugin_id: str) -> None:
        """The install failed its checks: put back what was there before it."""
        if self._read_trial(plugin_id) is None:
            logger.warning("Plugin {} has no install to roll back", plugin_id)
            return
        self._undo(plugin_id)

    def _settle_unfinished(self) -> None:
        """Try again what an earlier rollback or finish could not complete."""
        for plugin_id in self._trial_ids():
            try:
                trial = self._read_trial(plugin_id)
                if trial and trial.phase == UNDOING:
                    self._undo(plugin_id)
                elif trial and trial.phase == FINISHING:
                    self.finish_install(plugin_id)
            except Exception:  # noqa: BLE001 - must not block other plugins
                logger.exception("Could not settle the last install of plugin {}", plugin_id)

    def recover_interrupted_reinstalls(self) -> None:
        """At start no install is running, so settle every trial that is left."""
        for staging in plugin_packages_dir().parent.glob(f"{STAGING_PREFIX}*"):
            shutil.rmtree(staging, ignore_errors=True)
        for plugin_id in self._trial_ids():
            try:
                trial = self._read_trial(plugin_id)
                if trial is None:
                    continue
                if trial.phase == FINISHING or (trial.phase == INSTALLED and trial.fresh):
                    # Nothing to go back to: a first install is kept, and the
                    # loader reports it if it does not load.
                    self.finish_install(plugin_id)
                else:
                    logger.warning("Undoing the last install of {}: it did not finish", plugin_id)
                    self._undo(plugin_id)
            except Exception:  # noqa: BLE001 - one plugin must never stop a start
                logger.exception("Could not restore plugin {}", plugin_id)

    def _install_pip_requirements(self, manifest: dict[str, Any]) -> list[str]:
        """Install Python packages declared in plugin.json under dependencies.packages.

        Packages go into the persistent per-Python-version target on the data
        volume, not the image venv, so an image update does not drop them and
        an offline restart still has them (calvin-26c). The target is appended
        to ``sys.path`` afterwards (image packages win on conflicts), so the
        freshly installed plugin can be imported in this process right away.
        They are installed into a staging directory first, and into the target only
        if every package brought just its own metadata.
        Raises ValueError if any package fails to install so the caller can roll back.
        """
        requirements = _declared_packages(manifest)
        if not requirements:
            return []

        self._uv_pip("install")  # Raises without uv, before anything changes.
        target = ensure_plugin_packages_dir()
        ensure_plugin_packages_on_path(target)
        logger.info(f"Installing pip packages for plugin {manifest.get('id')}: {requirements}")
        with tempfile.TemporaryDirectory(prefix=STAGING_PREFIX, dir=target.parent) as staging:
            copy_metadata(target, Path(staging))
            self._install_into(Path(staging), requirements)
            self._require_usable(unusable_metadata(Path(staging)), brought_by(Path(staging)))
        self._install_into(target, requirements)
        # The index can have answered differently the second time.
        sources = brought_by(target)  # Setting it aside changes the file lists.
        self._require_usable(self._set_aside_metadata(), sources)
        return requirements

    @staticmethod
    def _require_usable(unusable: list[str], sources: dict[str, list[str]]) -> None:
        if unusable:
            named = [
                f"{entry} (brought by {', '.join(sources[entry])})" if entry in sources else entry
                for entry in unusable
            ]
            raise ValueError(
                "A package may only bring its own metadata, in a form uv can read. "
                f"Not usable: {', '.join(named)}"
            )

    def _install_into(self, target: Path, requirements: list[str]) -> None:
        """``uv pip install`` each requirement into ``target``, or raise ValueError."""
        pip_cmd = self._uv_pip("install", target)
        for req in requirements:
            cmd = [*pip_cmd, req]
            logger.info(f"Running: {' '.join(str(c) for c in cmd)}")
            try:
                result = subprocess.run(
                    cmd,
                    capture_output=True,
                    text=True,
                    timeout=120,
                )
                logger.debug(f"pip stdout: {result.stdout!r}")
                logger.debug(f"pip stderr: {result.stderr!r}")
                logger.debug(f"pip returncode: {result.returncode}")
                if result.returncode == 0:
                    logger.info(f"Installed: {req}")
                else:
                    error_output = (result.stderr or result.stdout or "(no output)").strip()
                    raise ValueError(
                        f"pip install failed for '{req}' (exit {result.returncode}):\n{error_output}"
                    )
            except subprocess.TimeoutExpired:
                raise ValueError(f"Timed out installing package '{req}' (120s limit)")
            except OSError as e:
                raise ValueError(f"Failed to launch pip for '{req}': {e}")

    def _run_uv(self, action: str, *args: str) -> str | None:
        """Run ``uv pip <action>`` on the target. Returns the error, or None."""
        try:
            cmd = [*self._uv_pip(action), *args]
            logger.info(f"Running: {' '.join(cmd)}")
            result = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
        except (subprocess.TimeoutExpired, OSError, ValueError) as e:
            return str(e)
        if result.returncode == 0:
            return None
        return (result.stderr or result.stdout or f"exit {result.returncode}").strip()

    @staticmethod
    def _uv_pip(action: str, target: Path | None = None) -> list[str]:
        """The ``uv pip install`` or ``uninstall`` prefix for the package target.

        The persistent target or a given staging directory, never Calvin's own
        environment. There is no fallback to pip: it can neither uninstall from a
        target nor replace a version in one, so nothing it installed could be undone.
        ``--python`` goes *after* the action (CLAUDE.md gotcha, commit 4d73ca2).
        """
        uv = shutil.which("uv")
        if not uv:
            raise ValueError("Plugin packages need uv, and it is not on the PATH")
        cmd = [uv, "pip", action, "--target", str(target or plugin_packages_dir())]
        cmd += ["--python", sys.executable]
        # On Windows, uv.exe must be launched via cmd /c (same pattern as npm) to avoid
        # STATUS_FATAL_APP_EXIT when spawning from within a running Python process.
        return ["cmd", "/c", *cmd] if sys.platform == "win32" else cmd

    def uninstall_plugin(self, plugin_id: str) -> None:
        """
        Uninstall a plugin.

        Args:
            plugin_id: Plugin identifier

        Raises:
            ValueError: If plugin is not installed
        """
        plugin_path = self.get_plugin_path(plugin_id)
        if not plugin_path.exists():
            raise ValueError(f"Plugin {plugin_id} is not installed")
        # Only ever delete a dir Calvin installed (it writes plugin.json last).
        if not (plugin_path / "plugin.json").is_file():
            raise ValueError(
                f"Plugin directory for {plugin_id} has no plugin.json and was not installed "
                "by Calvin; remove it by hand"
            )

        old = _declared_packages(self.get_plugin_manifest(plugin_id) or {})
        old += _declared_packages(self._replaced_manifest(plugin_id))

        # The files go first (frontend assets live inside the directory): if that
        # fails, the plugin still has its packages.
        if self._replaced_path(plugin_id).exists():
            shutil.rmtree(self._replaced_path(plugin_id))
        shutil.rmtree(plugin_path)

        # Then the packages it declared, except those another plugin needs.
        self._set_aside_metadata()
        now = read_target(plugin_packages_dir())
        self._remove_packages(_names(old))
        self._update_other_trials(plugin_id, now)
        trial = self._read_trial(plugin_id)
        if trial and trial.phase != UNDOING:
            self._drop_trial(plugin_id)
        self._write_stamp()

    def get_installed_plugins(self) -> list[dict[str, Any]]:
        """
        Get list of installed plugins.

        Returns:
            List of plugin manifests
        """
        plugins = []
        if not self.plugins_dir.exists():
            return plugins

        for plugin_dir in self.plugins_dir.iterdir():
            if not plugin_dir.is_dir():
                continue

            manifest_path = plugin_dir / "plugin.json"
            if not manifest_path.exists():
                continue

            try:
                with open(manifest_path, encoding="utf-8") as f:
                    manifest = json.load(f)
                if not isinstance(manifest, dict):
                    logger.warning(
                        "Error reading plugin manifest for {}: expected a JSON object, got {}",
                        plugin_dir.name,
                        type(manifest).__name__,
                    )
                    continue
                manifest["_installed_path"] = str(plugin_dir)
                plugins.append(manifest)
            except (json.JSONDecodeError, OSError, ValueError) as e:
                logger.warning(f"Error reading plugin manifest for {plugin_dir.name}: {e}")
                continue

        return plugins

    def get_plugin_manifest(self, plugin_id: str) -> dict[str, Any] | None:
        """
        Get manifest for an installed plugin.

        Args:
            plugin_id: Plugin identifier

        Returns:
            Plugin manifest dictionary or None if not found
        """
        try:
            plugin_path = self.get_plugin_path(plugin_id)
        except ValueError:
            return None
        manifest_path = plugin_path / "plugin.json"

        if not manifest_path.exists():
            return None

        try:
            with open(manifest_path, encoding="utf-8") as f:
                return json.load(f)
        except (json.JSONDecodeError, Exception):
            return None

    def enumerate_plugins_from_repo(self, repo_path: Path) -> dict[str, Any]:
        """
        Enumerate plugins from a repository directory.

        First checks for plugins.json manifest file. If not found,
        auto-discovers plugins by scanning for directories containing
        plugin.json and plugin.py.

        Args:
            repo_path: Path to repository root directory

        Returns:
            Dictionary with 'manifest' (if found) and 'plugins' list
        """
        result: dict[str, Any] = {
            "has_manifest": False,
            "plugins": [],
        }

        # Check for plugins.json manifest
        manifest_path = repo_path / "plugins.json"
        if manifest_path.exists():
            try:
                with open(manifest_path, encoding="utf-8") as f:
                    manifest_data = json.load(f)
                result["has_manifest"] = True
                result["manifest"] = manifest_data

                # Validate and enumerate plugins from manifest
                # Support both old format (just "plugins") and new format ("plugins" and "themes")
                plugins_list = []
                if "plugins" in manifest_data:
                    for plugin_info in manifest_data["plugins"]:
                        # Validate required fields
                        if "id" not in plugin_info or "path" not in plugin_info:
                            continue

                        plugin_path_rel = plugin_info["path"]
                        # Security: prevent path traversal
                        if ".." in plugin_path_rel or plugin_path_rel.startswith("/"):
                            continue

                        plugin_dir = repo_path / plugin_path_rel
                        if not plugin_dir.exists() or not plugin_dir.is_dir():
                            continue

                        # Validate plugin directory
                        try:
                            manifest = self._validate_plugin_directory(plugin_dir)
                            # Add metadata from manifest file. `catalog: false`
                            # is the repo's opt-out from the picker/catalog (P2);
                            # unknown or non-boolean values keep the entry visible.
                            catalog = plugin_info.get("catalog")
                            keywords = plugin_info.get("keywords", manifest.get("keywords", []))
                            if not isinstance(keywords, list):
                                keywords = []
                            plugin_entry = {
                                "id": manifest["id"],
                                "name": plugin_info.get("name", manifest.get("name", "")),
                                "path": plugin_path_rel,
                                "description": plugin_info.get(
                                    "description", manifest.get("description", "")
                                ),
                                "version": plugin_info.get("version", manifest.get("version", "")),
                                "type": plugin_info.get("type", manifest.get("type", "")),
                                "catalog": catalog is not False,
                                "keywords": keywords,
                                "manifest": manifest,
                                **_compat_fields(manifest),
                            }
                            plugins_list.append(plugin_entry)
                        except ValueError:
                            # Invalid plugin, skip it
                            continue

                result["plugins"] = plugins_list
                return result
            except (json.JSONDecodeError, ValueError):
                # Invalid manifest, fall back to auto-discovery
                pass

        # Auto-discovery: scan for plugin directories
        plugins_list = []
        for item in repo_path.iterdir():
            if not item.is_dir():
                continue

            # Skip common non-plugin directories
            if item.name in [".git", "__pycache__", "node_modules", ".venv"]:
                continue

            # Check if directory contains plugin.json and plugin.py
            plugin_json = item / "plugin.json"
            plugin_py = item / "plugin.py"

            if plugin_json.exists() and plugin_py.exists():
                try:
                    manifest = self._validate_plugin_directory(item)
                    keywords = manifest.get("keywords", [])
                    if not isinstance(keywords, list):
                        keywords = []
                    plugin_entry = {
                        "id": manifest["id"],
                        "name": manifest.get("name", ""),
                        "path": item.name,
                        "description": manifest.get("description", ""),
                        "version": manifest.get("version", ""),
                        "type": manifest.get("type", ""),
                        "catalog": True,
                        "keywords": keywords,
                        "manifest": manifest,
                        **_compat_fields(manifest),
                    }
                    plugins_list.append(plugin_entry)
                except ValueError:
                    # Invalid plugin, skip it
                    continue

        result["plugins"] = plugins_list
        return result

    def install_plugin_from_repo(
        self,
        repo_path: Path,
        plugin_path: str,
        plugin_id: str | None = None,
        force: bool = False,
        installed_from: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        """
        Install a specific plugin from a repository.

        Args:
            repo_path: Path to repository root directory
            plugin_path: Relative path to plugin directory within repo
            plugin_id: Optional plugin ID override
            force: If True, uninstalls existing plugin before installing
            installed_from: Where it came from, see ``install_plugin``

        Returns:
            Plugin manifest dictionary

        Raises:
            ValueError: If plugin path is invalid or plugin is invalid
        """
        # Security: prevent path traversal
        if ".." in plugin_path or plugin_path.startswith("/"):
            raise ValueError("Invalid plugin path: path traversal not allowed")

        plugin_dir = repo_path / plugin_path
        if not plugin_dir.exists() or not plugin_dir.is_dir():
            raise ValueError(f"Plugin directory not found: {plugin_path}")

        # Validate and install
        manifest = self._validate_plugin_directory(plugin_dir)
        install_id = plugin_id or manifest["id"]
        require_compatible(install_id, manifest)

        # Check if plugin already installed
        plugin_path = self.get_plugin_path(install_id)
        if plugin_path.exists() and not self.get_plugin_manifest(install_id):
            # No plugin.json: a crashed install's leftover, or not ours at
            # all. Only remove it when the user explicitly forces (audit S1);
            # get_plugin_path already confined it to the plugins dir.
            if not force:
                raise ValueError(
                    f"Plugin directory for {install_id} exists but has no plugin.json; "
                    "remove it or reinstall with force"
                )
            logger.warning(
                f"Removing plugin directory without plugin.json for {install_id} (force)"
            )
            shutil.rmtree(plugin_path)
        elif plugin_path.exists() and not force:
            raise ValueError(f"Plugin {install_id} is already installed")

        # Install from directory
        return self.install_plugin(
            plugin_dir,
            install_id,
            check_version=True,
            force=force,
            installed_from=installed_from,
        )


# Global plugin installer instance
plugin_installer = PluginInstaller()

# Serialises installer operations: they move plugin directories and run pip,
# and two concurrent installs must not interleave.
_installer_lock = threading.Lock()


async def run_installer_op[T](func: Callable[..., T], /, *args: Any, **kwargs: Any) -> T:
    """Run a blocking installer operation in a worker thread, one at a time.

    Install and uninstall shell out to pip (up to 120 s per package). Called inline
    from an ``async def`` route they would freeze the event loop, and with it every
    other request, kiosk poll and SSE stream.
    """

    def _locked() -> T:
        with _installer_lock:
            return func(*args, **kwargs)

    return await asyncio.to_thread(_locked)
