"""Themes made here, saved as a file and added from a file (calvin-dugi.1).

* ``POST /api/themes/custom`` makes a theme; ``PUT /api/themes/custom/{id}``
  changes one made here (never an installed one). Deleting goes through the
  existing ``DELETE /api/plugins/installed/{id}``.
* ``GET /api/themes/{id}/export`` is the stored package as a zip.
* ``POST /api/themes/install`` adds a theme from an uploaded zip.

Every write needs an admin session: ``route_policy`` denies unsafe methods by
default and none of these is a public write. The export is a public GET like
``GET /api/plugins/{id}``, which already serves the same theme.json.
"""

from __future__ import annotations

import asyncio
import shutil
import tempfile
import zipfile
from pathlib import Path, PurePosixPath
from typing import Any

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import Response
from loguru import logger
from pydantic import BaseModel, ConfigDict
from starlette.datastructures import FormData, UploadFile

from app.api.routes.plugins.themes import BUILTIN_THEMES, _register_theme_in_db
from app.models.db_models import PluginTypeDB
from app.services import custom_themes
from app.services.theme_contract import ThemeCheck, check_theme, install_error, log_ignored_keys
from app.services.theme_installer import PREVIEW_FILES, REQUIRED_THEME_FIELDS, theme_installer
from app.services.validation import (
    validate_manifest_required_fields,
    validate_plugin_id,
    validate_zip_structure,
)

router = APIRouter()

# A theme package is one small JSON file and perhaps a preview image.
MAX_UPLOAD_BYTES = 2 * 1024 * 1024
# The whole request: the file plus the multipart framing and on_clash. It is
# checked from Content-Length before the body is read, so no upload larger
# than this is ever spooled.
MAX_REQUEST_BYTES = MAX_UPLOAD_BYTES + 64 * 1024
MAX_UNPACKED_BYTES = 4 * 1024 * 1024
MAX_MEMBERS = 8
_ALLOWED_MEMBERS = frozenset(("theme.json", *PREVIEW_FILES))

# GET /api/plugins/{id} refuses these as a frontend bug, so no theme may use them.
_RESERVED_IDS = frozenset(("none", "null", "undefined"))

# Ids are chosen and files written under one lock, so two saves of "Plum" at
# once cannot both become plum.
_write_lock = asyncio.Lock()


class CustomThemeBody(BaseModel):
    """The editor's fields. The contract, not this model, judges the values."""

    model_config = ConfigDict(extra="forbid")

    name: str
    description: str | None = None
    variables: dict[str, Any]
    dark_mode: dict[str, Any]
    font: Any = None
    text_scale: Any = None
    corners: Any = None
    made_here: dict[str, Any] | None = None


def _refused(manifest: dict[str, Any], errors: list[str], **extra: Any) -> HTTPException:
    return HTTPException(
        status_code=422,
        detail={
            "code": "theme_refused",
            "message": install_error(manifest, ThemeCheck(errors=errors)),
            "errors": errors,
            **extra,
        },
    )


async def _taken_ids() -> set[str]:
    """Ids a new theme may not use: built-in and installed themes, and plugins."""
    taken = set(BUILTIN_THEMES) | _RESERVED_IDS
    if theme_installer.themes_dir.exists():
        taken.update(entry.name for entry in theme_installer.themes_dir.iterdir())
    taken.update(await PluginTypeDB.objects.values_list("type_id", flatten=True))
    return taken


async def _installed_theme_ids() -> set[str]:
    """Ids an upload may replace: installed themes only (not built-in, not plugins)."""
    return {
        theme_id
        for theme_id in theme_installer.installed_theme_versions()
        if theme_id not in BUILTIN_THEMES
    }


def _public(manifest: dict[str, Any]) -> dict[str, Any]:
    answer = dict(manifest)
    answer.pop("_installed_path", None)
    return answer


@router.post("/themes/custom", status_code=201)
async def create_custom_theme(body: CustomThemeBody) -> dict[str, Any]:
    """Make a theme. Its id comes from the name (``plum``, ``plum-2`` on a clash)."""
    fields = body.model_dump()
    async with _write_lock:
        taken = await _taken_ids()
        try:
            base_id = custom_themes.id_from_name(body.name)
            theme_id = custom_themes.unique_id(base_id, taken)
            manifest, check = custom_themes.build_package(
                theme_id, fields, custom_themes.FIRST_VERSION
            )
        except ValueError as e:
            raise HTTPException(
                status_code=422, detail={"code": "theme_invalid", "message": str(e)}
            )
        if not check.ok:
            raise _refused(manifest, check.errors)
        theme_installer.write_manifest(theme_id, manifest)
    await _register_theme_in_db(manifest)
    logger.info(f"Theme {theme_id} made here")
    return {"theme": manifest, "warnings": check.warnings}


