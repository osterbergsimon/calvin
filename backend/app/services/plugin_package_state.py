"""What the shared plugin package target holds, and what the plugins need from it.

``plugin_installer`` decides what to restore and what to remove from these two
answers only. Everything read here was written by packages Calvin does not trust,
so nothing in it may raise, and doubt always means "still needed".

A package may bring one metadata entry: its own. ``unusable_metadata`` names the
others, and ``set_aside_metadata`` moves them out of a target. The container's
entrypoint runs this file as a script to do the latter.
"""

from __future__ import annotations

import csv
import os
import re
import shutil
import subprocess
import sys
import tempfile
from collections.abc import Callable, Iterable, Mapping
from dataclasses import dataclass, field, replace
from email import message_from_string
from graphlib import CycleError, TopologicalSorter
from pathlib import Path

from packaging.requirements import InvalidRequirement, Requirement
from packaging.utils import canonicalize_name

# What uv takes for the metadata of a package, by the end of its name.
_METADATA_SUFFIXES = (".dist-info", ".egg-info", ".egg-link")
# Next to the target, so nothing in them is importable.
SET_ASIDE_DIRNAME = "set-aside"
STAGING_PREFIX = ".staging-"

_LEADING_NAME = re.compile(r"\s*([A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?)")


@dataclass(frozen=True)
class TargetPackage:
    """One package in the target."""

    version: str
    requires: tuple[str, ...] = ()
    # What its file lists name, relative to the target.
    files: frozenset[str] = frozenset()
    # False when uv would delete more than ``files`` with it.
    removable: bool = True


@dataclass
class Needs:
    """The packages the plugins need, directly or through another package.

    ``complete`` is False when a plugin declares something without a package name
    (a bare URL): then any package may be the one it needs.
    """

    requirements: dict[str, list[Requirement]] = field(default_factory=dict)
    complete: bool = True

    def keeps(self, name: str) -> bool:
        return not self.complete or name in self.requirements

    def accepts(self, name: str, version: str) -> bool:
        """Whether every requirement on ``name`` allows ``version``."""
        return all(_allows(req, version) for req in self.requirements.get(name, []))

    def broken_by(self, name: str, old: str, now: str) -> bool:
        """Whether going from version ``now`` back to ``old`` breaks a requirement."""
        return any(
            _allows(req, now) and not _allows(req, old) for req in self.requirements.get(name, [])
        )


def _allows(req: Requirement, version: str) -> bool:
    try:
        return req.specifier.contains(version, prereleases=True)
    except ValueError:  # InvalidVersion
        return False


def _read(path: Path) -> str:
    try:
        # Without a byte order mark, as uv reads it.
        return path.read_bytes().decode("utf-8-sig", errors="replace")
    except OSError:
        return ""


def _listed(info: Path) -> tuple[set[str], bool]:
    """The entries of a package's file list, and whether all of it could be read."""
    paths: set[str] = set()
    try:
        for row in csv.reader(_read(info / "RECORD").splitlines()):
            if row:
                paths.add(os.path.normcase(os.path.normpath(row[0])))
    except csv.Error:
        return paths, False
    return paths, True


def _files(info: Path) -> tuple[frozenset[str], bool]:
    """The entries of a package's file list, and whether uv would delete only those."""
    paths, only_those = _listed(info)
    for path in paths:
        if os.path.isabs(path) or path.split(os.sep)[0] == os.pardir:
            only_those = False
        # uv deletes a directory with everything in it, whoever's it is.
        elif os.path.isdir(info.parent / path):
            only_those = False
    return frozenset(paths), only_those


def _old_style_names(target: Path) -> set[str]:
    """Packages with an ``.egg-info`` or ``.egg-link``: uv deletes what that names too.

    The stem of an egg-link is the whole name; an egg-info has a version after it.
    """
    names = {path.stem.partition("-")[0] for path in target.glob("*.egg-info")}
    names |= {path.stem for path in target.glob("*.egg-link")}
    return {canonicalize_name(name) for name in names}


def _read_package(info: Path) -> tuple[str, TargetPackage] | None:
    """The canonical name and the package of one ``<name>-<version>.dist-info``."""
    raw_name, _, version = info.name.removesuffix(".dist-info").partition("-")
    if not raw_name or not version:
        return None
    headers = message_from_string(_read(info / "METADATA"))
    requires = tuple(str(line) for line in headers.get_all("Requires-Dist") or [])
    return canonicalize_name(raw_name), TargetPackage(version, requires, *_files(info))


def read_target(target: Path) -> dict[str, TargetPackage]:
    """Every package in ``target`` by canonical name.

    The name and version come from the ``<name>-<version>.dist-info`` directory,
    as in uv. A wheel can add a second such directory, with no or odd contents.
    """
    packages: dict[str, TargetPackage] = {}
    old_style = _old_style_names(target)
    for info in sorted(target.glob("*.dist-info")):
        found = _read_package(info)
        if found is None:
            continue
        name, package = found
        package = replace(package, removable=package.removable and name not in old_style)
        twin = packages.get(name)
        if twin is not None:
            # Two directories, one name: uv removes both, and either may be the real one.
            package = TargetPackage(
                twin.version,
                twin.requires + package.requires,
                twin.files | package.files,
                twin.removable and package.removable,
            )
        packages[name] = package
    return packages


