"""Household pages: the built-in page, and what a screen may save without admin.

The dashboard always sends its whole copy of ``dashboardScreens``, also when it
only switched page. Without an admin session :func:`merge_screen_state` takes the
screen state out of that copy - the active page, each page's active region, and
the regions' view settings - and puts it on the stored pages. Everything else
(pages, names, regions, sizes, sources, clock bar) stays as stored.
"""

from __future__ import annotations

import asyncio
import copy
from collections.abc import Iterator
from typing import Any

from app.services.config_service import config_service

STORAGE_KEY = "dashboard_screens"

# Keeps the read-merge-write below from undoing an admin save that lands between.
_write_lock = asyncio.Lock()

# The view keys each region kind has, with the defaults the frontend fills in
# (viewForKind in frontend/src/utils/layout.js).
_VIEW_DEFAULTS: dict[str, dict[str, Any]] = {
    "calendar": {
        "mode": "month",
        "rolling": False,
        "weeks": 4,
        "days": 7,
        "extraWeeks": 0,
        "weekNumbers": None,
        "maxVisibleEvents": None,
    },
    "service": {"linkAction": None, "cardSize": None},
    "photos": {"fit": None},
}


class StructureChangeError(Exception):
    """The request changes the pages themselves, which needs admin."""


def default_dashboard_screens() -> dict[str, Any]:
    """The one page a household has before anyone edits it."""
    return {
        "version": 2,
        "activeScreenId": "screen-home",
        "screens": [
            {
                "id": "screen-home",
                "name": "Home",
                "layout": {
                    "version": 1,
                    "preset": "split_two",
                    "regions": [
                        {"id": "region-1", "kind": "calendar", "serviceId": None, "size": 70},
                        {"id": "region-2", "kind": "photos", "serviceId": None, "size": 30},
                    ],
                },
                "activeRegionId": "region-1",
            }
        ],
    }


def _leaves(regions: Any) -> Iterator[dict[str, Any]]:
    """The regions that show something: those without a split of their own."""
    for region in regions or []:
        split = region.get("split")
        if split:
            yield from _leaves(split.get("regions"))
        else:
            yield region


def _page_leaves(page: dict[str, Any]) -> dict[Any, dict[str, Any]]:
    return {leaf.get("id"): leaf for leaf in _leaves((page.get("layout") or {}).get("regions"))}


def _active_id(stored: Any, ids: list[Any]) -> Any:
    """The active id as the frontend reads it: an unknown one means the first."""
    return stored if stored in ids else next(iter(ids), None)


def _full_view(region: dict[str, Any]) -> dict[str, Any]:
    """The region's view with defaults filled in, limited to its kind's keys."""
    defaults = _VIEW_DEFAULTS.get(region.get("kind", ""), {})
    view = region.get("view") or {}
    return {key: view.get(key, default) for key, default in defaults.items()}


def _sources(region: dict[str, Any]) -> list[Any]:
    if region.get("split"):
        return []  # a split region shows its sub-regions, not its own sources
    ids = region.get("instanceIds")
    if ids is None:
        ids = [region["serviceId"]] if region.get("serviceId") else []
    return list(ids)


def _same_sizes(stored: list[dict[str, Any]], sent: list[dict[str, Any]]) -> bool:
    """Compare shares of the container; the frontend rounds them when it loads."""
    if len(stored) < 2:
        return True
    shares: list[list[float]] = []
    for regions in (stored, sent):
        sizes = [float(r["size"]) for r in regions if isinstance(r.get("size"), int | float)]
        total = sum(sizes)
        if len(sizes) != len(regions) or not total:
            return True
        shares.append([size * 100 / total for size in sizes])
    return all(abs(a - b) <= 1 for a, b in zip(*shares, strict=True))


def _same_regions(stored: Any, sent: Any) -> bool:
    stored, sent = stored or [], sent or []
    if len(stored) != len(sent) or not _same_sizes(stored, sent):
        return False
    for a, b in zip(stored, sent, strict=True):
        a_split, b_split = a.get("split") or {}, b.get("split") or {}
        if (
            a.get("id") != b.get("id")
            or a.get("kind") != b.get("kind")
            or _sources(a) != _sources(b)
            or a_split.get("direction") != b_split.get("direction")
            or not _same_regions(a_split.get("regions"), b_split.get("regions"))
        ):
            return False
    return True


def _same_structure(stored: dict[str, Any], sent: dict[str, Any]) -> bool:
    """True when both describe the same pages, apart from screen state."""
    if len(stored["screens"]) != len(sent["screens"]):
        return False
    for a, b in zip(stored["screens"], sent["screens"], strict=True):
        a_layout, b_layout = a.get("layout") or {}, b.get("layout") or {}
        if (
            a.get("id") != b.get("id")
            or (a.get("name") or "Screen") != (b.get("name") or "Screen")
            or (a.get("clockBar") or None) != (b.get("clockBar") or None)
            or a_layout.get("direction") != b_layout.get("direction")
            or not _same_regions(a_layout.get("regions"), b_layout.get("regions"))
        ):
            return False
    return True


def merge_screen_state(stored: dict[str, Any], sent: dict[str, Any]) -> dict[str, Any]:
    """Return ``stored`` with the screen state from ``sent``.

    A copy with other pages than the stored ones is normal: a screen polls, so
    it can be one admin edit behind. Its page switch still counts and the rest
    is left out. Only a request that carries no screen state at all, just other
    pages, raises :class:`StructureChangeError`, so the person is asked to sign in.
    """
    merged = copy.deepcopy(stored)
    changed = False

    page_ids = [page.get("id") for page in merged["screens"]]
    active = sent.get("activeScreenId")
    if active in page_ids:
        changed = active != _active_id(merged.get("activeScreenId"), page_ids)
        merged["activeScreenId"] = active

    sent_pages = {page["id"]: page for page in sent["screens"]}
    for page in merged["screens"]:
        sent_page = sent_pages.get(page.get("id"))
        if sent_page is None:
            continue
        leaves = _page_leaves(page)
        active_region = sent_page.get("activeRegionId")
        if active_region in leaves:
            stored_region = _active_id(page.get("activeRegionId"), list(leaves))
            changed = changed or active_region != stored_region
            page["activeRegionId"] = active_region
        for region_id, sent_leaf in _page_leaves(sent_page).items():
            leaf = leaves.get(region_id)
            if leaf is None or leaf.get("kind") != sent_leaf["kind"]:
                continue
            if sent_leaf.get("view") is None:
                continue
            known = _VIEW_DEFAULTS.get(leaf["kind"], {})
            changed = changed or _full_view(leaf) != _full_view(sent_leaf)
            leaf["view"] = {k: v for k, v in sent_leaf["view"].items() if k in known}

    if not changed and not _same_structure(stored, sent):
        raise StructureChangeError
    return merged


async def save_dashboard_screens(sent: dict[str, Any] | None, *, admin: bool) -> None:
    """Store checked pages for an admin, or only their screen state without one."""
    async with _write_lock:
        if admin:
            if sent is None:
                await config_service.delete_value(STORAGE_KEY)
            else:
                await config_service.set_value(STORAGE_KEY, sent)
            return
        if sent is None:
            raise StructureChangeError
        stored = await config_service.get_value(STORAGE_KEY)
        if not isinstance(stored, dict) or not isinstance(stored.get("screens"), list):
            stored = default_dashboard_screens()
        await config_service.set_value(STORAGE_KEY, merge_screen_state(stored, sent))