@router.put("/themes/custom/{theme_id}")
async def update_custom_theme(theme_id: str, body: CustomThemeBody) -> dict[str, Any]:
    """Change a theme made here; the id stays and the patch version goes up."""
    try:
        validate_plugin_id(theme_id)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    async with _write_lock:
        stored = theme_installer.read_stored_manifest(theme_id)
        if stored is None or theme_id in BUILTIN_THEMES:
            raise HTTPException(status_code=404, detail=f"Theme {theme_id} not found")
        if not custom_themes.is_made_here(stored):
            raise HTTPException(
                status_code=409,
                detail={
                    "code": "theme_not_made_here",
                    "message": "An installed theme is never changed here: make a copy to change.",
                },
            )
        try:
            manifest, check = custom_themes.build_package(
                theme_id, body.model_dump(), custom_themes.bump_patch(stored.get("version"))
            )
        except ValueError as e:
            raise HTTPException(
                status_code=422, detail={"code": "theme_invalid", "message": str(e)}
            )
        if not check.ok:
            raise _refused(manifest, check.errors)
        theme_installer.write_manifest(theme_id, manifest)
    await _register_theme_in_db(manifest)
    logger.info(f"Theme {theme_id} changed (version {manifest['version']})")
    return {"theme": manifest, "warnings": check.warnings}


@router.get(
    "/themes/{theme_id}/export",
    response_class=Response,
    responses={
        200: {
            "content": {"application/zip": {"schema": {"type": "string", "format": "binary"}}},
            "description": "The theme package as a zip",
        }
    },
)
async def export_theme(theme_id: str) -> Response:
    """The stored package as ``{id}.zip`` holding ``{id}/theme.json``."""
    try:
        validate_plugin_id(theme_id)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    if theme_id in BUILTIN_THEMES:
        raise HTTPException(status_code=404, detail=f"Theme {theme_id} is built in")
    try:
        data = theme_installer.export_theme(theme_id)
    except ValueError:
        raise HTTPException(status_code=404, detail=f"Theme {theme_id} not found")
    return Response(
        content=data,
        media_type="application/zip",
        headers={"Content-Disposition": f'attachment; filename="{theme_id}.zip"'},
    )


async def _save_upload(file: UploadFile, target: Path) -> None:
    size = 0
    with open(target, "wb") as out:
        while chunk := await file.read(64 * 1024):
            size += len(chunk)
            if size > MAX_UPLOAD_BYTES:
                raise HTTPException(
                    status_code=413,
                    detail={
                        "code": "theme_too_large",
                        "message": "This file is too big to be a theme.",
                    },
                )
            out.write(chunk)


def _check_archive(zip_path: Path) -> None:
    """Refuse anything but a small zip of theme.json and a preview image."""
    unreadable = HTTPException(
        status_code=400,
        detail={"code": "theme_unreadable", "message": "This file is not a theme."},
    )
    if not zipfile.is_zipfile(zip_path):
        raise unreadable
    with zipfile.ZipFile(zip_path) as archive:
        members = archive.infolist()
        files = [m for m in members if not m.is_dir()]
        if len(members) > MAX_MEMBERS or sum(m.file_size for m in files) > MAX_UNPACKED_BYTES:
            raise unreadable
        for member in files:
            path = PurePosixPath(member.filename.replace("\\", "/"))
            if path.is_absolute() or ".." in path.parts or path.name not in _ALLOWED_MEMBERS:
                raise unreadable
            if len(path.parts) > 2:
                raise unreadable


def _check_length(request: Request) -> None:
    """Refuse a body that is missing its length or is too big, before reading it."""
    length = request.headers.get("content-length")
    if length is None:
        raise HTTPException(
            status_code=411,
            detail={"code": "length_required", "message": "Send the theme as a normal upload."},
        )
    try:
        size = int(length)
    except ValueError:
        raise HTTPException(status_code=400, detail="Bad Content-Length") from None
    if size > MAX_REQUEST_BYTES:
        raise HTTPException(
            status_code=413,
            detail={"code": "theme_too_large", "message": "This file is too big to be a theme."},
        )


