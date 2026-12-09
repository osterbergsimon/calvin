"""Where an installed plugin came from, and the catalog check time (calvin-c25j.1)."""

import io
import json
import zipfile
from unittest.mock import AsyncMock, MagicMock, patch

import httpx
import pytest

from app.config import settings
from app.plugins.definitions import CURRENT_PLUGIN_API_VERSION
from app.plugins.loader import plugin_loader
from app.services import plugin_catalog
from app.services.plugin_installer import plugin_installer

PLUGIN_ID = "origin_demo"
CATALOG = "https://github.com/osterbergsimon/calvin-plugins"

PLUGIN_PY = """
from app.plugins.definitions import PluginMetadata
from app.plugins.protocols import ServicePlugin


class OriginDemo(ServicePlugin):
    metadata = PluginMetadata(type_id="origin_demo", name="Origin demo")

    async def fetch(self, start_date=None, end_date=None):
        return {}
"""

MANIFEST = {
    "id": PLUGIN_ID,
    "name": "Origin demo",
    "version": "1.0.0",
    "type": "service",
    "api_version": CURRENT_PLUGIN_API_VERSION,
}


@pytest.fixture(autouse=True)
def isolated(tmp_path, monkeypatch):
    directory = (tmp_path / "installed").resolve()
    directory.mkdir()
    monkeypatch.setattr(plugin_installer, "plugins_dir", directory)
    monkeypatch.setattr(settings, "data_dir", tmp_path / "data")
    plugin_catalog.reset_rate_limit()
    yield
    plugin_loader.unload_installed_plugin(PLUGIN_ID)


def make_zip(prefix="", **extra):
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        archive.writestr(f"{prefix}plugin.json", json.dumps({**MANIFEST, **extra}))
        archive.writestr(f"{prefix}plugin.py", PLUGIN_PY)
    return buffer.getvalue()


def upload(client, payload):
    return client.post(
        "/api/plugins/install",
        files={"file": ("p.zip", payload, "application/zip")},
    )


def http_returning(**response):
    http = AsyncMock()
    http.__aenter__.return_value = http
    http.get.return_value = MagicMock(**response)
    return http


def github_install(client, repo_url=CATALOG, branch=None):
    http = http_returning(status_code=200, content=make_zip(prefix="repo-main/demo/"))
    body = {"repo_url": repo_url, "plugin_path": "demo"}
    if branch:
        body["branch"] = branch
    with patch("httpx.AsyncClient", return_value=http):
        return client.post("/api/plugins/github/install", json=body)


def installed_entry(client):
    plugins = client.get("/api/plugins/installed").json()["plugins"]
    return next(p for p in plugins if p["id"] == PLUGIN_ID)


@pytest.mark.integration
class TestInstalledFrom:
    def test_upload_records_zip_and_ignores_what_the_package_claims(self, test_client):
        claim = {"kind": "catalog", "repo": CATALOG, "ref": "main"}
        assert upload(test_client, make_zip(_installed_from=claim)).status_code == 200

        entry = installed_entry(test_client)
        assert entry["installed_from"] == {"kind": "zip", "repo": None, "ref": None}
        assert "_installed_from" not in entry

    @pytest.mark.parametrize(
        ("repo_url", "branch", "kind", "repo", "ref"),
        [
            (CATALOG, None, "catalog", CATALOG, "main"),
            (CATALOG + ".git/", "main", "catalog", CATALOG, "main"),
            (CATALOG, "cpl-14-layouts", "github", CATALOG, "cpl-14-layouts"),
            (
                "https://user:secret@github.com/someone/else",
                None,
                "github",
                "https://github.com/someone/else",
                "main",
            ),
        ],
    )
    def test_github_install(self, test_client, repo_url, branch, kind, repo, ref):
        response = github_install(test_client, repo_url, branch)
        assert response.status_code == 200, response.text

        assert installed_entry(test_client)["installed_from"] == {
            "kind": kind,
            "repo": repo,
            "ref": ref,
        }

    def test_local_folder_install_records_no_path(self, test_client, tmp_path, monkeypatch):
        monkeypatch.setattr(type(settings), "is_dev_mode", property(lambda self: True))
        source = tmp_path / "repo" / "demo"
        source.mkdir(parents=True)
        (source / "plugin.json").write_text(json.dumps(MANIFEST))
        (source / "plugin.py").write_text(PLUGIN_PY)

        response = test_client.post(
            "/api/plugins/local/install",
            json={"local_path": str(source.parent), "plugin_path": "demo"},
        )
        assert response.status_code == 200, response.text

        assert installed_entry(test_client)["installed_from"] == {
            "kind": "local",
            "repo": None,
            "ref": None,
        }

    @pytest.mark.parametrize("stored", [None, "somewhere", {"kind": "carrier-pigeon"}])
    def test_missing_or_unreadable_origin_reads_as_null(self, test_client, stored):
        directory = plugin_installer.plugins_dir / PLUGIN_ID
        directory.mkdir()
        manifest = dict(MANIFEST)
        if stored is not None:
            manifest["_installed_from"] = stored
        (directory / "plugin.json").write_text(json.dumps(manifest))

        entry = installed_entry(test_client)
        assert entry["installed_from"] is None
        assert "_installed_from" not in entry


