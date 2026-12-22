"""The body gate: who may send a body is settled first, then how much (calvin-uv48)."""

import asyncio
import json

import pytest
from fastapi.routing import APIRoute
from starlette.middleware import Middleware

from app.api.routes.images import MAX_UPLOAD_BYTES
from app.api.routes.themes import MAX_REQUEST_BYTES
from app.main import app as main_app
from app.security import body_gate
from app.security.admin_auth import COOKIE_NAME, api_key_limiter
from app.security.api_keys import get_api_key_store
from app.security.body_gate import BodyGateMiddleware, body_limits, limit_for
from app.security.guest_gate import MAX_GUEST_API_REQUEST_BYTES, MAX_GUEST_REQUEST_BYTES
from app.security.route_policy import GUEST_ROUTES, PUBLIC_WRITES, UNSAFE_METHODS
from app.services.backup.restorer import MAX_UNCOMPRESSED_BYTES

MB = 1024 * 1024
MCP_INIT = {
    "jsonrpc": "2.0",
    "id": 1,
    "method": "initialize",
    "params": {
        "protocolVersion": "2025-03-26",
        "capabilities": {},
        "clientInfo": {"name": "t", "version": "0"},
    },
}


@pytest.fixture(autouse=True)
def _limiter():
    api_key_limiter._failures.clear()
    api_key_limiter._lockouts.clear()


def call(app, method, path, *, headers=None, chunks=()):
    """One raw ASGI request: ``(status, json, bytes the app took from the server)``.

    Raw, because an HTTP client keeps Content-Length and the body in step.
    """
    pending = list(chunks)
    taken = 0
    sent = []

    async def receive():
        nonlocal taken
        if not pending:
            return {"type": "http.disconnect"}
        chunk = pending.pop(0)
        taken += len(chunk)
        return {"type": "http.request", "body": chunk, "more_body": bool(pending)}

    async def send(message):
        sent.append(message)

    scope = {
        "type": "http",
        "http_version": "1.1",
        "method": method,
        "scheme": "http",
        "path": path,
        "raw_path": path.encode(),
        "root_path": "",
        "query_string": b"",
        "headers": [(k.lower().encode(), v.encode()) for k, v in (headers or {}).items()],
        "client": ("192.0.2.9", 5000),
        "server": ("testserver", 80),
    }
    asyncio.run(app(scope, receive, send))
    status = next(m["status"] for m in sent if m["type"] == "http.response.start")
    body = b"".join(m.get("body", b"") for m in sent if m["type"] == "http.response.body")
    return status, json.loads(body) if body else None, taken


def cookie(client):
    return {"cookie": f"{COOKIE_NAME}={client.cookies[COOKIE_NAME]}"}


def fill(path):
    return path.replace("{", "").replace("}", "")


def body_routes(app):
    for route in app.routes:
        if isinstance(route, APIRoute):
            for method in sorted(route.methods & UNSAFE_METHODS):
                yield method, route.path_format


# -- who ----------------------------------------------------------------------


@pytest.mark.no_admin_login
def test_no_admin_route_takes_a_byte_without_a_credential(test_client):
    wrong = []
    for method, path in body_routes(test_client.app):
        if (method, path) in PUBLIC_WRITES | GUEST_ROUTES:
            continue
        status, _, taken = call(test_client.app, method, fill(path), chunks=[b"{}"])
        if (status, taken) != (401, 0):
            wrong.append((method, path, status, taken))
    assert wrong == []


@pytest.mark.no_admin_login
@pytest.mark.parametrize(
    "headers",
    [
        {"cookie": f"{COOKIE_NAME}=forged"},
        {"authorization": "Bearer clv_" + "x" * 43},
        {"authorization": "Bearer clv_kiosk_" + "x" * 43},
    ],
    ids=["cookie", "api key", "kiosk secret"],
)
def test_a_credential_that_does_not_count_takes_no_byte(test_client, headers):
    status, _, taken = call(
        test_client.app, "POST", "/api/backup/restore", headers=headers, chunks=[b"x"]
    )
    assert (status, taken) == (401, 0)


@pytest.mark.no_admin_login
def test_a_key_without_the_scope_takes_no_byte(test_client):
    _, secret = get_api_key_store().create("reader", "read")
    status, body, taken = call(
        test_client.app,
        "POST",
        "/api/images/upload",
        headers={"authorization": f"Bearer {secret}"},
        chunks=[b"x"],
    )
    assert (status, body["detail"]["code"], taken) == (403, "insufficient_scope", 0)


