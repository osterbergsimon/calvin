"""Default-deny admin policy for state-changing and secret-leaking routes (CLV-9).

Enforcement is by route template, not by handler: every unsafe method needs an
admin session unless its ``(method, path_format)`` is in :data:`PUBLIC_WRITES`,
so a newly added write route is protected without anyone remembering to.
"""

import ipaddress

from fastapi import HTTPException, Request, Response
from loguru import logger

from app.middleware.admin_no_store import ADMIN_ANSWER_STATE
from app.security.admin_auth import (
    COOKIE_NAME,
    SessionKind,
    api_key_limiter,
    cookie_max_age,
    get_admin_store,
)
from app.security.api_keys import PERMISSIONS, SCOPE_RANK, get_api_key_store, is_limited
from app.services.kiosk_pairing import SECRET_PREFIX as KIOSK_SECRET_PREFIX

UNSAFE_METHODS = frozenset({"POST", "PUT", "PATCH", "DELETE"})

# The "viewer writes" tier (design §3): dashboard interactions that must keep
# working on a touch kiosk with no setup at all.
PUBLIC_WRITES = frozenset(
    {
        ("POST", "/api/images/next"),
        ("POST", "/api/images/previous"),
        ("POST", "/api/calendar/refresh"),
        ("POST", "/api/plugins/{plugin_id}/fetch"),
        # Runs only an action the plugin declared, with params the host
        # validated; the plugin enforces its own allowlist (homey switch
        # tiles §2). Host/Origin checks still apply.
        ("POST", "/api/plugins/{plugin_id}/actions/{action}"),
        ("POST", "/api/system/display/power/on"),
        ("POST", "/api/system/display/power/off"),
        # Body keys are restricted to CONFIG_DISPLAY_KEYS in the route itself.
        ("POST", "/api/config"),
        # A screen's own layer, merged and restricted to KIOSK_SELF_WRITE_KEYS
        # in the route itself (F2, settings-scope §7 item 9). Replacing a layer
        # stays admin-only.
        ("PATCH", "/api/kiosks/{kiosk_id}/overrides"),
        # The display agent's diagnostics report; it has no credential, like its
        # config poll. Accepted only for the stored run's id (calvin-29ws).
        ("POST", "/api/kiosks/{kiosk_id}/display-check"),
        ("POST", "/api/auth/setup"),
        ("POST", "/api/auth/login"),
        ("POST", "/api/auth/logout"),
        # Keeps the caller's own session alive; answers authenticated: false otherwise.
        ("POST", "/api/auth/touch"),
        # The display agent: the screen went to sleep, so end that kiosk's sessions.
        ("POST", "/api/kiosks/{kiosk_id}/screen-sleep"),
        ("POST", "/api/screen-sleep"),
        # Pairing (calvin-0xns). Each handler does its own credential checks:
        # an agent's own secret, a browser-only body, or an admin session.
        ("POST", "/api/kiosks/{kiosk_id}/pair"),
        ("POST", "/api/kiosks/{kiosk_id}/browser-session"),
    }
)

# GETs default to public, so the secret-leaking ones are named explicitly.
ADMIN_READS = frozenset(
    {
        "/api/backup/export",
        "/api/backup/files",
        "/api/backup/files/{name}",
        "/api/backup/schedule",
        "/api/config/git/branches",
        "/api/plugins/{plugin_id}/scan",
        "/api/plugins/local/suggest",
        "/api/share/folders",
        "/api/share/links",
        "/api/system/update/stream",
    }
)

# Routes that act on the machine Calvin runs on (they also call
# ``require_host_control``). An API key needs the ``host`` scope for these; a
# test keeps this set in sync with the routes that call the guard.
HOST_ROUTES = frozenset(
    {
        ("POST", "/api/system/update"),
        ("POST", "/api/system/display/power/on"),
        ("POST", "/api/system/display/power/off"),
        ("POST", "/api/system/display/timeout/configure"),
        ("POST", "/api/system/reload-ui"),
        ("POST", "/api/system/restart-frontend"),
        ("POST", "/api/system/restart-backend"),
        ("POST", "/api/system/reboot"),
    }
)

