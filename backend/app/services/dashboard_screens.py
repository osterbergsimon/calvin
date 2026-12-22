"""Household pages: the built-in page, and what a screen may save without admin.

The dashboard sends only what it changed, and :func:`apply_change` puts that on
the stored pages: the active page or a region's view settings, and with admin a
row's region sizes.

A screen that still runs an older dashboard sends its whole copy of
``dashboardScreens``, also when it only switched page. Without an admin session
:func:`merge_screen_state` takes the screen state out of that copy - the active
page, each page's active region, and the regions' view settings - and puts it on
the stored pages. Everything else (pages, names, regions, sizes, sources, clock
bar) stays as stored.
"""

from __future__ import annotations

import asyncio
import copy
import itertools
from collections.abc import Iterator
from typing import Any

from app.schemas.dashboard_screens import MAX_NAME_LENGTH, MAX_PAGES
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


class PageLimitError(Exception):
    """The request adds pages, or lengthens a name, past the limit."""


class OutdatedChangeError(Exception):
    """The change names a page or region that is not stored (any more)."""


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


def _dicts(value: Any) -> list[dict[str, Any]]:
    return [item for item in value if isinstance(item, dict)] if isinstance(value, list) else []


def _has_id(item: dict[str, Any]) -> bool:
    return isinstance(item.get("id"), str) and bool(item["id"])


def _fill_regions(regions: list[dict[str, Any]], ids: Iterator[str], kinds: Iterator[str]) -> None:
    """Give regions the ids and kinds that normalizeDashboardLayout in layout.js would."""
    for region, fallback, fallback_kind in zip(regions, ids, kinds, strict=False):
        if not _has_id(region):
            region["id"] = fallback
        kind = region.get("kind")
        if not isinstance(kind, str) or kind not in _VIEW_DEFAULTS:
            region["kind"] = fallback_kind
        if not isinstance(region.get("view") or {}, dict):
            del region["view"]
        split = region.get("split")
        if not split:
            continue
        if not isinstance(split, dict):
            region["split"] = None
            continue
        split["regions"] = _dicts(split.get("regions"))
        parent = region["id"]
        _fill_regions(
            split["regions"],
            (f"{parent}-{chr(97 + n)}" for n in itertools.count()),
            itertools.repeat("photos"),
        )


def usable_dashboard_screens(stored: Any) -> dict[str, Any]:
    """The stored pages as every screen gets them, and as changes are applied.

    A value that holds no page at all is the built-in page. Entries that are no
    page or region are left out, and a missing id or an unknown kind is filled in
    the same way each time, so a screen and the server mean the same region by it.
    """
    pages = _dicts(stored.get("screens")) if isinstance(stored, dict) else []
    if not pages:
        return default_dashboard_screens()
    screens = copy.deepcopy({**stored, "screens": pages})
    used = {page["id"] for page in pages if _has_id(page)}
    for page in screens["screens"]:
        if not _has_id(page):
            number = next(n for n in itertools.count(1) if f"screen-{n}" not in used)
            page["id"] = f"screen-{number}"
            used.add(page["id"])
        layout = page["layout"] if isinstance(page.get("layout"), dict) else {}
        page["layout"] = layout
        layout["regions"] = (
            _dicts(layout.get("regions"))
            or (default_dashboard_screens()["screens"][0]["layout"]["regions"])
        )
        _fill_regions(
            layout["regions"],
            (f"region-{n}" for n in itertools.count(1)),
            itertools.chain(("calendar", "photos"), itertools.repeat("service")),
        )
    return screens


def _sub_regions(region: dict[str, Any]) -> list[dict[str, Any]]:
    """The regions inside a split. One alone is no split, as in layout.js."""
    regions = (region.get("split") or {}).get("regions") or []
    return regions if len(regions) > 1 else []


def _leaves(regions: Any) -> Iterator[dict[str, Any]]:
    """The regions that show something: those without a split of their own."""
    for region in regions or []:
        subs = _sub_regions(region)
        if subs:
            yield from _leaves(subs)
        else:
            yield region


def _page_leaves(page: dict[str, Any]) -> dict[Any, dict[str, Any]]:
    """The page's regions by id; of two with one id the first, as in setRegionView."""
    leaves: dict[Any, dict[str, Any]] = {}
    for leaf in _leaves((page.get("layout") or {}).get("regions")):
        leaves.setdefault(leaf.get("id"), leaf)
    return leaves


def _active_id(stored: Any, ids: list[Any]) -> Any:
    """The active id as the frontend reads it: an unknown one means the first."""
    return stored if stored in ids else next(iter(ids), None)


