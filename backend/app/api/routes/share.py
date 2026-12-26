"""Share links: let guests add photos to one Local photos folder (calvin-mwqo).

Admin routes (``/api/share/*``) create, list, rename and revoke links; they are
ordinary admin routes under the route policy (the listing is an admin read,
since it carries each link's URL). Guest routes (``/api/guest/{token}/*`` and
the Web Share Target action ``/share/{token}/receive``) are in
:data:`~app.security.route_policy.GUEST_ROUTES`: the policy resolves the token
to ``request.state.share_link`` before a handler runs, and these handlers only
ever act on that link's own folder and uploads.

A guest's phone is told apart by the random ``calvin_guest`` cookie (only its
hash is stored). A link with "guests see all photos" on (the default) shows
every guest all of the link's photos; otherwise a guest sees and removes only
the photos sent from that phone (that browser).

The share target never sets the cookie (calvin-p954): a share that arrives
without it is recorded under a one-time claim id carried in the redirect, and
the guest page, which does send the cookie, claims those photos for its device.
"""

import asyncio
import math
import re
import secrets
import shutil
import time
from collections import deque
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

from fastapi import APIRouter, File, HTTPException, Request, Response, UploadFile
from fastapi.responses import FileResponse, JSONResponse, RedirectResponse
from loguru import logger
from pydantic import BaseModel, ConfigDict, Field, StrictBool

from app.plugins.image.local import SHARE_FOLDER_MARKER
from app.security.admin_auth import guest_token_limiter
from app.security.guest_gate import share_page
from app.security.share_links import (
    DEFAULT_MAX_BYTES,
    DEFAULT_MAX_PHOTOS,
    MAX_NAME_LEN,
    PENDING_PREFIX,
    DuplicateLinkName,
    InvalidFolder,
    get_share_link_store,
    normalize_folder,
)
from app.services.guest_image import MAX_GUEST_UPLOAD_BYTES, prepare_guest_image
from app.services.share_link_usage import (
    LinkUsageCounter,
    missing_share_part,
    upload_file_gone,
)

__all__ = ["guest_token_limiter", "guest_upload_limiter", "router", "share_target_router"]

router = APIRouter()
# Mounted without the /api prefix: the share target action must sit inside the
# guest PWA's scope (/share/{token}/).
share_target_router = APIRouter()

DEVICE_COOKIE = "calvin_guest"
DEVICE_COOKIE_MAX_AGE = 34560000  # 400 days, the browser cap
MAX_FILES_PER_REQUEST = 50
MAX_EXPIRY_DAYS = 365
MAX_LINK_PHOTOS = 100_000
MAX_LINK_MB = 1024 * 1024  # 1 TB: "no practical limit"
# Guests never take the last of the disk: Calvin, its database and the
# owner's own uploads need room too.
MIN_FREE_BYTES = 512 * 1024 * 1024
ACCEPT = ["image/*", ".jpg", ".jpeg", ".png", ".webp", ".gif"]


class UploadRateLimiter:
    """At most ``max_events`` photos per ``window`` seconds per key (link + IP)."""

    def __init__(self, max_events: int = 100, window: int = 600):
        self.max_events = max_events
        self.window = window
        self._events: dict[str, deque[float]] = {}

    def reset(self) -> None:
        self._events.clear()

    def check(self, key: str, now: float | None = None) -> int:
        """0 when allowed, else the whole seconds until the oldest event expires."""
        current = time.time() if now is None else now
        events = self._events.setdefault(key, deque())
        while events and current - events[0] >= self.window:
            events.popleft()
        if len(events) < self.max_events:
            return 0
        return max(1, math.ceil(events[0] + self.window - current))

    def record(self, key: str, now: float | None = None) -> None:
        self._events.setdefault(key, deque()).append(time.time() if now is None else now)

    def release(self, key: str) -> None:
        """Take back the latest event (its write failed)."""
        events = self._events.get(key)
        if events:
            events.pop()


guest_upload_limiter = UploadRateLimiter()

# One lock per link: the quota and limiter check, the reservation and the write
# run as one step, so parallel requests can't all pass the same check.
# This table, ``guest_upload_limiter`` and the store's lock are per process, so
# Calvin must run in ONE uvicorn worker (docker/Dockerfile): more workers, or
# ``WEB_CONCURRENCY``, would each enforce their own quota.
_link_locks: dict[str, asyncio.Lock] = {}