def requirement_name(text: str) -> str | None:
    """The canonical package name in a requirement string, or None if it has none."""
    try:
        return canonicalize_name(Requirement(text).name)
    except InvalidRequirement:
        return None


def _applies(req: Requirement, extras: Iterable[str]) -> bool:
    if req.marker is None:
        return True
    try:
        return any(req.marker.evaluate({"extra": extra}) for extra in ("", *extras))
    except Exception:  # noqa: BLE001 - a marker can parse and still not evaluate
        return True


def find_needs(declared: Iterable[str], packages: Mapping[str, TargetPackage]) -> Needs:
    """Follow the ``declared`` requirements through the metadata of ``packages``."""
    needs = Needs()
    pending: list[tuple[str, frozenset[str]]] = []
    for text in declared:
        if requirement_name(text) is None:
            needs.complete = False
        else:
            pending.append((text, frozenset()))
    seen = set(pending)
    while pending:
        text, extras = pending.pop()
        try:
            req = Requirement(text)
        except InvalidRequirement:
            # Old metadata such as "dep (>1.dev)": uv repairs it and installs dep.
            match = _LEADING_NAME.match(text)
            if match is None:
                continue
            req = Requirement(match[1])
        if not _applies(req, extras):
            continue
        name = canonicalize_name(req.name)
        needs.requirements.setdefault(name, []).append(req)
        if name in packages:
            for line in packages[name].requires:
                step = (line, frozenset(req.extras))
                if step not in seen:
                    seen.add(step)
                    pending.append(step)
    return needs


def _metadata_entries(target: Path) -> list[Path]:
    try:
        return sorted(p for p in target.iterdir() if p.name.endswith(_METADATA_SUFFIXES))
    except OSError:
        return []


def _in_order(before: Mapping[str, set[str]]) -> list[str]:
    """Every name after the names it maps to; without those that wait for a cycle."""
    sorter = TopologicalSorter(before)
    try:
        sorter.prepare()
    except CycleError:
        pass  # The sorter still gives what does not depend on the cycle.
    order: list[str] = []
    while ready := sorter.get_ready():
        order += ready
        sorter.done(*ready)
    return order


def _brought_by_others(target: Path) -> list[Path]:
    """The metadata entries that a package other than their own put there.

    uv lists every file it installs in the ``RECORD`` of the package, that file
    included. So a ``dist-info`` that does not list itself was not made by an
    install, and an entry that another package lists came with that package.
    """
    entries = {os.path.normcase(path.name): path for path in _metadata_entries(target)}
    lists: dict[str, set[str]] = {}
    listed_by: dict[str, set[str]] = {name: set() for name in entries}
    foreign: set[str] = set()
    for name, path in entries.items():
        files = _listed(path)[0]
        own = any(file.startswith(name + os.sep) for file in files)
        if path.name.endswith(".dist-info") and not own:
            foreign.add(name)
        lists[name] = {file.split(os.sep)[0] for file in files} & entries.keys() - {name}
    for name, others in lists.items():
        for other in others:
            listed_by[other].add(name)
    # Entries that list each other: an install makes no such pair.
    foreign |= entries.keys() - set(_in_order(lists)) - set(_in_order(listed_by))
    # A list counts only if its own entry does, so go from the listing to the listed.
    for name in _in_order({n: by - foreign for n, by in listed_by.items() if n not in foreign}):
        if name not in foreign:
            foreign |= lists[name]
    return [path for name, path in entries.items() if name in foreign]


def brought_by(target: Path) -> dict[str, list[str]]:
    """For each metadata entry, the other packages that list files in it."""
    packages: dict[str, list[str]] = {}
    entries = _metadata_entries(target)
    for lister in entries:
        tops = {file.split(os.sep)[0] for file in _listed(lister)[0]}
        for path in entries:
            if path != lister and os.path.normcase(path.name) in tops:
                name = lister.name.removesuffix(".dist-info")
                packages.setdefault(path.name, []).append(name)
    return packages


def _uv_reads(target: Path) -> bool:
    """Whether uv can read the metadata in ``target``: if not, it refuses every action."""
    cmd = ["uv", "pip", "list", "--target", str(target), "--python", sys.executable]
    if sys.platform == "win32":  # As PluginInstaller._uv_pip.
        cmd = ["cmd", "/c", *cmd]
    return subprocess.run(cmd, capture_output=True, timeout=120).returncode == 0


