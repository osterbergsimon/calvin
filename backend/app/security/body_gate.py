"""Body gate: settle who may write, then how much, before a route reads a body (calvin-uv48).

FastAPI reads and parses a request body before it runs dependencies. This pure
ASGI middleware runs ahead of the routes, for every unsafe method:

* the route policy (:func:`~app.security.route_policy.check_route_policy`) is
  applied first, so a request it refuses is answered without reading the body.
  The app-level dependency applies the same policy again for an app without
  this middleware;
* a declared ``Content-Length`` over the route's limit is refused (413);
* the body is counted as it streams, so one without a ``Content-Length`` stops
  at the limit (413) and one longer than its ``Content-Length`` stops there (400).

The limits come from the features they belong to (:func:`body_limits`); any
other route has :data:`JSON_LIMIT`. Share-link guests are resolved, and need a
``Content-Length``, in :mod:`app.security.guest_gate`, which runs before this.
``/api/mcp`` checks its key itself before it reads anything, so only the limit
applies to it here.
"""

from dataclasses import dataclass
from functools import lru_cache

from fastapi import HTTPException, Request
from fastapi.routing import APIRoute
from loguru import logger
from starlette.datastructures import Headers
from starlette.responses import JSONResponse
from starlette.routing import Match
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.security.guest_gate import (
    MAX_GUEST_API_REQUEST_BYTES,
    MAX_GUEST_REQUEST_BYTES,
    declared_length,
)
from app.security.route_policy import UNSAFE_METHODS, check_route_policy

_MB = 1024 * 1024
# Room for the multipart boundaries and form fields around one file.
FORM_MARGIN_BYTES = _MB


@dataclass(frozen=True)
class BodyLimit:
    """The largest body of a route class, and what a refusal says."""

    size: int
    code: str = "too_large"
    message: str = "This request is too large."


JSON_LIMIT = BodyLimit(_MB)


@lru_cache(maxsize=1)
def body_limits() -> dict[tuple[str, str], BodyLimit]:
    """The ``(method, path_format)`` pairs whose limit is not :data:`JSON_LIMIT`."""
    # Imported here: the route modules import app.security themselves.
    from app.api.routes.images import MAX_UPLOAD_BYTES
    from app.api.routes.themes import MAX_REQUEST_BYTES
    from app.services.backup.restorer import MAX_UNCOMPRESSED_BYTES

    photo = BodyLimit(
        MAX_UPLOAD_BYTES + FORM_MARGIN_BYTES,
        message=f"File too large. Maximum size is {MAX_UPLOAD_BYTES // _MB}MB",
    )
    theme = BodyLimit(MAX_REQUEST_BYTES, "theme_too_large", "This file is too big to be a theme.")
    # The unpacked limit of a backup; a zip is not larger than what it holds.
    # A backup carries plugin packages, so a plugin zip has the same limit.
    archive = BodyLimit(
        MAX_UNCOMPRESSED_BYTES + FORM_MARGIN_BYTES,
        message=f"File too large. Maximum size is {MAX_UNCOMPRESSED_BYTES // _MB}MB",
    )
    # upload_photo carries a photo as base64 inside the JSON message.
    mcp = BodyLimit(MAX_UPLOAD_BYTES * 4 // 3 + FORM_MARGIN_BYTES)
    return {
        ("POST", "/api/images/upload"): photo,
        ("POST", "/api/themes/install"): theme,
        ("POST", "/api/backup/preview"): archive,
        ("POST", "/api/backup/restore"): archive,
        ("POST", "/api/plugins/inspect"): archive,
        ("POST", "/api/plugins/install"): archive,
        ("POST", "/api/guest/{token}/uploads"): BodyLimit(MAX_GUEST_API_REQUEST_BYTES),
        ("POST", "/share/{token}/receive"): BodyLimit(MAX_GUEST_REQUEST_BYTES),
        ("POST", "/api/mcp"): mcp,
        ("POST", "/api/mcp/"): mcp,
    }


def limit_for(method: str, path: str) -> BodyLimit:
    return body_limits().get((method, path), JSON_LIMIT)


def _error(status: int, code: str, message: str) -> HTTPException:
    return HTTPException(status_code=status, detail={"code": code, "message": message})


def _too_large(limit: BodyLimit) -> HTTPException:
    return _error(413, limit.code, limit.message)


def _admit(scope: Scope) -> tuple[BodyLimit, int | None]:
    """The request's limit and declared length, or raise the refusal."""
    method = scope["method"].upper()
    path = scope["path"]
    for route in scope["app"].routes:
        match, child_scope = route.matches(scope)
        if match is not Match.FULL:
            continue
        path = str(getattr(route, "path_format", path))
        if isinstance(route, APIRoute):
            # The state dict is shared, so what the policy resolves is kept.
            scope.setdefault("state", {})
            check_route_policy(Request({**scope, **child_scope}), method, path)
        break
    limit = limit_for(method, path)
    try:
        declared = declared_length(Headers(scope=scope))
    except ValueError:
        raise _error(400, "bad_request", "Bad Content-Length") from None
    if declared is not None and declared > limit.size:
        raise _too_large(limit)
    return limit, declared


async def _refuse(refusal: HTTPException, scope: Scope, receive: Receive, send: Send) -> None:
    logger.warning(
        f"HTTP {refusal.status_code} error: {refusal.detail} | "
        f"Path: {scope['path']} | Method: {scope['method']}"
    )
    response = JSONResponse(
        {"detail": refusal.detail}, status_code=refusal.status_code, headers=refusal.headers
    )
    await response(scope, receive, send)


class BodyGateMiddleware:
    """Apply the route policy and the body limits; see the module docstring."""

    def __init__(self, app: ASGIApp):
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http" or scope["method"].upper() not in UNSAFE_METHODS:
            await self.app(scope, receive, send)
            return
        try:
            limit, declared = _admit(scope)
        except HTTPException as refusal:
            await _refuse(refusal, scope, receive, send)
            return

        counted = 0
        refused: HTTPException | None = None
        started = False

        async def counting_receive() -> Message:
            nonlocal counted, refused
            if refused is not None:
                raise refused
            message = await receive()
            if message["type"] == "http.request":
                counted += len(message.get("body", b""))
                if counted > limit.size:
                    refused = _too_large(limit)
                elif declared is not None and counted > declared:
                    refused = _error(
                        400, "length_mismatch", "The body is longer than its Content-Length."
                    )
                if refused is not None:
                    raise refused
            return message

        async def guarded_send(message: Message) -> None:
            nonlocal started
            # The gate answers for a body it stopped, whatever the app made of it.
            if refused is not None and not started:
                return
            started = True
            await send(message)

        try:
            await self.app(scope, counting_receive, guarded_send)
        except Exception:
            if refused is None or started:
                raise
        if refused is not None and not started:
            await _refuse(refused, scope, receive, send)