def _link_lock(link_id: str) -> asyncio.Lock:
    return _link_locks.setdefault(link_id, asyncio.Lock())


# -- helpers -----------------------------------------------------------------


def _local_photos():
    """The Local photos plugin when it is installed and on, else ``None``."""
    from app.plugins.image.local import LocalImagePlugin
    from app.plugins.manager import plugin_manager
    from app.services.plugin_image_service import LOCAL_PHOTOS_ID

    plugin = plugin_manager.get_plugin(LOCAL_PHOTOS_ID)
    if isinstance(plugin, LocalImagePlugin) and plugin.enabled:
        return plugin
    return None


def _local_photos_off() -> HTTPException:
    return HTTPException(
        status_code=503,
        detail={
            "code": "local_photos_off",
            "message": "Calvin can't take photos right now. Ask the owner to turn on Local photos.",
        },
    )


_usage_counter = LinkUsageCounter()
# Seconds the photo count may take; after that the recorded counts are used.
COUNT_TIMEOUT = 3.0
# Looks at the photo drive run here, so a drive that hangs can only hold these
# threads and not the ones the rest of Calvin uses.
_drive_threads = ThreadPoolExecutor(max_workers=8, thread_name_prefix="share-drive")


def _folder_problem_text(missing: str, folder: str) -> str:
    """What the owner reads on the link's row; a refused new link says it too."""
    if missing == "marker":
        return (
            f"The folder {folder} is in Local photos, but its hidden {SHARE_FOLDER_MARKER} file "
            "is missing, so its links take no photos. Connect its drive if it isn't connected. "
            f"If the photos are in the folder, add an empty file named {SHARE_FOLDER_MARKER} to "
            f"it. Or revoke every link to {folder}, then create a new one."
        )
    return (
        f"Calvin can't find the folder {folder} in Local photos, so its links take no photos. "
        "Connect its drive or put the folder back. "
        f"If it is gone for good, revoke every link to {folder}, then create a new one."
    )


async def _links_with_usage(link_id: str | None = None) -> list[dict[str, Any]]:
    """Every link (or just ``link_id``), counting only photos that still exist.

    The one source of ``uploadCount`` and ``uploadBytes`` for the admin answers
    and both limit checks. Reads the files, so it runs in a worker thread, for
    at most ``COUNT_TIMEOUT``: then every recorded photo counts, which is never
    fewer. ``folderProblem`` says why a link's folder takes no photos, or is ``None``.
    ``folderChecked`` is ``False`` when nobody looked (timed out, or Local photos is
    off), so a ``None`` problem then means nothing.
    """
    store = get_share_link_store()
    plugin = _local_photos()
    image_dir = plugin.image_dir if plugin is not None else None

    problems: dict[str, str] = {}

    def count() -> list[dict[str, Any]]:
        everything = store.with_uploads()
        if image_dir is not None:
            for folder in {link["folder"] for link in everything if link["uploads"]}:
                if missing := missing_share_part(image_dir, folder):
                    problems[folder] = _folder_problem_text(missing, folder)
        links = [link for link in everything if link_id in (None, link["id"])]
        for link in links:
            link["uploadCount"], link["uploadBytes"] = _usage_counter.count(
                image_dir, link["folder"], link["uploads"]
            )
        return links

    counting = asyncio.get_running_loop().run_in_executor(_drive_threads, count)
    checked = image_dir is not None
    try:
        links = await asyncio.wait_for(counting, COUNT_TIMEOUT)
    except TimeoutError:
        checked = False
        logger.warning("Counting share link photos in {} took too long", image_dir)
        links = store.with_uploads(link_id)
    for link in links:
        del link["uploads"]
        link["folderProblem"] = problems.get(link["folder"]) if checked else None
        link["folderChecked"] = checked
    return links


async def _with_usage(link: dict[str, Any]) -> dict[str, Any]:
    """``link`` as the list shows it (unchanged if it was revoked just now)."""
    return next(iter(await _links_with_usage(link["id"])), link)