@pytest.mark.integration
class TestErrorMessage:
    def test_a_plugin_that_cannot_load_says_why(self, test_client):
        assert upload(test_client, make_zip()).status_code == 200
        assert installed_entry(test_client)["error_message"] is None

        plugin_loader.unload_installed_plugin(PLUGIN_ID)
        (plugin_installer.plugins_dir / PLUGIN_ID / "plugin.py").write_text("import not_there\n")
        plugin_loader.load_installed_plugins()

        assert "not_there" in installed_entry(test_client)["error_message"]

    def test_a_stored_type_error_is_reported(self, test_client):
        assert upload(test_client, make_zip()).status_code == 200

        async def record():
            from app.models.db_models import PluginTypeDB

            row = await PluginTypeDB.objects.get(type_id=PLUGIN_ID)
            row.error_message = "needs the network"
            await row.update()

        test_client.portal.call(record)

        assert installed_entry(test_client)["error_message"] == "needs the network"


PLUGINS_JSON = {"plugins": [{"id": "mealie", "name": "Mealie", "version": "2.1.0", "path": "m"}]}


def check_now(client, **response):
    http = http_returning(**{"status_code": 200, "content": b"", **response})
    with patch("httpx.AsyncClient", return_value=http):
        return client.post("/api/plugins/updates/check"), http


def catalog_answer(data=PLUGINS_JSON):
    return {"content": json.dumps(data).encode()}


@pytest.mark.integration
class TestCatalogCheck:
    def test_nothing_checked_yet(self, test_client):
        response = test_client.get("/api/plugins/updates")
        assert response.status_code == 200
        assert response.json() == {"checked_at": None, "check_error": None}

    def test_check_now_reads_the_catalog_and_remembers_when(self, test_client):
        response, http = check_now(test_client, **catalog_answer())

        assert response.status_code == 200, response.text
        assert response.json()["checked_at"]
        assert response.json()["check_error"] is None
        assert http.get.call_args.args[0] == (
            "https://raw.githubusercontent.com/osterbergsimon/calvin-plugins/HEAD/plugins.json"
        )
        assert test_client.get("/api/plugins/updates").json() == response.json()
        cache = json.loads((settings.data_dir / "plugin-catalog.json").read_text())
        assert cache["plugins"] == [{"id": "mealie", "name": "Mealie", "version": "2.1.0"}]

    @pytest.mark.parametrize(
        "failure",
        [{"status_code": 500}, {"content": b"not json"}, {"content": b'{"plugins": 3}'}],
    )
    def test_a_failed_check_keeps_the_last_good_one(self, test_client, failure):
        first, _ = check_now(test_client, **catalog_answer())
        plugin_catalog.reset_rate_limit()

        second, _ = check_now(test_client, **failure)

        assert second.status_code == 200, second.text
        assert second.json()["checked_at"] == first.json()["checked_at"]
        assert second.json()["check_error"]
        cache = json.loads((settings.data_dir / "plugin-catalog.json").read_text())
        assert cache["plugins"]

    def test_an_unreachable_catalog_is_an_answer_not_a_crash(self, test_client):
        http = http_returning()
        http.get.side_effect = httpx.ConnectError("offline")
        with patch("httpx.AsyncClient", return_value=http):
            response = test_client.post("/api/plugins/updates/check")

        assert response.status_code == 200, response.text
        assert response.json()["checked_at"] is None
        assert response.json()["check_error"]

    def test_one_check_a_minute(self, test_client, monkeypatch):
        now = [1000.0]
        monkeypatch.setattr(plugin_catalog, "_monotonic", lambda: now[0])
        assert check_now(test_client, **catalog_answer())[0].status_code == 200

        now[0] += 20
        again, http = check_now(test_client, **catalog_answer())
        assert again.status_code == 429
        assert again.json()["detail"]["code"] == "rate_limited"
        assert again.headers["Retry-After"] == "40"
        http.get.assert_not_called()

        now[0] += 40
        assert check_now(test_client, **catalog_answer())[0].status_code == 200

    @pytest.mark.no_admin_login
    def test_check_now_needs_admin(self, test_client):
        response, http = check_now(test_client, **catalog_answer())

        assert response.status_code == 401
        http.get.assert_not_called()