# What each API key permission opens (calvin-2ifv). Checked for limited keys
# only, in the bearer branch, before the "needs admin" rule; a permission opens
# exactly its own (method, path) pairs and nothing else. A test pins the set and
# keeps every entry a real route, never one in PUBLIC_WRITES or HOST_ROUTES.
# The GET is public anyway; it is listed to document what the key is for.
PERMISSION_ROUTES: dict[str, frozenset[tuple[str, str]]] = {
    "screens.power": frozenset(
        {
            ("PUT", "/api/kiosks/{kiosk_id}/screen-power"),
            ("GET", "/api/kiosks/{kiosk_id}/screen-power"),
        }
    ),
}

# Unsafe routes where, on a gated screen, only the screen itself may act
# (calvin-0xns, design §3). Both stay in PUBLIC_WRITES so an ungated screen
# behaves as it does today; their handlers call ``require_screen_itself``.
# A test keeps every entry a real route and out of HOST_ROUTES/PERMISSION_ROUTES.
KIOSK_ROUTES = frozenset(
    {
        ("POST", "/api/kiosks/{kiosk_id}/screen-sleep"),
        ("POST", "/api/kiosks/{kiosk_id}/display-check"),
    }
)

# Share-link guest routes (calvin-mwqo). The ``{token}`` in the path is the
# only credential: the policy resolves it to its link before the handler runs
# and ignores any cookie or bearer key, so a token opens these routes for its
# own link and nothing else. An unknown, revoked or expired token is a 404.
GUEST_ROUTES = frozenset(
    {
        ("GET", "/api/guest/{token}"),
        ("GET", "/api/guest/{token}/manifest.webmanifest"),
        ("GET", "/api/guest/{token}/uploads"),
        ("POST", "/api/guest/{token}/claim"),
        ("POST", "/api/guest/{token}/uploads"),
        ("DELETE", "/api/guest/{token}/uploads/{image_id}"),
        ("GET", "/api/guest/{token}/uploads/{image_id}/thumbnail"),
        ("POST", "/share/{token}/receive"),
    }
)
# The Web Share Target action is a browser navigation, so a dead link sends the
# guest back to the page (which explains) instead of showing raw JSON.
SHARE_TARGET_ROUTE = ("POST", "/share/{token}/receive")

# Config keys the dashboard itself writes. A request without admin is accepted
# only when every key is in this set.
CONFIG_DISPLAY_KEYS = frozenset(
    {
        # Without admin only the active page, the active regions and the regions'
        # view settings are saved (app.services.dashboard_screens).
        "dashboardScreens",
        "dashboardScreensChange",  # the same state, only what changed
        "displaySettingsMigrated",  # one-time CLV-49 display migration flag
        "regionsLocked",
        "themeMode",
        "selectedTheme",
        "darkModeStart",
        "darkModeEnd",
        "typeTheme",
    }
)

# Override keys a screen may write into its OWN layer without an admin session
# (F2, settings-scope §7 item 9). Only purely presentational keys: a kiosk id is
# not a secret, so keep this list to what a viewer may change on any screen.
# The household ``showUI`` needs admin.
#
# NEVER add a device-physical key here (``DEVICE_PHYSICAL_KEYS`` in
# kiosk_registry: rotation, display schedule, timeout, output) or anything
# else host-acting: those act on the machine, not on the picture.
KIOSK_SELF_WRITE_KEYS = frozenset(
    {
        "showUI",  # the dashboard's ⋯ Hide controls toggle
    }
)


# A local reverse proxy makes every visitor's peer its own address. A request
# carrying any proxy header came through one (or a client tried to look like it
# did), so its peer address says nothing about the person behind it.
PROXY_HEADERS = (
    "forwarded",
    "x-forwarded-for",
    "x-forwarded-host",
    "x-forwarded-proto",
    "x-real-ip",
)


def direct_peer_ip(request: Request) -> str | None:
    """The TCP peer, or ``None`` when the request came through a proxy."""
    if any(header in request.headers for header in PROXY_HEADERS):
        return None
    return request.client.host if request.client else None