async def _missing_photo_folder(plugin: Any, folder: str) -> str | None:
    """``"folder"`` or ``"marker"`` when a folder with recorded photos lacks it now.

    Most likely its drive is not mounted. Creating the folder again would hide
    new photos under the drive and make the earlier ones look deleted.
    """
    store = get_share_link_store()

    def missing() -> str | None:
        if any(link["folder"] == folder and link["uploads"] for link in store.with_uploads()):
            return missing_share_part(plugin.image_dir, folder)
        return None

    return await asyncio.get_running_loop().run_in_executor(_drive_threads, missing)


def _folder_missing() -> HTTPException:
    return HTTPException(
        status_code=503,
        detail={
            "code": "photo_folder_missing",
            "message": "Calvin can't find its photo folder right now. "
            "Tell the person who sent you the link, then try again later.",
        },
    )


def _with_path(link: dict[str, Any]) -> dict[str, Any]:
    token = get_share_link_store().token_for(link["id"])
    return {**link, "path": f"/share/{token}/" if token else None}


def _link_not_found() -> HTTPException:
    return HTTPException(
        status_code=404, detail={"code": "share_link_not_found", "message": "No such link."}
    )


def _valid_id(value: str) -> bool:
    return 16 <= len(value) <= 64 and value.replace("-", "").replace("_", "").isalnum()


def _device(request: Request) -> tuple[str, bool]:
    """This phone's device id, and whether it is new (and must be set as a cookie)."""
    value = request.cookies.get(DEVICE_COOKIE, "")
    if _valid_id(value):
        return value, False
    return secrets.token_urlsafe(24), True


def _disk_full() -> HTTPException:
    return HTTPException(
        status_code=507,
        detail={"code": "disk_full", "message": "Calvin is out of space for photos."},
    )


def _free_bytes(directory: Path) -> int:
    try:
        return shutil.disk_usage(directory).free
    except OSError:
        return 0


def _set_device(response: Response, device: str) -> None:
    response.set_cookie(
        DEVICE_COOKIE,
        device,
        max_age=DEVICE_COOKIE_MAX_AGE,
        httponly=True,
        samesite="lax",
        path="/",
    )


def _guest_link(request: Request) -> dict[str, Any]:
    # Set by the route policy for every GUEST_ROUTES request.
    link: dict[str, Any] = request.state.share_link
    return link


def _file_mtime_ns(path: Path) -> int:
    """The file's mtime stamp, the other half of its upload record."""
    return path.stat().st_mtime_ns


def _is_upload_file(plugin: Any, upload: dict[str, Any]) -> bool:
    """Whether the file at the upload's path is still the one the upload wrote."""
    try:
        stat = (plugin.image_dir / upload["path"]).stat()
    except (OSError, ValueError):
        return False
    return bool(stat.st_size == upload["size"] and stat.st_mtime_ns == upload["mtimeNs"])


async def _delete_upload_file(plugin: Any, upload: dict[str, Any]) -> bool:
    """Delete the file at the upload's recorded path. False when it may still be there."""
    from app.services import plugin_image_service

    image_id = plugin.image_id_for(plugin.image_dir / upload["path"])
    if await plugin_image_service.delete_image(image_id):
        return True
    return upload_file_gone(plugin.image_dir, upload)


def _upload_view(token: str, upload: dict[str, Any]) -> dict[str, Any]:
    return {
        "imageId": upload["imageId"],
        "uploadedAt": upload["uploadedAt"],
        "thumbnail": f"/api/guest/{token}/uploads/{upload['imageId']}/thumbnail",
    }