def _full_view(region: dict[str, Any]) -> dict[str, Any]:
    """The region's view with defaults filled in, limited to its kind's keys."""
    defaults = _VIEW_DEFAULTS.get(region.get("kind", ""), {})
    view = region.get("view") or {}
    return {key: view.get(key, default) for key, default in defaults.items()}


def _sources(region: dict[str, Any]) -> list[Any]:
    if _sub_regions(region):
        return []  # a split region shows its sub-regions, not its own sources
    ids = region.get("instanceIds")
    if not isinstance(ids, list):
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
        a_subs, b_subs = _sub_regions(a), _sub_regions(b)
        if (
            a.get("id") != b.get("id")
            or a.get("kind") != b.get("kind")
            or _sources(a) != _sources(b)
            or not _same_regions(a_subs, b_subs)
            or (a_subs and a["split"].get("direction") != b["split"].get("direction"))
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


def _set_sizes(regions: list[dict[str, Any]], sizes: dict[str, Any]) -> set[str]:
    """Resize each row or split whose regions are all in ``sizes``; return their ids."""
    done: set[str] = set()
    ids = {region["id"] for region in regions}
    if ids and ids <= sizes.keys():
        for region in regions:
            region["size"] = sizes[region["id"]]
        done |= ids
    for region in regions:
        done |= _set_sizes(_sub_regions(region), sizes)
    return done


def apply_change(stored: dict[str, Any], change: dict[str, Any]) -> dict[str, Any]:
    """Return ``stored`` with a checked ``dashboardScreensChange`` applied.

    Raises :class:`OutdatedChangeError` when any part of it does not fit.
    """
    changed = copy.deepcopy(stored)
    pages: dict[str, dict[str, Any]] = {}
    for page in changed["screens"]:
        pages.setdefault(page["id"], page)

    active = change.get("activeScreenId")
    if active is not None:
        if active not in pages:
            raise OutdatedChangeError
        changed["activeScreenId"] = active

    if view_change := change.get("regionView"):
        page = pages.get(view_change["screenId"])
        leaf = _page_leaves(page).get(view_change["regionId"]) if page else None
        patch = view_change["view"]
        if leaf is None or not patch.keys() <= _VIEW_DEFAULTS.get(leaf.get("kind", ""), {}).keys():
            raise OutdatedChangeError
        if patch:
            view = {**(leaf.get("view") or {}), **patch}
            leaf["view"] = {
                key: value for key, value in view.items() if value is not None or key not in patch
            }

    if size_change := change.get("regionSizes"):
        page = pages.get(size_change["screenId"])
        sizes = size_change["sizes"]
        if page is None or _set_sizes(page["layout"]["regions"], sizes) != sizes.keys():
            raise OutdatedChangeError
    return changed


async def _read_pages() -> dict[str, Any]:
    """The stored pages. A failed read raises, so nothing is written after it."""
    return usable_dashboard_screens(await config_service.get_value_for_update(STORAGE_KEY))


async def _check_limits(sent: dict[str, Any]) -> None:
    """Refuse to go past a limit, or further past it.

    A household that is over one already can still save its pages, so it can
    repair them step by step.
    """
    count = len(sent["screens"])
    long_names = {
        page["id"]: page["name"]
        for page in sent["screens"]
        if len(page.get("name") or "") > MAX_NAME_LENGTH
    }
    if count <= MAX_PAGES and not long_names:
        return
    stored = (await _read_pages())["screens"]
    if count > MAX_PAGES and count > len(stored):
        raise PageLimitError(f"dashboardScreens: at most {MAX_PAGES} pages")
    stored_names = {page["id"]: page.get("name") for page in stored}
    if any(len(name) > len(stored_names.get(id_) or "") for id_, name in long_names.items()):
        raise PageLimitError(f"dashboardScreens: a page name has at most {MAX_NAME_LENGTH} letters")


async def save_dashboard_screens(sent: dict[str, Any] | None, *, admin: bool) -> None:
    """Store checked pages for an admin, or only their screen state without one."""
    async with _write_lock:
        if admin:
            if sent is None:
                await config_service.delete_value(STORAGE_KEY)
            else:
                await _check_limits(sent)
                await config_service.set_value(STORAGE_KEY, sent)
            return
        if sent is None:
            raise StructureChangeError
        merged = merge_screen_state(await _read_pages(), sent)
        await config_service.set_value(STORAGE_KEY, merged)


async def save_dashboard_change(change: dict[str, Any], *, admin: bool) -> None:
    """Apply what a screen changed to the stored pages. Region sizes need admin."""
    if change.get("regionSizes") and not admin:
        raise StructureChangeError
    async with _write_lock:
        changed = apply_change(await _read_pages(), change)
        await config_service.set_value(STORAGE_KEY, changed)
