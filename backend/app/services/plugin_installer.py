"""Plugin installation service for managing installed plugins."""

import asyncio
import json
import re
import shutil
import subprocess
import sys
import threading
import zipfile
from collections.abc import Callable
from importlib import metadata
from pathlib import Path
from typing import Any

from loguru import logger
from packaging.requirements import InvalidRequirement, Requirement
from packaging.utils import canonicalize_name

from app.config import settings
from app.plugins.compat import check_requirement, require_compatible, requirement_of
from app.plugins.definitions import CURRENT_PLUGIN_API_VERSION
from app.services.plugin_packages import (
    ensure_plugin_packages_dir,
    ensure_plugin_packages_on_path,
    plugin_packages_dir,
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
# It has no plugin.json of its own, so nothing lists or loads it.
REPLACED_DIR = ".replaced"
# In that copy: the package versions to put back if the reinstall is undone.
VERSIONS_FILE = ".package-versions.json"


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

    A restored backup's record is read as-is from its manifest, so nothing in it
    is trusted: ``repo`` is kept only as a plain GitHub repo address for
    ``catalog`` and ``github`` (else the record is dropped), ``ref`` only as a
    valid branch name, and ``local`` and ``zip`` keep neither.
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


def _package_name(requirement: str) -> str:
    try:
        return canonicalize_name(Requirement(requirement).name)
    except InvalidRequirement:
        return requirement


def _target_versions() -> dict[str, str]:
    """Name and version of every package in the plugin package target."""
    target = plugin_packages_dir()
    if not target.is_dir():
        return {}
    return {
        canonicalize_name(dist.metadata["Name"]): dist.version
        for dist in metadata.distributions(path=[str(target)])
    }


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
        keep_recorded_origin: bool = False,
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
                stored in the manifest.
            keep_recorded_origin: Keep the record the source's manifest carries
                (a backup restore). Otherwise a package's own claim is dropped.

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

        # Only the host says where a plugin came from, never the package.
        recorded = manifest.pop("_installed_from", None)
        origin = read_origin(recorded if keep_recorded_origin else installed_from)

        # Check if plugin already installed
        plugin_path = self.get_plugin_path(install_id)
        replacing = False
        if plugin_path.exists():
            if force:
                logger.info(f"Force installing plugin {install_id}, replacing the installed copy")
                self._set_aside(install_id)
                replacing = True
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

        # Create plugin directory
        plugin_path.mkdir(parents=True, exist_ok=True)

        # Tracked outside the try so a later-stage failure can roll back any
        # pip packages already installed (calvin-10s).
        installed_packages: list[str] = []

        try:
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

            # The persistent target now holds exactly what the installed plugins
            # declare, so a container restart can trust it and skip the
            # entrypoint's network restore (calvin-26c).
            write_dependency_stamp(self.plugins_dir)

            return manifest

        except Exception as e:
            # Cleanup on error — use ignore_errors so a locked file on Windows
            # doesn't mask the real install error. Roll back any pip packages
            # this attempt installed so a failed install doesn't leak them into
            # the shared venv (calvin-10s).
            if installed_packages:
                self._uninstall_unneeded(installed_packages, install_id, replacing)
            if plugin_path.exists():
                shutil.rmtree(plugin_path, ignore_errors=True)
            if replacing:
                self._restore_replaced(install_id)
            raise ValueError(f"Failed to install plugin: {e}") from e

    # ------------------------------------------------------------------
    # Reinstall: keep the old copy until the new one has proved itself
    # ------------------------------------------------------------------

    def _replaced_path(self, plugin_id: str) -> Path:
        return resolve_child_dir(self.plugins_dir / REPLACED_DIR, plugin_id)

    def _replaced_manifest(self, plugin_id: str) -> dict[str, Any]:
        try:
            text = (self._replaced_path(plugin_id) / "plugin.json").read_text(encoding="utf-8")
            manifest = json.loads(text)
        except (OSError, ValueError):
            return {}
        return manifest if isinstance(manifest, dict) else {}

    def _set_aside(self, plugin_id: str) -> None:
        replaced = self._replaced_path(plugin_id)
        replaced.parent.mkdir(exist_ok=True)
        if replaced.exists():
            shutil.rmtree(replaced)
        plugin_path = self.get_plugin_path(plugin_id)
        (plugin_path / VERSIONS_FILE).write_text(json.dumps(_target_versions()), encoding="utf-8")
        plugin_path.rename(replaced)

    def _restore_replaced(self, plugin_id: str) -> None:
        plugin_path = self.get_plugin_path(plugin_id)
        if plugin_path.exists():
            shutil.rmtree(plugin_path)
        self._replaced_path(plugin_id).rename(plugin_path)
        self._remove_empty_replaced_dir()
        self._restore_versions(plugin_path / VERSIONS_FILE, plugin_id)
        write_dependency_stamp(self.plugins_dir)

    def _kept_by_others(self, plugin_id: str) -> set[str]:
        """Names another installed plugin needs, plus their Requires-Dist closure."""
        kept = {_package_name(pkg) for pkg in self._packages_required_by_others(plugin_id)}
        target = plugin_packages_dir()
        if not kept or not target.is_dir():
            return kept
        requires: dict[str, list[str]] = {}
        for dist in metadata.distributions(path=[str(target)]):
            names = []
            for line in dist.requires or []:
                try:
                    req = Requirement(line)
                except InvalidRequirement:
                    continue
                if req.marker is None or req.marker.evaluate({"extra": ""}):
                    names.append(canonicalize_name(req.name))
            requires[canonicalize_name(dist.metadata["Name"])] = names
        pending = list(kept)
        while pending:
            for dep in requires.get(pending.pop(), []):
                if dep not in kept:
                    kept.add(dep)
                    pending.append(dep)
        return kept

    def _restore_versions(self, versions_file: Path, plugin_id: str) -> None:
        """Reinstall the packages a reinstall changed or removed. Best-effort."""
        try:
            before = json.loads(versions_file.read_text(encoding="utf-8"))
            versions_file.unlink()
        except (OSError, ValueError):
            return
        now = _target_versions()
        # Packages pip pulled in as dependencies of the replacement were absent
        # before it ran, so this plugin's rollback may remove them, unless a
        # plugin installed since (the install lock is not held across the
        # check) needs them or something they depend on.
        kept = self._kept_by_others(plugin_id)
        self._uninstall_pip_requirements(
            [name for name in now if name not in before and name not in kept]
        )
        pins = [
            f"{name}=={version}" for name, version in before.items() if now.get(name) != version
        ]
        if not pins:
            return
        cmd = [*self._resolve_pip(plugin_packages_dir()), "--upgrade", *pins]
        try:
            result = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
            if result.returncode != 0:
                logger.error(
                    "Could not restore packages {}: {}",
                    pins,
                    (result.stderr or result.stdout or "").strip(),
                )
        except (subprocess.TimeoutExpired, OSError) as e:
            logger.error("Could not restore packages {}: {}", pins, e)

    def _remove_empty_replaced_dir(self) -> None:
        try:
            (self.plugins_dir / REPLACED_DIR).rmdir()
        except OSError:
            pass

    def _uninstall_unneeded(self, packages: list[str], plugin_id: str, replacing: bool) -> None:
        """Uninstall ``packages`` except those another copy or plugin still declares."""
        needed = self._packages_required_by_others(plugin_id)
        if replacing:
            needed |= set(self._replaced_manifest(plugin_id).get("_installed_packages") or [])
        names = {_package_name(pkg) for pkg in needed}
        self._uninstall_pip_requirements(
            [pkg for pkg in packages if _package_name(pkg) not in names]
        )

    def finish_install(self, plugin_id: str) -> None:
        """The install passed its checks: drop the copy it replaced, if any."""
        if not self._replaced_path(plugin_id).exists():
            return
        old = self._replaced_manifest(plugin_id).get("_installed_packages") or []
        new = (self.get_plugin_manifest(plugin_id) or {}).get("_installed_packages") or []
        still_needed = {
            _package_name(pkg) for pkg in [*new, *self._packages_required_by_others(plugin_id)]
        }
        self._uninstall_pip_requirements(
            [pkg for pkg in old if _package_name(pkg) not in still_needed]
        )
        shutil.rmtree(self._replaced_path(plugin_id), ignore_errors=True)
        self._remove_empty_replaced_dir()
        write_dependency_stamp(self.plugins_dir)

    def rollback_install(self, plugin_id: str) -> None:
        """The install failed its checks: put back what was there before it."""
        if not self._replaced_path(plugin_id).exists():
            self.uninstall_plugin(plugin_id)
            return
        new = (self.get_plugin_manifest(plugin_id) or {}).get("_installed_packages") or []
        self._uninstall_unneeded(new, plugin_id, replacing=True)
        self._restore_replaced(plugin_id)

    def recover_interrupted_reinstalls(self) -> None:
        """At start: a copy still set aside means its reinstall never finished."""
        replaced_dir = self.plugins_dir / REPLACED_DIR
        if not replaced_dir.is_dir():
            return
        for item in list(replaced_dir.iterdir()):
            try:
                logger.warning("Restoring plugin {}: its reinstall did not finish", item.name)
                self._restore_replaced(item.name)
            except (OSError, ValueError):
                logger.exception("Could not restore plugin {}", item.name)

    def _install_pip_requirements(self, manifest: dict[str, Any]) -> list[str]:
        """Install Python packages declared in plugin.json under dependencies.packages.

        Packages go into the persistent per-Python-version target on the data
        volume, not the image venv, so an image update does not drop them and
        an offline restart still has them (calvin-26c). The target is appended
        to ``sys.path`` afterwards (image packages win on conflicts), so the
        freshly installed plugin can be imported in this process right away.
        Raises ValueError if any package fails to install so the caller can roll back.
        """
        requirements: list[str] = (manifest.get("dependencies") or {}).get("packages", [])
        if not requirements:
            return []

        target = ensure_plugin_packages_dir()
        ensure_plugin_packages_on_path(target)
        pip_cmd = self._resolve_pip(target)
        logger.info(
            f"Installing pip packages for plugin {manifest.get('id')} "
            f"using {pip_cmd}: {requirements}"
        )
        installed: list[str] = []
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
                    installed.append(req)
                else:
                    error_output = (result.stderr or result.stdout or "(no output)").strip()
                    raise ValueError(
                        f"pip install failed for '{req}' (exit {result.returncode}):\n{error_output}"
                    )
            except subprocess.TimeoutExpired:
                raise ValueError(f"Timed out installing package '{req}' (120s limit)")
            except OSError as e:
                raise ValueError(f"Failed to launch pip for '{req}': {e}")

        return installed

    def _uninstall_pip_requirements(self, packages: list[str]) -> None:
        """Best-effort pip-uninstall of packages a plugin installed.

        Failures are logged, not raised — uninstall/rollback must not be blocked
        by a package that pip can't remove. See calvin-10s.
        """
        if not packages:
            return
        # Packages installed before calvin-26c live in the venv; newer ones live
        # in the persistent target. Uninstall from the target when it exists, and
        # fall back to the venv for a pre-upgrade install that has none.
        target = plugin_packages_dir()
        pip_cmd = self._resolve_uninstall_pip(target if target.is_dir() else None)
        for req in packages:
            cmd = [*pip_cmd, req]
            logger.info(f"Uninstalling pip package: {' '.join(str(c) for c in cmd)}")
            try:
                result = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
                if result.returncode == 0:
                    logger.info(f"Uninstalled: {req}")
                else:
                    logger.warning(
                        f"pip uninstall failed for '{req}' (exit {result.returncode}): "
                        f"{(result.stderr or result.stdout or '').strip()}"
                    )
            except (subprocess.TimeoutExpired, OSError) as e:
                logger.warning(f"Could not uninstall package '{req}': {e}")

    def _packages_required_by_others(self, exclude_plugin_id: str) -> set[str]:
        """Union of _installed_packages across all OTHER installed plugins.

        Used to avoid pip-uninstalling a package a different plugin still needs.
        """
        required: set[str] = set()
        for plugin in self.get_installed_plugins():
            if plugin.get("id") == exclude_plugin_id:
                continue
            required.update(plugin.get("_installed_packages") or [])
        return required

    @staticmethod
    def _resolve_uninstall_pip(target: Path | None = None) -> list[str]:
        """Like _resolve_pip but for uninstall (adds -y / --python as needed).

        With a ``target`` the packages are removed from that directory (the
        persistent plugin-packages target); without one, from the venv.
        """
        uv = shutil.which("uv")
        if uv:
            cmd = [uv, "pip", "uninstall"]
            if target is not None:
                cmd += ["--target", str(target)]
            cmd += ["--python", sys.executable]
            if sys.platform == "win32":
                return ["cmd", "/c"] + cmd
            return cmd
        bin_dir = Path(sys.executable).parent
        for candidate in ("pip", "pip3"):
            pip_bin = bin_dir / candidate
            if pip_bin.exists():
                cmd = [str(pip_bin), "uninstall", "-y"]
                if target is not None:
                    cmd += ["--target", str(target)]
                return cmd
        cmd = [sys.executable, "-m", "pip", "uninstall", "-y"]
        if target is not None:
            cmd += ["--target", str(target)]
        return cmd

    @staticmethod
    def _resolve_pip(target: Path | None = None) -> list[str]:
        """Return the best pip invocation prefix for the running venv or a target.

        Resolution order:
        1. uv pip install --python <exe> [--target <dir>] — UV-managed venvs (no pip binary)
        2. bin/pip install / bin/pip3 install [--target <dir>] — conventional venvs
        3. python -m pip install [--target <dir>] — last resort

        The returned list already includes "install"; append only the package name.
        ``--python`` goes *after* ``install`` (CLAUDE.md gotcha, commit 4d73ca2).
        """
        # 1. Prefer uv when available — works even when pip is absent from the venv.
        # On Windows, uv.exe must be launched via cmd /c (same pattern as npm) to avoid
        # STATUS_FATAL_APP_EXIT when spawning from within a running Python process.
        uv = shutil.which("uv")
        if uv:
            cmd = [uv, "pip", "install"]
            if target is not None:
                cmd += ["--target", str(target)]
            cmd += ["--python", sys.executable]
            if sys.platform == "win32":
                return ["cmd", "/c"] + cmd
            return cmd

        # 2. pip/pip3 binary sitting next to the interpreter
        bin_dir = Path(sys.executable).parent
        for candidate in ("pip", "pip3"):
            pip_bin = bin_dir / candidate
            if pip_bin.exists():
                cmd = [str(pip_bin), "install"]
                if target is not None:
                    cmd += ["--target", str(target)]
                return cmd

        # 3. Last resort
        cmd = [sys.executable, "-m", "pip", "install"]
        if target is not None:
            cmd += ["--target", str(target)]
        return cmd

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

        # Remove pip packages this plugin installed, but keep any that another
        # installed plugin still declares — avoids breaking a sibling's deps
        # while preventing shared-venv bloat across install/uninstall cycles
        # (calvin-10s). Read the manifest before the dir is deleted.
        manifest = self.get_plugin_manifest(plugin_id) or {}
        installed = manifest.get("_installed_packages") or []
        if installed:
            still_needed = self._packages_required_by_others(plugin_id)
            removable = [pkg for pkg in installed if pkg not in still_needed]
            self._uninstall_pip_requirements(removable)

        # Remove plugin directory (frontend assets live inside it, so they go too)
        shutil.rmtree(plugin_path)
        write_dependency_stamp(self.plugins_dir)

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
