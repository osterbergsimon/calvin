"""The real admin routes answer ``no-store``; public reads do not (calvin-47jr)."""

import pytest

from app.security.body_gate import JSON_LIMIT


@pytest.mark.parametrize(
    "path", ["/api/share/links", "/api/backup/files", "/api/auth/keys", "/api/kiosks"]
)
def test_signed_in_answers_are_no_store(test_client, path):
    response = test_client.get(path)
    assert response.status_code == 200, response.text
    assert response.headers["cache-control"] == "no-store"


@pytest.mark.parametrize("path", ["/api/config", "/api/plugins", "/api/calendar/sources"])
def test_public_reads_stay_cacheable_signed_in(test_client, path):
    response = test_client.get(path)
    assert response.status_code == 200, response.text
    assert "no-store" not in response.headers.get("cache-control", "")


def _over_the_body_cap(client, **headers):
    return client.post("/api/share/links", content=b"x" * (JSON_LIMIT.size + 1), headers=headers)


def test_a_body_gate_refusal_of_an_admin_request_is_no_store(test_client):
    response = _over_the_body_cap(test_client)
    assert response.status_code == 413, response.text
    assert response.headers["cache-control"] == "no-store"


@pytest.mark.no_admin_login
def test_a_body_gate_401_signed_out_keeps_its_headers(test_client):
    response = _over_the_body_cap(test_client, Origin="http://testserver")
    assert response.status_code == 401, response.text
    assert "cache-control" not in response.headers
    assert "access-control-allow-origin" in response.headers