def _unreadable(target: Path) -> list[Path]:
    """The metadata entries that uv cannot read, found by showing it one at a time."""
    if _uv_reads(target):
        return []
    entries = _metadata_entries(target)
    unreadable = []
    with tempfile.TemporaryDirectory(prefix=STAGING_PREFIX, dir=target.parent) as scratch:
        probe = Path(scratch)
        # An egg-link can point at anything else in the target.
        for path in target.iterdir():
            if path not in entries:
                (probe / path.name).symlink_to(path)
        if not _uv_reads(probe):
            return []  # uv itself does not work.
        for path in entries:
            copy = probe / path.name
            if path.is_dir():
                shutil.copytree(path, copy, symlinks=True)
            else:
                shutil.copy2(path, copy, follow_symlinks=False)
            if not _uv_reads(probe):
                unreadable.append(path)
            if copy.is_dir() and not copy.is_symlink():
                shutil.rmtree(copy)
            else:
                copy.unlink()
    return unreadable


def unusable_metadata(target: Path) -> list[str]:
    """The metadata entries that are not a package's own, or that uv cannot read.

    Raises OSError or SubprocessError if uv does not run.
    """
    found = {path.name for path in [*_brought_by_others(target), *_unreadable(target)]}
    if not found and not _uv_reads(target):
        found.add("(an entry uv cannot read)")
    return sorted(found)


def _forget_missing_metadata(target: Path, warn: Callable[[str], object]) -> None:
    """Take metadata entries that are gone out of the file lists of other packages.

    Otherwise a package installed under such a name later would seem to be theirs.
    """
    entries = _metadata_entries(target)
    present = {os.path.normcase(path.name) for path in entries}
    for info in entries:

        def gone(file: str) -> bool:
            top = os.path.normcase(os.path.normpath(file)).split(os.sep)[0]
            return top.endswith(_METADATA_SUFFIXES) and top not in present

        files, complete = _listed(info)
        if not complete or not any(gone(file) for file in files):
            continue
        rows = [r for r in csv.reader(_read(info / "RECORD").splitlines()) if r and not gone(r[0])]
        try:
            # Not in the metadata folder: the package decides what that holds.
            with tempfile.TemporaryDirectory(prefix=STAGING_PREFIX, dir=target.parent) as scratch:
                partial = Path(scratch) / "RECORD"
                with partial.open("w", encoding="utf-8", newline="") as record:
                    csv.writer(record, lineterminator="\n").writerows(rows)
                partial.replace(info / "RECORD")
        except OSError as e:
            warn(f"could not update the file list of {info.name}: {e}")


def _warn_on_stderr(message: str) -> None:
    print(f"WARNING: {message}", file=sys.stderr)


def set_aside_metadata(target: Path, warn: Callable[[str], object] = _warn_on_stderr) -> list[str]:
    """Move what ``unusable_metadata`` finds next to the target. Returns the names.

    No file is deleted and no module moves; entries for metadata that is gone are
    taken out of the file lists. Never raises: ``warn`` gets what went wrong, and
    what cannot be moved now is tried again next time.
    """
    moved: list[str] = []

    def move(paths: list[Path]) -> None:
        for path in paths:
            aside = target.parent / SET_ASIDE_DIRNAME
            aside.mkdir(exist_ok=True)
            # A folder per copy keeps the names, and every earlier copy.
            path.rename(Path(tempfile.mkdtemp(prefix="", dir=aside)) / path.name)
            moved.append(path.name)

    if target.is_dir():
        try:
            move(_brought_by_others(target))
            move(_unreadable(target))
        except (OSError, shutil.Error, subprocess.SubprocessError) as e:
            warn(f"could not set package metadata aside: {e}")
        _forget_missing_metadata(target, warn)
    return moved


def packages_set_aside(target: Path) -> dict[str, list[TargetPackage]]:
    """The packages whose metadata was set aside, by name, the last one moved first."""

    def moved_at(info: Path) -> int:
        try:
            return info.parent.stat().st_mtime_ns
        except OSError:
            return 0

    packages: dict[str, list[TargetPackage]] = {}
    infos = (target.parent / SET_ASIDE_DIRNAME).glob("*/*.dist-info")
    for info in sorted(infos, key=moved_at, reverse=True):
        found = _read_package(info)
        if found is not None:
            packages.setdefault(found[0], []).append(found[1])
    return packages


def copy_metadata(target: Path, staging: Path) -> None:
    """Make uv see the packages of ``target`` in ``staging``, without their files."""
    for info in target.glob("*.dist-info"):
        if not info.is_dir():
            continue
        copy = staging / info.name
        copy.mkdir()
        names = ["RECORD"]
        for path in info.iterdir():
            if path.is_file() and path.name != "RECORD":
                shutil.copyfile(path, copy / path.name)
                names.append(path.name)
        # It lists what is in the copy, and that is only the metadata.
        with (copy / "RECORD").open("w", encoding="utf-8", newline="") as record:
            csv.writer(record).writerows([f"{info.name}/{name}", "", ""] for name in names)


if __name__ == "__main__":
    for entry in set_aside_metadata(Path(sys.argv[1])):
        print(entry)