async def _save_files(
    request: Request, link: dict[str, Any], device: str, files: list[UploadFile]
) -> tuple[list[dict[str, Any]], list[dict[str, str]]]:
    """Store each photo in the link's folder. Returns ``(uploaded, failed)``."""
    plugin = _local_photos()
    if plugin is None:
        raise _local_photos_off()
    # The trusted client IP the guest gate resolved (forwarded, behind a proxy).
    ip = getattr(request.state, "guest_ip", None) or (
        request.client.host if request.client else "unknown"
    )
    limit_key = f"{link['id']}:{ip}"
    wait = guest_upload_limiter.check(limit_key)
    if wait:
        raise HTTPException(
            status_code=429,
            detail={
                "code": "rate_limited",
                "message": f"Too many photos at once. Try again in {wait} seconds.",
                "retry_after": wait,
            },
            headers={"Retry-After": str(wait)},
        )
    if len(files) > MAX_FILES_PER_REQUEST:
        raise HTTPException(
            status_code=400,
            detail={
                "code": "too_many_files",
                "message": f"Send at most {MAX_FILES_PER_REQUEST} photos at a time.",
            },
        )
    if missing := await _missing_photo_folder(plugin, link["folder"]):
        lost = f"has no {SHARE_FOLDER_MARKER} file in" if missing == "marker" else "is missing from"
        logger.warning(
            "Share link {} ({}): photo refused, folder {} {} {}. Is its drive mounted?",
            link["id"],
            link["name"],
            link["folder"],
            lost,
            plugin.image_dir,
        )
        raise _folder_missing()
    plugin.image_dir.mkdir(parents=True, exist_ok=True)
    if _free_bytes(plugin.image_dir) < MIN_FREE_BYTES:
        raise _disk_full()

    store = get_share_link_store()
    token = str(request.path_params["token"])
    uploaded: list[dict[str, Any]] = []
    failed: list[dict[str, str]] = []
    for file in files:
        filename = file.filename or "photo"
        current = await _with_usage(link)
        if current["uploadCount"] >= current["maxPhotos"]:
            # Already full: skip decoding. The authoritative check is under the lock.
            failed.append(
                {
                    "filename": filename,
                    "message": f"This link has reached its limit of {current['maxPhotos']} photos.",
                }
            )
            continue
        data = await file.read(MAX_GUEST_UPLOAD_BYTES + 1)
        try:
            prepared, name = prepare_guest_image(data, filename)
        except HTTPException as exc:
            failed.append({"filename": filename, "message": str(exc.detail)})
            continue
        async with _link_lock(link["id"]):
            outcome = await _save_one(store, plugin, link, device, limit_key, prepared, name)
        if isinstance(outcome, str):
            failed.append({"filename": filename, "message": outcome})
            continue
        uploaded.append(_upload_view(token, outcome))
    if uploaded:
        logger.info(
            "Share link {} ({}): {} photo(s) added", link["id"], link["name"], len(uploaded)
        )
    return uploaded, failed


async def _save_one(
    store: Any,
    plugin: Any,
    link: dict[str, Any],
    device: str,
    limit_key: str,
    prepared: bytes,
    name: str,
) -> dict[str, Any] | str:
    """Check, reserve and write one photo; the caller holds the link's lock.

    The usage is counted again here (not the snapshot the gate took). Only an
    upload through this link adds to it, and those wait for the lock, so it
    can't grow before this photo is recorded. The limiter event is recorded before the
    write and taken back if the write fails. Returns the upload, or the message for a refused photo.
    """
    from app.services import plugin_image_service

    usage = await _with_usage(link)
    if await _missing_photo_folder(plugin, link["folder"]):
        return (
            "Calvin can't find its photo folder right now. "
            "Tell the person who sent you the link, then try again later."
        )
    # Read last, with no await before the write: a revoke or a new limit applies.
    current = store.get(link["id"])
    if current is None:
        return "This link doesn't work any more."
    max_photos = int(current["maxPhotos"])
    if int(usage["uploadCount"]) >= max_photos:
        return f"This link has reached its limit of {max_photos} photos."
    if int(usage["uploadBytes"]) + len(prepared) > int(current["maxBytes"]):
        return "This link has run out of space."
    if _free_bytes(plugin.image_dir) - len(prepared) < MIN_FREE_BYTES:
        return "Calvin is out of space for photos."
    if guest_upload_limiter.check(limit_key):
        return "Too many photos. Try again later."
    guest_upload_limiter.record(limit_key)
    image = await plugin_image_service.upload_to_local_folder(prepared, name, link["folder"])
    if not image:
        guest_upload_limiter.release(limit_key)
        return "Couldn't save this photo."
    path = Path(image["path"])
    try:
        mtime_ns = _file_mtime_ns(path)
    except OSError:
        # The file is on disk but its stamp is unknown, so no record could
        # match it later (and the quota slot would be held for nothing).
        # Fail the upload: delete the file and take the limiter event back.
        await plugin_image_service.delete_image(image["id"])
        guest_upload_limiter.release(limit_key)
        return "Couldn't save this photo."
    relative = path.relative_to(plugin.image_dir).as_posix()
    store.record_upload(
        link["id"], relative, image["id"], device, size=len(prepared), mtime_ns=mtime_ns
    )
    return {"imageId": image["id"], "uploadedAt": datetime.now(UTC).isoformat()}


