"""The real admin routes answer ``no-store``; public reads do not (calvin-47jr)."""

import pytest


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
