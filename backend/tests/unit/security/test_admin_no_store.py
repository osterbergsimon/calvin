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
from app.security.admin_auth import get_admin_store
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


def test_admin_reads_with_an_api_key_are_no_store(client):
    _sign_in(client)
    secret = client.post("/api/auth/keys", json={"name": "k", "scope": "admin"}).json()["secret"]
    client.cookies.clear()
    bearer = {"Authorization": f"Bearer {secret}"}
    assert _cache_control(client, "/api/share/links", headers=bearer) == "no-store"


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


def test_admin_rights_are_checked_only_through_the_route_policy():
    """The rule hangs on ``is_admin``/``is_admin_session``; no route may check the cookie itself."""
    callers = sorted(
        path.relative_to(Path(BACKEND_DIR) / "app").as_posix()
        for path in (Path(BACKEND_DIR) / "app").rglob("*.py")
        if ".verify_cookie(" in path.read_text(encoding="utf-8")
    )
    assert callers == ["security/route_policy.py"]
