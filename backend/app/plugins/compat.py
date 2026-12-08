"""Whether this Calvin is new enough for a plugin (``requirements.calvin``).

A requirement is ``>=`` and ``<`` clauses, comma-separated, with versions spelled
the way Calvin spells its own (``0.1.0-rc.4``). Anything else is not met.

A release build compares :func:`app.version.get_version`. A development build
(a develop image, or a checkout off the release tag) meets every requirement:
its version lags the code it carries, so comparing it would refuse plugins on
exactly the hosts that can run them.

See docs/superpowers/specs/2026-12-08-updates-design.md section 2.
"""

import os
import re
import subprocess
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Any

from packaging.specifiers import SpecifierSet
from packaging.version import InvalidVersion, Version

from app import __version__
from app.version import get_version

_REPO_ROOT = Path(__file__).resolve().parents[3]
_CLAUSE = re.compile(r"^(>=|<)\s*([0-9][0-9A-Za-z.+-]*)$")


class PluginNeedsNewerCalvinError(Exception):
    """A plugin's requirement is not met; nothing on disk has been changed."""

    def __init__(self, plugin_id: str, requires: Any, running: str):
        self.plugin_id = plugin_id
        self.requires = requires
        self.running = running
        super().__init__(f"Plugin {plugin_id} needs Calvin {requires}; this is {running}")


@dataclass(frozen=True)
class Compat:
    """The answer for one requirement."""

    requires: Any
    met: bool
    readable: bool = True
    # True when a newer Calvin would help (a lower bound is the unmet clause).
    update_helps: bool = False


@lru_cache(maxsize=1)
def is_release_build() -> bool:
    """A ``v*`` tag image, or a checkout whose HEAD is tagged ``v{__version__}``."""
    if os.environ.get("CALVIN_CHANNEL", "").strip() == "develop":
        return False
    if os.environ.get("CALVIN_VERSION", "").strip():
        return True
    try:
        result = subprocess.run(
            ["git", "tag", "--points-at", "HEAD"],
            cwd=_REPO_ROOT,
            capture_output=True,
            text=True,
            timeout=5,
        )
    except (OSError, subprocess.SubprocessError):
        return False
    return result.returncode == 0 and f"v{__version__}" in result.stdout.split()


def get_channel() -> str:
    return "release" if is_release_build() else "development"


def requirement_of(manifest: Any) -> Any:
    """``requirements.calvin`` of a plugin manifest, or None when it has none."""
    requirements = manifest.get("requirements") if isinstance(manifest, dict) else None
    return requirements.get("calvin") if isinstance(requirements, dict) else None


def _parse(requires: Any) -> list[tuple[str, Version]] | None:
    if not isinstance(requires, str):
        return None
    clauses = []
    for part in requires.split(","):
        match = _CLAUSE.match(part.strip())
        if not match:
            return None
        try:
            clauses.append((match.group(1), Version(match.group(2))))
        except InvalidVersion:
            return None
    return clauses


def check_requirement(requires: Any) -> Compat:
    """Compare a ``requirements.calvin`` value with the running Calvin."""
    if requires is None or not is_release_build():
        return Compat(requires, met=True)
    clauses = _parse(requires)
    if clauses is None:
        return Compat(requires, met=False, readable=False)
    try:
        running = Version(get_version())
    except InvalidVersion:
        return Compat(requires, met=True)
    unmet = [
        operator
        for operator, bound in clauses
        # prereleases=True: ">=0.1.0" must accept 0.2.0-rc.1.
        if not SpecifierSet(f"{operator}{bound}").contains(running, prereleases=True)
    ]
    return Compat(requires, met=not unmet, update_helps=">=" in unmet)


def require_compatible(plugin_id: str, manifest: Any) -> None:
    """Raise :class:`PluginNeedsNewerCalvinError` when the manifest's requirement is unmet."""
    result = check_requirement(requirement_of(manifest))
    if not result.met:
        raise PluginNeedsNewerCalvinError(plugin_id, result.requires, get_version())


def describe_requirement(requires: Any) -> str:
    """The sentence a person reads; mirrored in frontend/src/utils/calvinRequirement.js."""
    if _parse(requires) is None:
        return "This plugin's version requirement can't be read."
    # The versions as the plugin spells them, not in their PEP 440 form.
    clauses = [
        match.groups() for match in map(_CLAUSE.match, map(str.strip, requires.split(","))) if match
    ]
    lower = next((version for operator, version in clauses if operator == ">="), None)
    upper = next((version for operator, version in clauses if operator == "<"), None)
    if lower and upper:
        return f"Needs Calvin {lower} or later, before {upper}."
    if lower:
        return f"Needs Calvin {lower} or later."
    return f"Needs a Calvin older than {upper}."


def needs_newer_calvin_detail(error: PluginNeedsNewerCalvinError) -> dict[str, Any]:
    """The body of the 409 an install gets."""
    return {
        "code": "plugin_needs_newer_calvin",
        "message": describe_requirement(error.requires),
        "requires": error.requires,
        "running": error.running,
    }
