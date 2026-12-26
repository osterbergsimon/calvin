"""Themes made in Calvin, and themes added from a file (calvin-dugi.1).

A theme made here **is** a theme package: it is written to
``{themes_dir}/{id}/theme.json`` exactly like an installed one, checked by the
same ``check_theme``, registered like one, backed up like one, and exported as
the stored file. ``made_here`` marks it (and holds the editor's recipe), so only
those themes can be changed in place; an installed theme is never edited (an
update would overwrite the change).

This module holds the pure parts the routes share: ids from names, building a
package from the editor's fields, version bumps and the name-clash answer.
"""

from __future__ import annotations

import json
import re
from typing import Any

from app.services.theme_contract import (
    RESERVED_THEME_IDS,
    SHAPE_API_VERSION,
    SHAPE_KEYS,
    ThemeCheck,
    check_theme,
)
from app.services.validation import validate_plugin_id

MADE_HERE_FROM = "calvin"
DEFAULT_DESCRIPTION = "Made in Calvin."
FIRST_VERSION = "1.0.0"
# The editor's recipe is a handful of choices; anything bigger is not one.
MADE_HERE_MAX_BYTES = 4096
NAME_MAX_LENGTH = 60
DESCRIPTION_MAX_LENGTH = 200
_ID_MAX_LENGTH = 64


def id_from_name(name: str) -> str:
    """A lowercase slug for a theme name (``"Plum Night!"`` → ``plum-night``)."""
    slug = re.sub(r"[^a-z0-9]+", "-", name.strip().lower()).strip("-")
    slug = slug[:_ID_MAX_LENGTH].rstrip("-")
    return slug or "theme"


def unique_id(base: str, taken: set[str]) -> str:
    """``base``, or ``base-2``, ``base-3``… on a clash; always a valid id."""
    if base not in taken:
        return base
    number = 2
    while True:
        suffix = f"-{number}"
        candidate = base[: _ID_MAX_LENGTH - len(suffix)].rstrip("-") + suffix
        if candidate not in taken:
            return candidate
        number += 1


def numbered_name(name: str, theme_id: str, base_id: str) -> str:
    """The name that goes with a numbered id: ``Plum`` added as ``plum-2`` is ``Plum 2``."""
    if theme_id == base_id:
        return name
    number = theme_id.rsplit("-", 1)[-1]
    return f"{name} {number}"


def bump_patch(version: Any) -> str:
    """``1.0.3`` → ``1.0.4``; anything unreadable starts again at 1.0.1."""
    parts = str(version).split(".")
    if len(parts) == 3 and all(part.isdigit() for part in parts):
        major, minor, patch = (int(part) for part in parts)
        return f"{major}.{minor}.{patch + 1}"
    return "1.0.1"


def is_made_here(manifest: dict[str, Any] | None) -> bool:
    return isinstance(manifest, dict) and isinstance(manifest.get("made_here"), dict)


def _clean_text(value: Any, field: str, limit: int, required: bool) -> str | None:
    if value is None:
        if required:
            raise ValueError(f"{field} is required")
        return None
    if not isinstance(value, str):
        raise ValueError(f"{field} must be text")
    text = " ".join(value.split())
    if required and not text:
        raise ValueError(f"{field} is required")
    if len(text) > limit:
        raise ValueError(f"{field} must be at most {limit} characters")
    return text


def _clean_recipe(recipe: Any) -> dict[str, Any]:
    if recipe is None:
        recipe = {}
    if not isinstance(recipe, dict):
        raise ValueError("made_here must be an object")
    cleaned = {**recipe, "from": MADE_HERE_FROM}
    if len(json.dumps(cleaned)) > MADE_HERE_MAX_BYTES:
        raise ValueError(f"made_here must be at most {MADE_HERE_MAX_BYTES} bytes")
    return cleaned


def build_package(
    theme_id: str,
    fields: dict[str, Any],
    version: str,
) -> tuple[dict[str, Any], ThemeCheck]:
    """The theme.json for a theme made here, and the contract's verdict on it.

    ``fields`` are the editor's: name, description, both palettes, the optional
    shape fields and the recipe. The package declares theme_api 3 only when it
    uses a shape field, so a colours-only theme still installs on a Calvin that
    reads theme_api 2. On success both palettes are written out in full (every
    derived ``-ink``/``-text`` pair), so the file stands on its own anywhere.

    Raises:
        ValueError: For a malformed name, description or recipe
    """
    validate_plugin_id(theme_id)
    name = _clean_text(fields.get("name"), "name", NAME_MAX_LENGTH, required=True)
    description = _clean_text(
        fields.get("description"), "description", DESCRIPTION_MAX_LENGTH, required=False
    )
    shape = {key: fields[key] for key in SHAPE_KEYS if fields.get(key) is not None}
    manifest: dict[str, Any] = {
        "id": theme_id,
        "name": name,
        "version": version,
        "theme_api": SHAPE_API_VERSION if shape else 2,
        "description": description or DEFAULT_DESCRIPTION,
        "variables": fields.get("variables"),
        "dark_mode": fields.get("dark_mode"),
        **shape,
        "made_here": _clean_recipe(fields.get("made_here")),
    }
    check = check_theme(manifest)
    if check.ok:
        manifest["variables"] = check.variables
        manifest["dark_mode"] = check.dark_mode
    return manifest, check


def clash_answer(
    manifest: dict[str, Any], taken: set[str], replaceable: set[str]
) -> dict[str, Any]:
    """What an upload whose id is taken answers (409): the two ways forward.

    "Add Plum 2" installs it beside the one here under the next free id;
    "Replace my Plum" is offered only over an installed theme, never over a
    built-in one or a plugin. ``reserved``: no theme is here, Calvin keeps the id.
    """
    theme_id = manifest["id"]
    name = str(manifest.get("name") or theme_id)
    suggested_id = unique_id(theme_id, taken)
    suggested_name = numbered_name(name, suggested_id, theme_id)
    reserved = theme_id in RESERVED_THEME_IDS and theme_id not in replaceable
    return {
        "code": "theme_exists",
        "message": (
            f"Calvin keeps this theme's id for itself. It can be added as {suggested_name}."
            if reserved
            else f"A theme called {name} is already here."
        ),
        "id": theme_id,
        "name": name,
        "suggested_id": suggested_id,
        "suggested_name": suggested_name,
        "can_replace": theme_id in replaceable,
        "reserved": reserved,
    }