def is_loopback_peer(request: Request) -> bool:
    """True only for a direct loopback peer with no proxy header at all."""
    host = direct_peer_ip(request)
    if not host:
        return False
    try:
        return ipaddress.ip_address(host).is_loopback
    except ValueError:
        return host == "localhost"


def bearer_secret(request: Request) -> str | None:
    """The secret from ``Authorization: Bearer ...``; any other scheme is ignored."""
    scheme, _, value = request.headers.get("authorization", "").partition(" ")
    if scheme.lower() != "bearer":
        return None
    return value.strip()


def request_api_key(request: Request) -> dict | None:
    """The API key this request authenticated with (set by the route policy)."""
    return getattr(request.state, "api_key", None)


def _mark_admin(request: Request, admin: bool) -> bool:
    """Pass ``admin`` through; when true the answer is sent ``no-store`` (calvin-47jr)."""
    if admin:
        setattr(request.state, ADMIN_ANSWER_STATE, True)
    return admin


def is_admin_session(request: Request) -> bool:
    """True when the request carries a valid admin session cookie (keys never count)."""
    if request_api_key(request) is not None:
        return False
    return _mark_admin(request, get_admin_store().verify_cookie(request.cookies.get(COOKIE_NAME)))


def is_admin(request: Request) -> bool:
    """True for an admin session, or for an API key of ``admin`` scope or above."""
    key = request_api_key(request)
    if key is not None:
        return _mark_admin(request, key_rank(key) >= SCOPE_RANK["admin"])
    return is_admin_session(request)


def key_rank(key: dict) -> int:
    """A key's rank; a limited key counts as ``read`` whatever its file entry says."""
    if is_limited(key):
        return SCOPE_RANK["read"]
    return SCOPE_RANK[key["scope"]]


def permission_routes(key: dict) -> frozenset[tuple[str, str]]:
    """The (method, path) pairs a limited key's permissions open."""
    if not is_limited(key):
        return frozenset()
    opened: set[tuple[str, str]] = set()
    for name in key.get("permissions") or ():
        opened |= PERMISSION_ROUTES.get(name, frozenset())
    return frozenset(opened)


def limited_key_message(key: dict) -> str:
    labels = [PERMISSIONS[name] for name in key.get("permissions") or () if name in PERMISSIONS]
    if not labels:
        return "This API key is limited and can't do that."
    return f"This API key is limited to: {', '.join(labels)}."


def admin_error(store_configured: bool) -> HTTPException:
    """401 ``setup_required`` when unconfigured, else 401 ``admin_required``."""
    if not store_configured:
        return HTTPException(
            status_code=401,
            detail={
                "code": "setup_required",
                "message": "Choose an admin password in Settings before making changes.",
            },
        )
    return HTTPException(
        status_code=401,
        detail={"code": "admin_required", "message": "Admin login required."},
    )


def _authenticate_bearer(request: Request) -> dict | None:
    """Resolve a bearer key; a bad one is 401 (or 429), never anonymous.

    A ``clv_kiosk_`` bearer is a screen's own secret, not an API key: it is
    "no key" here, before the limiter and the store, so the policy and the MCP
    gateway treat it exactly like an absent bearer (calvin-0xns).
    """
    secret = bearer_secret(request)
    if secret is None:
        return None
    if secret.startswith(KIOSK_SECRET_PREFIX):
        return None
    ip = request.client.host if request.client else "unknown"
    wait = api_key_limiter.check(ip)
    if wait:
        raise HTTPException(
            status_code=429,
            detail={
                "code": "rate_limited",
                "message": f"Too many attempts. Try again in {wait} seconds.",
                "retry_after": wait,
            },
            headers={"Retry-After": str(wait)},
        )
    key = get_api_key_store().authenticate(secret)
    if key is None:
        api_key_limiter.record_failure(ip)
        logger.warning("Invalid or revoked API key from {}", ip)
        raise HTTPException(
            status_code=401,
            detail={"code": "invalid_api_key", "message": "Invalid or revoked API key."},
        )
    return key


