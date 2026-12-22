"""What the shared plugin package target holds, and what the plugins need from it.

``plugin_installer`` decides what to restore and what to remove from these two
answers only. Everything read here was written by packages Calvin does not trust,
so nothing in it may raise, and doubt always means "still needed".
"""

from __future__ import annotations

import csv
import os
import re
from collections.abc import Iterable, Mapping
from dataclasses import dataclass, field
from email import message_from_string
from pathlib import Path

from packaging.requirements import InvalidRequirement, Requirement
from packaging.utils import canonicalize_name

_LEADING_NAME = re.compile(r"\s*([A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?)")


@dataclass(frozen=True)
class TargetPackage:
    """One package in the target. ``files`` is None when its list can't be trusted."""

    version: str
    requires: tuple[str, ...] = ()
    files: frozenset[str] | None = frozenset()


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
        return path.read_bytes().decode("utf-8", errors="replace")
    except OSError:
        return ""


def _files(info: Path) -> frozenset[str] | None:
    """The files uv would delete with this package, relative to the target."""
    try:
        entries = [row[0] for row in csv.reader(_read(info / "RECORD").splitlines()) if row]
    except csv.Error:
        return None
    paths = frozenset(os.path.normcase(os.path.normpath(entry)) for entry in entries)
    if any(os.path.isabs(p) or p.split(os.sep)[0] == os.pardir for p in paths):
        return None
    return paths


def read_target(target: Path) -> dict[str, TargetPackage]:
    """Every package in ``target`` by canonical name.

    The name and version come from the ``<name>-<version>.dist-info`` directory,
    as in uv. A wheel can add a second such directory, with no or odd contents.
    """
    packages: dict[str, TargetPackage] = {}
    for info in sorted(target.glob("*.dist-info")):
        raw_name, _, version = info.name.removesuffix(".dist-info").partition("-")
        if not raw_name or not version:
            continue
        name = canonicalize_name(raw_name)
        headers = message_from_string(_read(info / "METADATA"))
        requires = tuple(str(line) for line in headers.get_all("Requires-Dist") or [])
        files = _files(info)
        twin = packages.get(name)
        if twin is not None:
            # Two directories, one name: uv removes both, and either may be the real one.
            version = twin.version
            requires = twin.requires + requires
            files = None if files is None or twin.files is None else files | twin.files
        packages[name] = TargetPackage(version, requires, files)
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