def _form_parts(form: FormData) -> tuple[UploadFile, str | None]:
    """The upload's one file and on_clash."""
    file = form.get("file")
    on_clash = form.get("on_clash")
    if not isinstance(file, UploadFile):
        raise HTTPException(status_code=400, detail="Send the theme as the file field")
    if on_clash is not None and not isinstance(on_clash, str):
        raise HTTPException(status_code=400, detail="on_clash must be add or replace")
    return file, on_clash


# The body is read in the handler, not declared as File()/Form() parameters:
# FastAPI parses declared form parameters before the app's route-policy
# dependency runs, so a request without a session could make Calvin spool a
# large upload before the 401. This keeps the documented contract the same.
_INSTALL_BODY = {
    "requestBody": {
        "required": True,
        "content": {
            "multipart/form-data": {
                "schema": {
                    "type": "object",
                    "required": ["file"],
                    "properties": {
                        "file": {"type": "string", "format": "binary", "title": "File"},
                        "on_clash": {
                            "type": "string",
                            "enum": ["add", "replace"],
                            "title": "On Clash",
                        },
                    },
                }
            }
        },
    }
}


@router.post("/themes/install", status_code=201, openapi_extra=_INSTALL_BODY)
async def install_theme_file(request: Request) -> dict[str, Any]:
    """Add a theme from a file.

    A refused file answers 422 with the reasons and the theme's colours, so the
    editor can open it to be fixed. A taken id answers 409 with both ways
    forward; send the file again with ``on_clash`` ``add`` (under the suggested
    id and name) or ``replace`` (only over an installed theme).
    """
    _check_length(request)
    # One file and one field at most: Starlette's default would spool up to
    # 1000 file parts. Parsed here, so it is closed here.
    form = await request.form(max_files=1, max_fields=1)
    try:
        return await _install_upload(*_form_parts(form))
    finally:
        await form.close()


async def _install_upload(file: UploadFile, on_clash: str | None) -> dict[str, Any]:
    if on_clash not in (None, "", "add", "replace"):
        raise HTTPException(status_code=400, detail="on_clash must be add or replace")
    temp_dir = Path(tempfile.mkdtemp(prefix="calvin-theme-"))
    try:
        zip_path = temp_dir / "theme.zip"
        await _save_upload(file, zip_path)
        _check_archive(zip_path)
        try:
            manifest = validate_zip_structure(zip_path, "theme.json")
            if not isinstance(manifest, dict):
                raise ValueError("theme.json must be an object")
            validate_manifest_required_fields(manifest, REQUIRED_THEME_FIELDS, "theme.json")
            validate_plugin_id(manifest["id"])
        except ValueError as e:
            raise HTTPException(
                status_code=400,
                detail={"code": "theme_unreadable", "message": f"This file is not a theme: {e}"},
            )

        check = check_theme(manifest)
        log_ignored_keys(manifest, check)
        if not check.ok:
            raise _refused(
                manifest,
                check.errors,
                theme={
                    "name": manifest.get("name"),
                    "variables": manifest.get("variables"),
                    "dark_mode": manifest.get("dark_mode"),
                },
            )

        async with _write_lock:
            taken = await _taken_ids()
            replaceable = await _installed_theme_ids()
            theme_id = manifest["id"]
            overrides: dict[str, Any] | None = None
            force = False
            if theme_id in taken:
                answer = custom_themes.clash_answer(manifest, taken, replaceable)
                if on_clash == "add":
                    overrides = {"id": answer["suggested_id"], "name": answer["suggested_name"]}
                    theme_id = answer["suggested_id"]
                elif on_clash == "replace" and answer["can_replace"]:
                    force = True
                else:
                    raise HTTPException(status_code=409, detail=answer)
            try:
                installed = theme_installer.install_theme(
                    zip_path,
                    theme_id,
                    check_version=False,
                    force=force,
                    manifest_overrides=overrides,
                )
            except ValueError as e:
                raise HTTPException(
                    status_code=400,
                    detail={"code": "theme_unreadable", "message": str(e)},
                )
        await _register_theme_in_db(installed)
        logger.info(f"Theme {theme_id} added from a file")
        return {"theme": _public(installed), "warnings": check.warnings}
    finally:
        shutil.rmtree(temp_dir, ignore_errors=True)