def _insufficient_scope(needed: str) -> HTTPException:
    return HTTPException(
        status_code=403,
        detail={
            "code": "insufficient_scope",
            "message": f"This API key can't do that. It needs the {needed} scope.",
        },
    )


def _authenticate_guest(request: Request, route_id: tuple[str, str]) -> None:
    """Resolve the path's share token to its link, or refuse (429 / 404 / 303).

    :class:`~app.security.guest_gate.GuestGateMiddleware` normally did this
    already, before the body was read; this is the same check for an app
    without the middleware.
    """
    from app.security.guest_gate import GuestRefusal, guest_ip, resolve_guest, share_page

    if getattr(request.state, "share_link", None) is not None:
        return
    token = str(request.path_params.get("token", ""))
    ip = guest_ip(request.scope)
    try:
        request.state.share_link = resolve_guest(token, ip)
        request.state.guest_ip = ip
    except GuestRefusal as refusal:
        if route_id == SHARE_TARGET_ROUTE:
            raise HTTPException(
                status_code=303, headers={"Location": share_page(token, "error=invalid")}
            ) from None
        raise HTTPException(
            status_code=refusal.status, detail=refusal.detail, headers=refusal.headers or None
        ) from None


def set_session_cookie(response: Response, value: str, kind: SessionKind) -> None:
    response.set_cookie(
        COOKIE_NAME,
        value,
        max_age=cookie_max_age(kind),
        httponly=True,
        samesite="strict",
        path="/",
        secure=False,
    )


def renew_admin_cookie(request: Request, response: Response) -> None:
    """Re-sign the caller's session cookie when it is due (using Calvin renews it)."""
    store = get_admin_store()
    value = request.cookies.get(COOKIE_NAME)
    session = store.read_session(value)
    renewed = store.renew_cookie(value)
    if session is not None and renewed is not None:
        set_session_cookie(response, renewed, session.kind)


def check_route_policy(request: Request, method: str, path: str) -> bool:
    """Apply the three route tiers to the route ``(method, path)``, or raise.

    True when it was the admin session cookie that let the request through. A
    bearer key replaces the cookie entirely: when the header is present the
    cookie is ignored, so the weaker credential can't be topped up by the stronger.
    Guest routes take neither: only their share token counts.
    """
    if (method, path) in GUEST_ROUTES:
        _authenticate_guest(request, (method, path))
        return False
    key = _authenticate_bearer(request)
    if key is not None:
        request.state.api_key = key
        route_id = (method, path)
        if route_id in permission_routes(key):
            return False
        # A valid key never gets less than an anonymous caller: viewer writes
        # stay open to every scope (host-acting ones still hit
        # ``require_host_control`` in the handler).
        if route_id in PUBLIC_WRITES:
            pass
        elif route_id in HOST_ROUTES:
            if not is_admin(request) or key_rank(key) < SCOPE_RANK["host"]:
                raise _insufficient_scope("host")
        elif method in UNSAFE_METHODS:
            if not is_admin(request):
                raise _insufficient_scope("admin")
        elif method in ("GET", "HEAD") and path in ADMIN_READS:
            if not is_admin(request):
                raise _insufficient_scope("admin")
        return False
    if method in UNSAFE_METHODS:
        if (method, path) in PUBLIC_WRITES:
            return False
        if is_admin(request):
            return True
        raise admin_error(get_admin_store().is_configured())
    if method in ("GET", "HEAD") and path in ADMIN_READS:
        if is_admin(request):
            return True
        raise admin_error(get_admin_store().is_configured())
    return False


async def enforce_route_policy(request: Request, response: Response) -> None:
    """FastAPI app-level dependency applying :func:`check_route_policy`.

    :class:`~app.security.body_gate.BodyGateMiddleware` already did this for the
    unsafe methods, before the body was read. It is repeated here so that an app
    without the middleware is covered too, and to renew the session cookie.
    """
    route = request.scope.get("route")
    path = getattr(route, "path_format", None) or request.url.path
    if check_route_policy(request, request.method.upper(), path):
        renew_admin_cookie(request, response)