def test_the_refusal_keeps_its_cors_headers(test_client):
    test_client.cookies.clear()
    response = test_client.post(
        "/api/images/upload", headers={"Origin": "http://testserver"}, content=b"x"
    )
    assert response.status_code == 401
    assert "access-control-allow-origin" in response.headers


def test_an_admin_cookie_and_an_admin_key_get_through(test_client):
    with_cookie = test_client.put("/api/kiosks/hall/overrides", json={})
    _, secret = get_api_key_store().create("owner", "admin")
    test_client.cookies.clear()
    with_key = test_client.put(
        "/api/kiosks/hall/overrides", json={}, headers={"Authorization": f"Bearer {secret}"}
    )
    assert with_cookie.status_code not in (401, 403, 413)
    assert with_key.status_code == with_cookie.status_code


# -- how much -----------------------------------------------------------------

LIMITED = [
    ("PUT", "/api/kiosks/hall/overrides", MB),
    ("POST", "/api/images/upload", MAX_UPLOAD_BYTES + MB),
    ("POST", "/api/themes/install", MAX_REQUEST_BYTES),
    ("POST", "/api/backup/preview", MAX_UNCOMPRESSED_BYTES + MB),
    ("POST", "/api/backup/restore", MAX_UNCOMPRESSED_BYTES + MB),
    ("POST", "/api/plugins/inspect", MAX_UNCOMPRESSED_BYTES + MB),
    ("POST", "/api/plugins/install", MAX_UNCOMPRESSED_BYTES + MB),
]


@pytest.mark.parametrize("method,path,cap", LIMITED)
def test_a_declared_length_over_the_cap_takes_no_byte(test_client, method, path, cap):
    headers = {**cookie(test_client), "content-length": str(cap + 1)}
    status, _, taken = call(test_client.app, method, path, headers=headers, chunks=[b"x"])
    assert (status, taken) == (413, 0)


# The theme route needs a Content-Length itself (411), so it has no such case.
@pytest.mark.parametrize("method,path,cap", [row for row in LIMITED if "themes" not in row[1]])
def test_a_body_without_a_length_is_counted(test_client, monkeypatch, method, path, cap):
    assert limit_for(method, path).size == cap
    small = {key: body_gate.BodyLimit(3000) for key in body_limits()}
    monkeypatch.setattr(body_gate, "body_limits", lambda: small)
    monkeypatch.setattr(body_gate, "JSON_LIMIT", body_gate.BodyLimit(3000))
    headers = {
        **cookie(test_client),
        "transfer-encoding": "chunked",
        "content-type": "multipart/form-data; boundary=b" if cap != MB else "application/json",
    }
    chunks = [b'--b\r\nContent-Disposition: form-data; name="file"; filename="a"\r\n\r\n']
    chunks += [b"x" * 1000] * 50
    status, body, taken = call(test_client.app, method, path, headers=headers, chunks=chunks)
    assert (status, body["detail"]["code"]) == (413, "too_large")
    assert taken <= 4000


@pytest.mark.no_admin_login
def test_a_public_write_has_the_json_cap(test_client):
    headers = {"content-type": "application/json", "transfer-encoding": "chunked"}
    chunks = [b'"'] + [b"x" * 65536] * 64
    status, _, taken = call(test_client.app, "POST", "/api/config", headers=headers, chunks=chunks)
    assert status == 413
    assert taken <= MB + 65536


@pytest.mark.no_admin_login
def test_a_body_longer_than_its_content_length_is_refused(test_client):
    headers = {"content-type": "application/json", "content-length": "10"}
    status, body, taken = call(
        test_client.app, "POST", "/api/config", headers=headers, chunks=[b'{"a":', b"1" * 20, b"}"]
    )
    assert (status, body["detail"]["code"]) == (400, "length_mismatch")
    assert taken == 25


@pytest.mark.no_admin_login
@pytest.mark.parametrize("length", ["ten", "-1", "1_0", "+5", ""])
def test_a_content_length_that_is_not_a_number_is_refused(test_client, length):
    status, _, taken = call(
        test_client.app, "POST", "/api/config", headers={"content-length": length}, chunks=[b"{}"]
    )
    assert (status, taken) == (400, 0)


def test_a_photo_of_the_largest_size_still_reaches_the_route(test_client):
    """The upload class leaves room for the form framing around the largest photo."""
    data = b"x" * MAX_UPLOAD_BYTES
    response = test_client.post("/api/images/upload", files={"file": ("a.txt", data)})
    assert response.status_code == 400
    assert "Unsupported file format" in response.json()["detail"]


def test_the_theme_refusal_keeps_its_code(test_client):
    response = test_client.post("/api/themes/install", files={"file": ("a", b"0" * 3 * MB)})
    assert (response.status_code, response.json()["detail"]["code"]) == (413, "theme_too_large")