_TOKEN_CHARS = re.compile(r"^[A-Za-z0-9._-]{1,128}$")


def share_page_html(index_html: str, token: str) -> str:
    """The SPA's ``index.html`` for a guest page: its own manifest and home-screen name."""
    if not _TOKEN_CHARS.match(token):
        return index_html
    manifest = f"/api/guest/{token}/manifest.webmanifest"
    html = index_html.replace('href="/site.webmanifest"', f'href="{manifest}"')
    extra = (
        '<meta name="apple-mobile-web-app-capable" content="yes">'
        '<meta name="mobile-web-app-capable" content="yes">'
        '<meta name="apple-mobile-web-app-title" content="Calvin photos">'
    )
    html = html.replace("</head>", f"{extra}</head>", 1)
    return re.sub(r"<title>[^<]*</title>", "<title>Add photos</title>", html, count=1)


# -- admin -------------------------------------------------------------------


class CreateLinkBody(BaseModel):
    name: str = Field(min_length=1, max_length=MAX_NAME_LEN)
    folder: str = Field(min_length=1)
    expires_in_days: int | None = Field(default=None, ge=1, le=MAX_EXPIRY_DAYS)
    max_photos: int = Field(default=DEFAULT_MAX_PHOTOS, ge=1, le=MAX_LINK_PHOTOS)
    max_mb: int = Field(default=DEFAULT_MAX_BYTES // 2**20, ge=1, le=MAX_LINK_MB)

    guests_see_all: bool = True


class UpdateLinkBody(BaseModel):
    # A bad PATCH must fail loudly: a string "true" is not a boolean, and an
    # unknown key is refused rather than silently ignored.
    model_config = ConfigDict(extra="forbid")

    name: str | None = Field(default=None, min_length=1, max_length=MAX_NAME_LEN)
    guests_see_all: StrictBool | None = None


def _clean_name(raw: str) -> str:
    name = raw.strip()
    if not name:
        raise HTTPException(
            status_code=422, detail={"code": "name_required", "message": "Give the link a name."}
        )
    return name


def _invalid_folder() -> HTTPException:
    return HTTPException(
        status_code=422,
        detail={
            "code": "invalid_folder",
            "message": "Use letters, numbers, spaces, - or _ for the folder name.",
        },
    )


def _duplicate(name: str) -> HTTPException:
    return HTTPException(
        status_code=409,
        detail={"code": "duplicate_name", "message": f"You already have a link called {name}."},
    )


@router.get("/share/links")
async def list_share_links():
    """Every link, newest first, with its guest URL path (admin read)."""
    return {"links": [_with_path(link) for link in await _links_with_usage()]}


@router.get("/share/folders")
async def list_share_folders():
    """Existing Local photos subfolders, to pick a link's folder from."""
    plugin = _local_photos()
    return {"folders": plugin.list_folders() if plugin else []}


@router.post("/share/links", status_code=201)
async def create_share_link(body: CreateLinkBody):
    name = _clean_name(body.name)
    expires_at = None
    if body.expires_in_days is not None:
        expires_at = (datetime.now(UTC) + timedelta(days=body.expires_in_days)).timestamp()
    try:
        folder = normalize_folder(body.folder)
    except InvalidFolder:
        raise _invalid_folder() from None
    plugin = _local_photos()
    if plugin is not None and (missing := await _missing_photo_folder(plugin, folder)):
        raise HTTPException(
            status_code=409,
            detail={
                "code": "photo_folder_missing",
                "message": f"{_folder_problem_text(missing, folder)} Or choose another folder.",
            },
        )
    try:
        link, _token = get_share_link_store().create(
            name,
            folder,
            expires_at=expires_at,
            max_photos=body.max_photos,
            max_bytes=body.max_mb * 2**20,
            guests_see_all=body.guests_see_all,
        )
    except DuplicateLinkName:
        raise _duplicate(name) from None
    if plugin is not None:
        # Make the folder part of the library now; the first upload would too.
        plugin.mark_share_folder(link["folder"])
    logger.info("Share link created: {} ({}) -> {}", link["id"], link["name"], link["folder"])
    return {"link": _with_path(await _with_usage(link))}


@router.patch("/share/links/{link_id}")
async def update_share_link(link_id: str, body: UpdateLinkBody):
    """Rename a link and/or change whether guests see all of its photos."""
    if body.name is None and body.guests_see_all is None:
        raise HTTPException(
            status_code=422,
            detail={"code": "nothing_to_change", "message": "Nothing to change."},
        )
    name = _clean_name(body.name) if body.name is not None else None
    try:
        link = get_share_link_store().update(link_id, name=name, guests_see_all=body.guests_see_all)
    except DuplicateLinkName:
        raise _duplicate(str(name)) from None
    if link is None:
        raise _link_not_found()
    return {"link": _with_path(await _with_usage(link))}


@router.delete("/share/links/{link_id}", status_code=204)
async def revoke_share_link(link_id: str, remove_photos: bool = False):
    """Revoke at once; optionally delete the photos guests sent through it."""
    revoked = get_share_link_store().revoke(link_id)
    if revoked is None:
        raise _link_not_found()
    # The link is gone, so its lock is dead weight: don't leak one per revoke.
    _link_locks.pop(link_id, None)
    removed = kept = 0
    plugin = _local_photos()
    if remove_photos and plugin is not None:
        for upload in revoked["uploads"]:
            # Only the file this upload wrote: not a later file at the same path.
            if not _is_upload_file(plugin, upload):
                continue
            if await _delete_upload_file(plugin, upload):
                removed += 1
            else:
                kept += 1
    if kept:
        logger.warning("Share link {}: {} photo(s) could not be removed", link_id, kept)
    logger.info(
        "Share link revoked: {} ({}), {} photo(s) removed", link_id, revoked["name"], removed
    )
    return Response(status_code=204)


# -- guest -------------------------------------------------------------------


@router.get("/guest/{token}")
async def guest_info(token: str, request: Request, response: Response):
    """What the guest page shows: the link's name and the upload limits."""
    link = _guest_link(request)
    device, new = _device(request)
    if new:
        _set_device(response, device)
    get_share_link_store().touch(link["id"])
    return {
        "name": link["name"],
        "expiresAt": link["expiresAt"],
        "maxBytes": MAX_GUEST_UPLOAD_BYTES,
        "maxFiles": MAX_FILES_PER_REQUEST,
        "available": _local_photos() is not None,
        "seeAll": link["guestsSeeAll"],
    }


@router.get("/guest/{token}/manifest.webmanifest")
async def guest_manifest(token: str, request: Request):
    """Per-link PWA manifest: installable, and an Android share target."""
    base = f"/share/{token}/"
    manifest = {
        "id": base,
        "name": "Add photos to Calvin",
        "short_name": "Calvin photos",
        "description": f"Send photos to {_guest_link(request)['name']} on Calvin.",
        "start_url": base,
        "scope": base,
        "display": "standalone",
        "background_color": "#0e1316",
        "theme_color": "#0e1316",
        "icons": [
            {"src": "/icon-192.png", "type": "image/png", "sizes": "192x192"},
            {"src": "/icon-512.png", "type": "image/png", "sizes": "512x512"},
            {
                "src": "/icon-512.png",
                "type": "image/png",
                "sizes": "512x512",
                "purpose": "maskable",
            },
        ],
        "share_target": {
            "action": f"{base}receive",
            "method": "POST",
            "enctype": "multipart/form-data",
            "params": {"files": [{"name": "photos", "accept": ACCEPT}]},
        },
    }
    return JSONResponse(
        manifest,
        media_type="application/manifest+json",
        headers={"Cache-Control": "no-store"},
    )


@router.get("/guest/{token}/uploads")
async def guest_uploads(token: str, request: Request):
    """The photos this guest may see through this link, newest first."""
    link = _guest_link(request)
    plugin = _local_photos()
    uploads = get_share_link_store().uploads_for(link["id"], _scope_device(request, link))
    if plugin is not None:
        uploads = [u for u in uploads if _is_upload_file(plugin, u)]
    return {"uploads": [_upload_view(token, upload) for upload in uploads]}


@router.post("/guest/{token}/uploads")
async def guest_upload(
    token: str,
    request: Request,
    response: Response,
    photos: list[UploadFile] = File(...),
):
    link = _guest_link(request)
    device, new = _device(request)
    uploaded, failed = await _save_files(request, link, device, photos)
    if not uploaded:
        message = failed[0]["message"] if failed else "No photos received."
        raise HTTPException(
            status_code=400,
            detail={"code": "upload_failed", "message": message, "failed": failed},
        )
    if new:
        _set_device(response, device)
    return {"uploaded": uploaded, "failed": failed}


def _scope_device(request: Request, link: dict[str, Any]) -> str | None:
    """The device a guest's view is limited to; ``None`` (the whole link) with see-all on."""
    if link["guestsSeeAll"]:
        return None
    return _device(request)[0]


class ClaimBody(BaseModel):
    claim: str


@router.post("/guest/{token}/claim")
async def guest_claim(token: str, body: ClaimBody, request: Request, response: Response):
    """Take the photos a share sent without this phone's cookie (one time)."""
    if not _valid_id(body.claim):
        raise HTTPException(
            status_code=422, detail={"code": "invalid_claim", "message": "Invalid claim."}
        )
    link = _guest_link(request)
    device, new = _device(request)
    claimed = get_share_link_store().claim_uploads(link["id"], body.claim, device)
    if new:
        _set_device(response, device)
    return {"claimed": claimed}


def _own_upload(request: Request, image_id: str) -> dict[str, Any]:
    link = _guest_link(request)
    plugin = _local_photos()
    for upload in get_share_link_store().uploads_for(link["id"], _scope_device(request, link)):
        if upload["imageId"] == image_id and plugin is not None and _is_upload_file(plugin, upload):
            return upload
    raise HTTPException(
        status_code=404,
        detail={"code": "upload_not_found", "message": "That photo isn't one of yours."},
    )


@router.delete("/guest/{token}/uploads/{image_id}", status_code=204)
async def guest_remove_upload(token: str, image_id: str, request: Request):
    """Remove one upload this guest may see (file and record)."""
    link = _guest_link(request)
    # One step under the link's lock, like an upload: file and record go together.
    async with _link_lock(link["id"]):
        upload = _own_upload(request, image_id)
        plugin = _local_photos()
        if plugin is None or not await _delete_upload_file(plugin, upload):
            raise HTTPException(
                status_code=503,
                detail={
                    "code": "remove_failed",
                    "message": "Calvin can't change its photo folder right now. "
                    "Ask the owner to check it.",
                },
            )
        get_share_link_store().remove_upload(link["id"], image_id, _scope_device(request, link))
    return Response(status_code=204)


@router.get("/guest/{token}/uploads/{image_id}/thumbnail")
async def guest_thumbnail(token: str, image_id: str, request: Request):
    _own_upload(request, image_id)
    plugin = _local_photos()
    path = plugin.get_thumbnail_path(image_id) if plugin else None
    if path is None:
        raise HTTPException(status_code=404, detail="Thumbnail not found")
    return FileResponse(path, media_type="image/jpeg", headers={"Cache-Control": "private"})


@share_target_router.post("/share/{token}/receive", include_in_schema=False)
async def share_target(
    token: str,
    request: Request,
    photos: list[UploadFile] = File(default=[]),
):
    """Web Share Target action: Android's Share → Calvin lands here.

    It never sets the device cookie: a share that arrives without the cookie
    must not replace the phone's id, which would hide its earlier photos. Its
    photos wait under a one-time claim id that the guest page claims.
    """
    link = _guest_link(request)
    device, new = _device(request)
    claim = secrets.token_urlsafe(24) if new else None
    owner = PENDING_PREFIX + claim if claim else device
    try:
        uploaded, failed = await _save_files(request, link, owner, photos)
        query = f"added={len(uploaded)}&failed={len(failed)}"
        if claim and uploaded:
            query += f"&claim={claim}"
    except HTTPException as exc:
        code = exc.detail.get("code") if isinstance(exc.detail, dict) else "upload_failed"
        query = f"error={code}"
    return RedirectResponse(share_page(token, query), status_code=303)
