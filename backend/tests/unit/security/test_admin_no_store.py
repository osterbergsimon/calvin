"""Answers given with admin rights carry ``Cache-Control: no-store`` (calvin-47jr).

A stub app with the real route policy, auth router and middleware: every route
in ``ADMIN_READS`` exists as a harmless stand-in, so no test runs a real one.
"""

import re
from pathlib import Path

import pytest
from fastapi import Depends, FastAPI, Request, Response
from fastapi.responses import StreamingResponse
from fastapi.testclient import TestClient

from app.config import BACKEND_DIR, settings
from app.main import general_exception_handler
from app.security.admin_auth import get_admin_store
from app.security.api_keys import get_api_key_store
from app.security.install import install_security
from app.security.route_policy import ADMIN_READS, enforce_route_policy, is_admin

PASSWORD = "test-admin-password"


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "admin_auth_path", tmp_path / "admin-auth.json")
    get_admin_store().set_password(PASSWORD)
    from app.security.admin_auth import api_key_limiter, login_limiter

    for limiter in (login_limiter, api_key_limiter):
        limiter._failures.clear()
        limiter._lockouts.clear()

    app = FastAPI(dependencies=[Depends(enforce_route_policy)])

    async def stand_in():
        return {"ok": True}

    for path in ADMIN_READS:
        app.get(path)(stand_in)
    app.post("/api/share/links")(stand_in)
    app.post("/api/system/reboot")(stand_in)

    # The real catch-all handler, on a route that needs admin and one that does not.
    app.add_exception_handler(Exception, general_exception_handler)

    async def broken():
        raise RuntimeError("boom")

    app.get("/api/public/broken")(broken)
    app.post("/api/broken")(broken)

    @app.get("/api/public")
    async def public():
        return {"ok": True}

    @app.get("/api/public/photo")
    async def photo():
        return Response(b"x", headers={"Cache-Control": "public, max-age=3600"})

    # Public, but says more to an admin, and sets its own caching rule.
    @app.get("/api/depends")
    async def depends(request: Request):
        return Response(
            b"all" if is_admin(request) else b"some",
            headers={"Cache-Control": "private, no-cache"},
        )

    @app.get("/api/depends/stream")
    async def depends_stream(request: Request):
        is_admin(request)
        return StreamingResponse(iter([b"a", b"b"]))

    install_security(app)
    return TestClient(app)


def _sign_in(client: TestClient) -> None:
    assert client.post("/api/auth/login", json={"password": PASSWORD}).status_code == 200


def _cache_control(client: TestClient, path: str, **kwargs) -> str | None:
    response = client.get(re.sub(r"\{[^}]+\}", "x", path), **kwargs)
    assert response.status_code == 200, response.text
    return response.headers.get("cache-control")


@pytest.mark.parametrize("path", sorted(ADMIN_READS))
def test_every_admin_read_is_no_store(client, path):
    _sign_in(client)
    assert _cache_control(client, path) == "no-store"


def _bearer(scope: str) -> dict[str, str]:
    """Headers with a new key of ``scope``, from the store: the route makes no host key here."""
    _, secret = get_api_key_store().create("k", scope)
    return {"Authorization": f"Bearer {secret}"}


def test_admin_reads_with_an_api_key_are_no_store(client):
    bearer = _bearer("admin")
    assert _cache_control(client, "/api/share/links", headers=bearer) == "no-store"


@pytest.mark.parametrize(
    ("scope", "path"),
    [("admin", "/api/share/links"), ("host", "/api/share/links"), ("host", "/api/system/reboot")],
)
def test_writes_with_an_api_key_are_no_store(client, scope, path):
    response = client.post(path, headers=_bearer(scope))
    assert response.status_code == 200, response.text
    assert response.headers.get("cache-control") == "no-store"


def test_an_admin_key_still_needs_the_host_scope_for_a_host_route(client):
    response = client.post("/api/system/reboot", headers=_bearer("admin"))
    assert response.status_code == 403
    assert response.json()["detail"]["code"] == "insufficient_scope"


def test_a_500_from_an_admin_route_is_no_store(client):
    """The catch-all handler answers outside the middleware, so it sets the header itself."""
    _sign_in(client)
    quiet = TestClient(client.app, raise_server_exceptions=False, cookies=client.cookies)
    response = quiet.post("/api/broken")
    assert response.status_code == 500
    assert response.headers.get("cache-control") == "no-store"


def test_a_500_from_a_public_route_is_left_alone(client):
    _sign_in(client)
    quiet = TestClient(client.app, raise_server_exceptions=False, cookies=client.cookies)
    response = quiet.get("/api/public/broken")
    assert response.status_code == 500
    assert "cache-control" not in response.headers


def test_a_handler_that_checks_for_admin_itself_is_no_store(client):
    """``/api/auth/keys`` is in no table: its own dependency asks for the session."""
    _sign_in(client)
    assert _cache_control(client, "/api/auth/keys") == "no-store"


@pytest.mark.parametrize("path", ["/api/depends", "/api/depends/stream"])
def test_an_answer_that_depends_on_admin_is_no_store_for_the_admin(client, path):
    _sign_in(client)
    assert _cache_control(client, path) == "no-store"


def test_the_same_route_keeps_its_own_header_signed_out(client):
    assert _cache_control(client, "/api/depends") == "private, no-cache"


def test_public_answers_stay_cacheable_for_a_signed_in_browser(client):
    """A signed-in phone keeps its offline copy of the dashboard."""
    _sign_in(client)
    assert _cache_control(client, "/api/public") is None
    assert _cache_control(client, "/api/public/photo") == "public, max-age=3600"


# Where the backend reads the admin cookie or ranks an API key, by file. A route
# that decides on admin this way is not marked by the policy, so a new file (or a
# new use in a listed one, which this cannot see) needs a look: use ``is_admin``.
ADMIN_CHECK_FILES = {
    ".verify_cookie(": ["security/route_policy.py"],
    # admin_auth defines it; auth reads the kind of the caller's own session.
    ".read_session(": ["api/routes/auth.py", "security/admin_auth.py", "security/route_policy.py"],
    # The MCP tools rank the key; the gateway marks the answer first.
    "key_rank(": ["mcp_server/tools.py", "security/route_policy.py"],
    "SCOPE_RANK[": ["mcp_server/tools.py", "security/route_policy.py"],
    # The kiosk routes only ask whether, and which, key a request carries.
    "request_api_key(": [
        "api/routes/auth.py",
        "api/routes/kiosk_pairing.py",
        "api/routes/kiosks.py",
        "security/route_policy.py",
    ],
}


@pytest.mark.parametrize("check", sorted(ADMIN_CHECK_FILES))
def test_admin_rights_are_checked_only_through_the_route_policy(check):
    """No other backend file reads the admin cookie or ranks a key.

    The limit of this test: it searches the source of ``backend/app`` for these
    calls by name, one entry per file. It does not see a second use in a file
    that is already listed, a check written another way (an alias, ``getattr``,
    ``request.state.api_key``), or anything in a plugin.
    """
    callers = sorted(
        path.relative_to(Path(BACKEND_DIR) / "app").as_posix()
        for path in (Path(BACKEND_DIR) / "app").rglob("*.py")
        if check in path.read_text(encoding="utf-8")
    )
    assert callers == ADMIN_CHECK_FILES[check]