# -- who else must keep working -----------------------------------------------


@pytest.mark.no_admin_login
def test_public_writes_without_a_body_or_a_length_still_work(test_client):
    status, _, _ = call(test_client.app, "POST", "/api/auth/logout", chunks=[b""])
    assert status == 200


@pytest.mark.no_admin_login
def test_every_public_write_is_still_let_through(test_client, monkeypatch):
    reached = []

    async def inner(scope, receive, send):
        reached.append(scope["path"])
        await send({"type": "http.response.start", "status": 204, "headers": []})
        await send({"type": "http.response.body", "body": b""})

    gate = BodyGateMiddleware(inner)

    async def with_app(scope, receive, send):
        await gate({**scope, "app": test_client.app}, receive, send)

    for method, path in sorted(PUBLIC_WRITES):
        assert call(with_app, method, fill(path), chunks=[b"{}"])[0] == 204, path
    assert len(reached) == len(PUBLIC_WRITES)


def test_guest_routes_keep_their_own_caps():
    assert limit_for("POST", "/api/guest/{token}/uploads").size == MAX_GUEST_API_REQUEST_BYTES
    assert limit_for("POST", "/share/{token}/receive").size == MAX_GUEST_REQUEST_BYTES


def test_a_guest_body_longer_than_its_content_length_is_refused(test_client):
    from app.security.share_links import get_share_link_store

    _, token = get_share_link_store().create("Grandma", "Guests")
    headers = {"content-type": "multipart/form-data; boundary=b", "content-length": "50"}
    status, body, taken = call(
        test_client.app,
        "POST",
        f"/api/guest/{token}/uploads",
        headers=headers,
        chunks=[b"--b\r\n" + b"x" * 40, b"x" * 40, b"x" * 40],
    )
    assert (status, body["detail"]["code"], taken) == (400, "length_mismatch", 85)


def test_mcp_answers_for_itself_and_has_a_cap():
    status, body, taken = call(main_app, "POST", "/api/mcp", chunks=[b"{}"])
    assert (status, body["error"]["code"], taken) == (401, "api_key_required", 0)
    # A base64 photo of the largest size fits.
    cap = limit_for("POST", "/api/mcp").size
    assert MAX_UPLOAD_BYTES * 4 // 3 < cap < MAX_UPLOAD_BYTES * 2
    status, _, taken = call(
        main_app, "POST", "/api/mcp", headers={"content-length": str(cap + 1)}, chunks=[b"{}"]
    )
    assert (status, taken) == (413, 0)


async def test_mcp_works_behind_the_gate_and_its_stream_is_counted(tmp_path, monkeypatch):
    import httpx
    from starlette.applications import Starlette
    from starlette.routing import Route

    from app.config import settings
    from app.mcp_server.gateway import McpGateway

    monkeypatch.setattr(settings, "admin_auth_path", tmp_path / "admin-auth.json")
    _, secret = get_api_key_store().create("reader", "read")
    gateway = McpGateway()
    app = Starlette(
        routes=[Route("/api/mcp", gateway, methods=["GET", "POST", "DELETE"])],
        middleware=[Middleware(BodyGateMiddleware)],
    )
    headers = {
        "Authorization": f"Bearer {secret}",
        "Accept": "application/json, text/event-stream",
        "Content-Type": "application/json",
    }

    async def stream():
        for _ in range(20):
            yield b"x" * 1000

    async with (
        gateway.lifespan(),
        httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://testserver", headers=headers
        ) as client,
    ):
        ok = await client.post("/api/mcp", json=MCP_INIT)
        limits = {("POST", "/api/mcp"): body_gate.BodyLimit(3000)}
        monkeypatch.setattr(body_gate, "body_limits", lambda: limits)
        too_large = await client.post("/api/mcp", content=stream())
    assert ok.status_code == 200
    assert too_large.status_code == 413


# -- the tables ---------------------------------------------------------------


def test_every_limit_names_a_real_route_and_every_file_upload_has_its_own():
    mcp = {("POST", "/api/mcp"), ("POST", "/api/mcp/")}
    routes = set(body_routes(main_app))
    assert set(body_limits()) - mcp <= routes
    uploads = {
        (method, route.path_format)
        for route in main_app.routes
        if isinstance(route, APIRoute)
        and route.body_field is not None
        and type(route.body_field.field_info).__name__ == "File"
        for method in route.methods
    }
    assert uploads and uploads <= set(body_limits())


def test_the_gate_is_installed_in_the_real_app():
    assert [m.cls for m in main_app.user_middleware][-1] is BodyGateMiddleware
