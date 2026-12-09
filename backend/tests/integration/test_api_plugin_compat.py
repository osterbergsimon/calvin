"""The required Calvin version over the plugin routes (calvin-nzhd.1)."""

import io
import json
import zipfile
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from app.plugins import compat
from app.plugins.definitions import CURRENT_PLUGIN_API_VERSION
from app.plugins.loader import plugin_loader
from app.services.plugin_installer import plugin_installer

PLUGIN_ID = "compat_demo"

GOOD_CODE = """
from app.plugins.definitions import PluginMetadata
from app.plugins.protocols import ServicePlugin


class CompatDemo(ServicePlugin):
    metadata = PluginMetadata(type_id="compat_demo", name="Compat demo")

    async def fetch(self, start_date=None, end_date=None):
        return {}
"""


@pytest.fixture
def release_build(monkeypatch):
    monkeypatch.delenv("CALVIN_CHANNEL", raising=False)
    monkeypatch.setenv("CALVIN_VERSION", "0.1.0-rc.3")
    compat.is_release_build.cache_clear()
    yield
    compat.is_release_build.cache_clear()


@pytest.fixture
def plugins_dir(tmp_path, monkeypatch):
    directory = (tmp_path / "installed").resolve()
    directory.mkdir()
    monkeypatch.setattr(plugin_installer, "plugins_dir", directory)
    yield directory
    plugin_loader.unload_installed_plugin(PLUGIN_ID)


def make_zip(version="1.0.0", calvin=None, code=GOOD_CODE, root=""):
    manifest = {
        "id": PLUGIN_ID,
        "name": "Compat demo",
        "version": version,
        "type": "service",
        "api_version": CURRENT_PLUGIN_API_VERSION,
    }
    if calvin:
        manifest["requirements"] = {"calvin": calvin}
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        archive.writestr(f"{root}plugin.json", json.dumps(manifest))
        archive.writestr(f"{root}plugin.py", code)
    return buffer.getvalue()


def upload(client, payload):
    return client.post(
        "/api/plugins/install", files={"file": ("demo.zip", payload, "application/zip")}
    )


def github_reinstall(client, payload):
    response = MagicMock(status_code=200, content=payload)
    http = AsyncMock()
    http.__aenter__.return_value = http
    http.get.return_value = response
    with patch("httpx.AsyncClient", return_value=http):
        return client.post(
            "/api/plugins/github/install",
            json={
                "repo_url": "https://github.com/user/repo",
                "plugin_path": "demo",
                "force": True,
            },
        )


def installed_entry(client):
    plugins = client.get("/api/plugins/installed").json()["plugins"]
    return next(p for p in plugins if p["id"] == PLUGIN_ID)


@pytest.mark.integration
def test_upload_is_refused_with_409_and_nothing_on_disk(test_client, release_build, plugins_dir):
    response = upload(test_client, make_zip(calvin=">=0.1.0-rc.4"))

    assert response.status_code == 409
    detail = response.json()["detail"]
    assert detail["code"] == "plugin_needs_newer_calvin"
    assert detail["requires"] == ">=0.1.0-rc.4"
    assert detail["running"] == "0.1.0-rc.3"
    assert detail["message"] == "Needs Calvin 0.1.0-rc.4 or later."
    assert list(plugins_dir.iterdir()) == []


@pytest.mark.integration
def test_refused_reinstall_is_409_and_keeps_the_old_copy(test_client, release_build, plugins_dir):
    assert upload(test_client, make_zip()).status_code == 200

    response = github_reinstall(
        test_client, make_zip("2.0.0", calvin=">=0.1.0-rc.4", root="repo-main/demo/")
    )

    assert response.status_code == 409
    assert installed_entry(test_client)["version"] == "1.0.0"


@pytest.mark.integration
def test_reinstall_that_fails_its_check_keeps_the_old_copy(test_client, plugins_dir):
    assert upload(test_client, make_zip()).status_code == 200

    response = github_reinstall(
        test_client, make_zip("2.0.0", code="raise RuntimeError('broken')", root="repo-main/demo/")
    )

    assert response.status_code == 400
    assert installed_entry(test_client)["version"] == "1.0.0"
    assert [p.name for p in plugins_dir.iterdir()] == [PLUGIN_ID]


@pytest.mark.integration
def test_successful_reinstall_replaces_and_leaves_nothing_aside(test_client, plugins_dir):
    assert upload(test_client, make_zip()).status_code == 200

    response = github_reinstall(test_client, make_zip("2.0.0", root="repo-main/demo/"))

    assert response.status_code == 200, response.text
    assert installed_entry(test_client)["version"] == "2.0.0"
    assert [p.name for p in plugins_dir.iterdir()] == [PLUGIN_ID]


@pytest.mark.integration
def test_installed_list_says_why_a_plugin_is_off(test_client, release_build, plugins_dir):
    target = plugins_dir / PLUGIN_ID
    target.mkdir()
    with zipfile.ZipFile(io.BytesIO(make_zip(calvin=">=0.1.0-rc.4"))) as archive:
        archive.extractall(target)
    plugin_loader.load_installed_plugins()

    entry = installed_entry(test_client)

    assert entry["needs_calvin"] == {"requires": ">=0.1.0-rc.4", "update_helps": True}
    assert entry["load_error"] == "needs_calvin: >=0.1.0-rc.4"


@pytest.mark.integration
def test_installed_list_carries_other_load_errors(test_client, plugins_dir):
    target = plugins_dir / PLUGIN_ID
    target.mkdir()
    with zipfile.ZipFile(io.BytesIO(make_zip(code="raise RuntimeError('broken')"))) as archive:
        archive.extractall(target)
    plugin_loader.load_installed_plugins()

    entry = installed_entry(test_client)

    assert entry["needs_calvin"] is None
    assert entry["load_error"] == "RuntimeError: broken"


@pytest.mark.integration
def test_config_says_which_channel_this_is(test_client, release_build):
    assert test_client.get("/api/config").json()["channel"] == "release"


@pytest.mark.integration
def test_compatibility_fields_are_in_the_api_schema():
    from app.main import app

    schema = app.openapi()
    components = schema["components"]["schemas"]

    def entry_fields(path, method):
        response = schema["paths"][path][method]["responses"]["200"]
        name = response["content"]["application/json"]["schema"]["$ref"].split("/")[-1]
        items = components[name]["properties"]["plugins"]["items"]
        return set(components[items["$ref"].split("/")[-1]]["properties"])

    assert {"needs_calvin", "load_error"} <= entry_fields("/api/plugins/installed", "get")
    for source in ("github", "local"):
        assert {"requires_calvin", "compatible", "calvin_update_helps"} <= entry_fields(
            f"/api/plugins/{source}/enumerate", "post"
        )
