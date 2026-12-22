"""The plugin catalog: whether a GitHub install came from it, and when it was last read.

The catalog's ``plugins.json`` is cached in ``<data dir>/plugin-catalog.json``
(updates design §4.1). A failed read keeps the last good copy.
"""

import json
import math
import re
import time
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import httpx
from loguru import logger

from app.config import settings
from app.services.config_service import config_service

CHECK_INTERVAL_SECONDS = 60
CACHE_FILE = "plugin-catalog.json"
# Installs from the catalog's own branch; any other branch is "from GitHub".
CATALOG_BRANCHES = ("main", "master")
_ENTRY_KEYS = ("id", "name", "version", "calvin", "releases")
_GITHUB_REPO = re.compile(r"github\.com[/:]([^/]+)/([^/]+?)(?:\.git)?/?$")

_last_check: float | None = None


class CheckTooSoonError(Exception):
    def __init__(self, retry_after: int):
        super().__init__(f"Try again in {retry_after} seconds.")
        self.retry_after = retry_after


def _monotonic() -> float:
    return time.monotonic()


def reset_rate_limit() -> None:
    global _last_check
    _last_check = None


async def _catalog_repo() -> tuple[str, str] | None:
    """Owner and name of the configured catalog repository, if it is on GitHub."""
    url = (
        await config_service.get_value("plugin_catalog_repo")
        or await config_service.get_value("pluginCatalogRepo")
        or settings.plugin_catalog_repo
    )
    match = _GITHUB_REPO.search(str(url))
    return (match.group(1), match.group(2)) if match else None


async def github_origin(owner: str, repo: str, branch: str) -> dict[str, str]:
    """The ``installed_from`` record of an install from ``owner/repo`` at ``branch``."""
    catalog = await _catalog_repo()
    from_catalog = (
        catalog is not None
        and (owner.lower(), repo.lower()) == (catalog[0].lower(), catalog[1].lower())
        and branch in CATALOG_BRANCHES
    )
    return {
        "kind": "catalog" if from_catalog else "github",
        # Rebuilt from its parts so credentials typed into the address are not kept.
        "repo": f"https://github.com/{owner}/{repo}",
        "ref": branch,
    }


def _cache_path() -> Path:
    return settings.data_dir / CACHE_FILE


def _read_cache() -> dict[str, Any]:
    try:
        cache = json.loads(_cache_path().read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return cache if isinstance(cache, dict) else {}


def _write_cache(cache: dict[str, Any]) -> None:
    path = _cache_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(".tmp")
    temporary.write_text(json.dumps(cache), encoding="utf-8")
    temporary.replace(path)


def check_state() -> dict[str, str | None]:
    """When the catalog was last read, and why the latest try failed."""
    cache = _read_cache()
    return {"checked_at": cache.get("checked_at"), "check_error": cache.get("check_error")}


async def _fetch_entries() -> list[dict[str, Any]]:
    """The catalog's entries. Raises ``ValueError`` with a sentence a person can read."""
    catalog = await _catalog_repo()
    if catalog is None:
        raise ValueError("The plugin catalog address is not a GitHub repository.")
    url = f"https://raw.githubusercontent.com/{catalog[0]}/{catalog[1]}/HEAD/plugins.json"
    try:
        async with httpx.AsyncClient(timeout=20.0) as client:
            response = await client.get(url, follow_redirects=True)
    except httpx.HTTPError as e:
        logger.warning("Plugin catalog check failed: {}", e)
        raise ValueError("Couldn't reach the plugin catalog.") from e
    if response.status_code != 200:
        logger.warning("Plugin catalog check got HTTP {}", response.status_code)
        raise ValueError(f"The plugin catalog answered {response.status_code}.")
    try:
        plugins = json.loads(response.content)["plugins"]
        return [{k: entry[k] for k in _ENTRY_KEYS if k in entry} for entry in plugins]
    except (ValueError, KeyError, TypeError) as e:
        logger.warning("Plugin catalog is not readable: {}", e)
        raise ValueError("The plugin catalog's list could not be read.") from e


async def check_now() -> dict[str, str | None]:
    """Read the catalog again, at most once a minute.

    Raises:
        CheckTooSoonError: A check ran less than a minute ago.
    """
    global _last_check
    now = _monotonic()
    if _last_check is not None and now - _last_check < CHECK_INTERVAL_SECONDS:
        raise CheckTooSoonError(math.ceil(CHECK_INTERVAL_SECONDS - (now - _last_check)))
    # Set before the fetch, so a second request cannot start one alongside it.
    _last_check = now

    try:
        entries = await _fetch_entries()
    except ValueError as e:
        _write_cache({**_read_cache(), "check_error": str(e)})
    else:
        _write_cache(
            {
                "checked_at": datetime.now(UTC).isoformat(),
                "check_error": None,
                "plugins": entries,
            }
        )
    return check_state()
