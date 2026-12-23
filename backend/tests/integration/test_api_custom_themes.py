"""Themes made here, exported and added from a file (calvin-dugi.1)."""

import io
import json
import zipfile
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from starlette.formparsers import MultiPartParser

from app.services import kiosk_registry as kr
from app.services.legacy_mode_themes import migrate_legacy_mode_themes
from app.services.theme_installer import theme_installer

LIGHT = {
    "bg-0": "#f2eef4",
    "bg-1": "#ffffff",
    "bg-2": "#ffffff",
    "line": "#e2dbe6",
    "line-soft": "#ece6ef",
    "ink": "#221a27",
    "ink-2": "#5f5466",
    "ink-3": "#665b6d",
    "focus": "#8a4fa3",
    "ok": "#2e9e6b",
    "warn": "#b38f00",
    "err": "#c0392b",
    "shadow": "rgba(0, 0, 0, 0.1)",
    "shadow-hover": "rgba(0, 0, 0, 0.15)",
}
DARK = {
    "bg-0": "#120e15",
    "bg-1": "#1a1520",
    "bg-2": "#231c2a",
    "line": "#332a3b",
    "line-soft": "#28202f",
    "ink": "#f0eaf3",
    "ink-2": "#b3a6ba",
    "ink-3": "#998ba1",
    "focus": "#c58be0",
    "ok": "#5bd0a0",
    "warn": "#ffd84d",
    "err": "#ef6b5e",
    "shadow": "rgba(0, 0, 0, 0.3)",
    "shadow-hover": "rgba(0, 0, 0, 0.4)",
}


def body(**overrides):
    data = {
        "name": "Plum",
        "variables": dict(LIGHT),
        "dark_mode": dict(DARK),
        "made_here": {"accent": "#8a4fa3", "background": "warm"},
    }
    data.update(overrides)
    return data


def zip_of(manifest, folder="plum", extra=None):
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        prefix = f"{folder}/" if folder else ""
        archive.writestr(f"{prefix}theme.json", json.dumps(manifest))
        for name, data in (extra or {}).items():
            archive.writestr(name, data)
    return buffer.getvalue()


def corrupt_member(data, name):
    """Flip a byte of one stored member, so its CRC no longer matches."""
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        info = archive.getinfo(name)
    raw = bytearray(data)
    # Local header: 30 bytes, then the name and the extra field, then the data.
    start = info.header_offset + 30 + len(info.filename.encode()) + len(info.extra)
    raw[start] ^= 0xFF
    return bytes(raw)


def stored_zip_of(manifest, extra):
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_STORED) as archive:
        archive.writestr("plum/theme.json", json.dumps(manifest))
        for name, data in extra.items():
            archive.writestr(name, data)
    return buffer.getvalue()


def upload(client, data, on_clash=None):
    form = {"on_clash": on_clash} if on_clash else None
    return client.post(
        "/api/themes/install",
        files={"file": ("plum.zip", data, "application/zip")},
        data=form,
    )


@pytest.mark.integration
class TestMakeAndChange:
    def test_create_writes_a_checked_theme_package(self, test_client):
        response = test_client.post("/api/themes/custom", json=body())
        assert response.status_code == 201, response.text
        theme = response.json()["theme"]
        assert theme["id"] == "plum"
        assert theme["version"] == "1.0.0"
        # Colours only: written as theme_api 2 so an older Calvin installs it.
        assert theme["theme_api"] == 2
        assert theme["made_here"] == {"accent": "#8a4fa3", "background": "warm", "from": "calvin"}
        # Every derived pair is written out, so the file stands on its own.
        for mode in ("variables", "dark_mode"):
            for key in ("focus-ink", "focus-text", "err-ink", "err-text"):
                assert key in theme[mode]

        stored = theme_installer.read_stored_manifest("plum")
        assert stored == theme

    def test_create_with_shape_fields_declares_theme_api_3(self, test_client):
        response = test_client.post(
            "/api/themes/custom",
            json=body(font="marquee", text_scale=1.1, corners="round"),
        )
        assert response.status_code == 201, response.text
        theme = response.json()["theme"]
        assert theme["theme_api"] == 3
        assert (theme["font"], theme["text_scale"], theme["corners"]) == ("marquee", 1.1, "round")

        served = test_client.get("/api/plugins/plum").json()
        assert (served["font"], served["text_scale"], served["corners"]) == (
            "marquee",
            1.1,
            "round",
        )

    def test_a_clashing_name_gets_the_next_id(self, test_client):
        assert test_client.post("/api/themes/custom", json=body()).status_code == 201
        second = test_client.post("/api/themes/custom", json=body())
        assert second.status_code == 201
        assert second.json()["theme"]["id"] == "plum-2"
        # Built-in ids are reserved.
        ocean = test_client.post("/api/themes/custom", json=body(name="Ocean"))
        assert ocean.json()["theme"]["id"] == "ocean-2"

    def test_create_refuses_an_unreadable_palette(self, test_client):
        light = dict(LIGHT, **{"ink-3": "#eeeeee"})
        response = test_client.post("/api/themes/custom", json=body(variables=light))
        assert response.status_code == 422
        detail = response.json()["detail"]
        assert detail["code"] == "theme_refused"
        assert "ink-3 is below AA on bg-1 in light mode" in detail["errors"]
        assert theme_installer.read_stored_manifest("plum") is None

    @pytest.mark.parametrize(
        "fields",
        [{"font": "comic"}, {"text_scale": 2}, {"corners": "pill"}, {"text_scale": "1.1"}],
    )
    def test_create_refuses_bad_shape_values(self, test_client, fields):
        response = test_client.post("/api/themes/custom", json=body(**fields))
        assert response.status_code == 422
        assert response.json()["detail"]["code"] == "theme_refused"

    def test_update_bumps_the_version_and_keeps_the_id(self, test_client):
        test_client.post("/api/themes/custom", json=body())
        response = test_client.put(
            "/api/themes/custom/plum", json=body(name="Plum night", corners="sharp")
        )
        assert response.status_code == 200, response.text
        theme = response.json()["theme"]
        assert (theme["id"], theme["name"], theme["version"]) == ("plum", "Plum night", "1.0.1")
        assert theme["corners"] == "sharp"
        assert test_client.get("/api/config").json()["themeVersions"]["plum"] == "1.0.1"

    def test_update_refuses_an_installed_theme(self, test_client):
        manifest = {
            "id": "plum",
            "name": "Plum",
            "version": "2.0.0",
            "variables": LIGHT,
            "dark_mode": DARK,
        }
        assert upload(test_client, zip_of(manifest)).status_code == 201
        response = test_client.put("/api/themes/custom/plum", json=body())
        assert response.status_code == 409
        assert response.json()["detail"]["code"] == "theme_not_made_here"

    def test_update_of_a_built_in_or_unknown_theme_is_not_found(self, test_client):
        assert test_client.put("/api/themes/custom/ocean", json=body()).status_code == 404
        assert test_client.put("/api/themes/custom/nope", json=body()).status_code == 404

    def test_delete_goes_through_the_existing_uninstall(self, test_client):
        test_client.post("/api/themes/custom", json=body())
        response = test_client.delete("/api/plugins/installed/plum")
        assert response.status_code == 200, response.text
        assert theme_installer.read_stored_manifest("plum") is None
        assert "plum" not in test_client.get("/api/config").json()["themeVersions"]

    def test_theme_list_says_which_themes_were_made_here(self, test_client):
        test_client.post("/api/themes/custom", json=body(corners="soft"))
        listed = test_client.get("/api/plugins?plugin_type=theme").json()["plugins"]
        themes = {t["id"]: t for t in listed}
        assert themes["plum"]["made_here"] is True
        assert themes["plum"]["version"] == "1.0.0"
        assert themes["plum"]["theme_api"] == 3
        assert themes["ocean"]["made_here"] is False


@pytest.mark.integration
class TestExport:
    def test_export_is_exactly_the_stored_package(self, test_client):
        test_client.post("/api/themes/custom", json=body(font="station"))
        # Something else in the directory must not leave the server.
        (theme_installer.themes_dir / "plum" / "notes.txt").write_text("private")

        response = test_client.get("/api/themes/plum/export")
        assert response.status_code == 200
        assert response.headers["content-type"] == "application/zip"
        assert 'filename="plum.zip"' in response.headers["content-disposition"]
        with zipfile.ZipFile(io.BytesIO(response.content)) as archive:
            assert archive.namelist() == ["plum/theme.json"]
            exported = archive.read("plum/theme.json")
        assert exported == (theme_installer.themes_dir / "plum" / "theme.json").read_bytes()
        package = json.loads(exported)
        assert set(package) == {
            "id",
            "name",
            "version",
            "theme_api",
            "description",
            "variables",
            "dark_mode",
            "font",
            "made_here",
        }

    def test_export_of_a_built_in_or_unknown_theme_is_not_found(self, test_client):
        assert test_client.get("/api/themes/ocean/export").status_code == 404
        assert test_client.get("/api/themes/nope/export").status_code == 404
        assert test_client.get("/api/themes/..%2Fetc/export").status_code in (400, 404)


@pytest.mark.integration
class TestAddFromFile:
    def manifest(self, **overrides):
        data = {
            "id": "plum",
            "name": "Plum",
            "version": "1.0.0",
            "theme_api": 3,
            "variables": dict(LIGHT),
            "dark_mode": dict(DARK),
            "corners": "round",
        }
        data.update(overrides)
        return data

    def test_upload_installs_a_checked_theme(self, test_client):
        response = upload(test_client, zip_of(self.manifest()))
        assert response.status_code == 201, response.text
        theme = response.json()["theme"]
        assert theme["id"] == "plum"
        assert theme["corners"] == "round"
        assert "focus-ink" in theme["variables"]
        assert test_client.get("/api/plugins/plum").json()["selectable"] is True
        assert test_client.get("/api/config").json()["themeVersions"] == {"plum": "1.0.0"}

    def test_upload_with_theme_json_at_the_root(self, test_client):
        response = upload(test_client, zip_of(self.manifest(), folder=None))
        assert response.status_code == 201, response.text

    def test_a_name_clash_offers_add_and_replace(self, test_client):
        assert upload(test_client, zip_of(self.manifest())).status_code == 201

        clash = upload(test_client, zip_of(self.manifest(version="1.1.0")))
        assert clash.status_code == 409
        detail = clash.json()["detail"]
        assert detail["code"] == "theme_exists"
        assert (detail["suggested_id"], detail["suggested_name"]) == ("plum-2", "Plum 2")
        assert detail["can_replace"] is True

        added = upload(test_client, zip_of(self.manifest()), on_clash="add")
        assert added.status_code == 201, added.text
        assert (added.json()["theme"]["id"], added.json()["theme"]["name"]) == ("plum-2", "Plum 2")
        assert theme_installer.read_stored_manifest("plum-2")["id"] == "plum-2"

        replaced = upload(test_client, zip_of(self.manifest(version="1.1.0")), on_clash="replace")
        assert replaced.status_code == 201, replaced.text
        assert theme_installer.read_stored_manifest("plum")["version"] == "1.1.0"

    def test_a_built_in_id_can_be_added_but_never_replaced(self, test_client):
        ocean = self.manifest(id="ocean", name="Ocean")
        clash = upload(test_client, zip_of(ocean, folder="ocean"))
        assert clash.status_code == 409
        assert clash.json()["detail"]["can_replace"] is False
        refused = upload(test_client, zip_of(ocean, folder="ocean"), on_clash="replace")
        assert refused.status_code == 409
        added = upload(test_client, zip_of(ocean, folder="ocean"), on_clash="add")
        assert added.json()["theme"]["id"] == "ocean-2"

    def test_a_refused_file_says_why_and_returns_its_colours(self, test_client):
        light = dict(LIGHT, **{"ink-2": "#dddddd"})
        response = upload(test_client, zip_of(self.manifest(variables=light)))
        assert response.status_code == 422
        detail = response.json()["detail"]
        assert detail["code"] == "theme_refused"
        assert detail["message"].startswith("Plum can't be installed: ")
        assert "ink-2 is below AA on bg-1 in light mode" in detail["errors"]
        assert detail["theme"]["variables"]["ink-2"] == "#dddddd"
        assert theme_installer.read_stored_manifest("plum") is None

    def test_a_bad_shape_value_is_refused(self, test_client):
        response = upload(test_client, zip_of(self.manifest(text_scale=3)))
        assert response.status_code == 422
        assert "text_scale must be a number from 0.9 to 1.15" in response.json()["detail"]["errors"]

    @pytest.mark.parametrize(
        "data",
        [
            b"not a zip",
            zip_of({"id": "plum"}),
            zip_of({"id": "Bad Id", "name": "x", "version": "1", "variables": LIGHT}),
        ],
    )
    def test_unreadable_files_are_refused(self, test_client, data):
        response = upload(test_client, data)
        assert response.status_code == 400
        assert response.json()["detail"]["code"] == "theme_unreadable"

    @pytest.mark.parametrize(
        "extra",
        [
            {"plum/../../evil.json": "{}"},
            {"plum/plugin.py": "import os"},
            {"plum/sub/dir/preview.png": "x"},
        ],
    )
    def test_anything_but_theme_json_and_a_preview_is_refused(self, test_client, extra):
        response = upload(test_client, zip_of(self.manifest(), extra=extra))
        assert response.status_code == 400
        assert theme_installer.read_stored_manifest("plum") is None

    def test_a_preview_image_is_kept_and_exported(self, test_client):
        data = zip_of(self.manifest(), extra={"plum/preview.png": b"\x89PNG"})
        assert upload(test_client, data).status_code == 201
        exported = test_client.get("/api/themes/plum/export").content
        with zipfile.ZipFile(io.BytesIO(exported)) as archive:
            assert sorted(archive.namelist()) == ["plum/preview.png", "plum/theme.json"]

    def test_a_too_large_file_is_refused(self, test_client):
        response = upload(test_client, b"0" * (2 * 1024 * 1024 + 1))
        assert response.status_code == 413

    def test_a_failed_replace_keeps_the_old_theme(self, test_client):
        """A valid theme.json with a corrupt preview must not cost the installed theme."""
        assert upload(test_client, zip_of(self.manifest())).status_code == 201
        before = theme_installer.read_stored_manifest("plum")

        bad = corrupt_member(
            stored_zip_of(self.manifest(version="1.1.0"), {"plum/preview.png": b"\x89PNG" * 64}),
            "plum/preview.png",
        )
        response = upload(test_client, bad, on_clash="replace")
        assert response.status_code == 400
        assert theme_installer.read_stored_manifest("plum") == before
        assert test_client.get("/api/plugins/plum").status_code == 200

    def test_an_oversized_upload_is_refused_before_the_body_is_parsed(
        self, test_client, monkeypatch
    ):
        parsed = []
        monkeypatch.setattr(MultiPartParser, "parse", _record_parse(parsed))
        response = upload(test_client, b"0" * (3 * 1024 * 1024))
        assert response.status_code == 413
        assert parsed == []

    def test_an_upload_of_many_files_is_refused(self, test_client):
        data = zip_of(self.manifest())
        response = test_client.post(
            "/api/themes/install",
            files=[("file", (f"plum-{n}.zip", data, "application/zip")) for n in range(3)],
        )
        assert response.status_code == 400
        assert theme_installer.read_stored_manifest("plum") is None

    def test_an_upload_without_a_length_is_refused(self, test_client):
        def chunks():
            yield zip_of(self.manifest())

        response = test_client.post(
            "/api/themes/install",
            content=chunks(),
            headers={"Content-Type": "multipart/form-data; boundary=x"},
        )
        assert response.status_code == 411


def _record_parse(parsed):
    async def parse(self):
        parsed.append(True)
        raise AssertionError("the multipart body was parsed")

    return parse


@pytest.mark.integration
def test_round_trip_create_export_install_as_a_new_id_compare(test_client):
    """make → save as a file → add (as a new id) → the same theme."""
    made = test_client.post(
        "/api/themes/custom", json=body(font="marquee", text_scale=0.95, corners="sharp")
    ).json()["theme"]
    exported = test_client.get("/api/themes/plum/export").content

    added = upload(test_client, exported, on_clash="add")
    assert added.status_code == 201, added.text
    copy = added.json()["theme"]
    assert (copy["id"], copy["name"]) == ("plum-2", "Plum 2")

    def without_identity(theme):
        return {key: value for key, value in theme.items() if key not in ("id", "name")}

    assert without_identity(copy) == without_identity(made)
    # The copy keeps the recipe, so it can be changed here too.
    changed = test_client.put("/api/themes/custom/plum-2", json=body(name="Plum 2"))
    assert changed.status_code == 200
    assert changed.json()["theme"]["version"] == "1.0.1"


@pytest.mark.integration
@pytest.mark.no_admin_login
class TestAdminOnly:
    def test_writes_need_an_admin_session(self, test_client):
        assert test_client.post("/api/themes/custom", json=body()).status_code == 401
        assert test_client.put("/api/themes/custom/plum", json=body()).status_code == 401
        manifest = {"id": "plum", "name": "Plum", "version": "1", "variables": LIGHT}
        assert upload(test_client, zip_of(manifest)).status_code == 401
        assert theme_installer.read_stored_manifest("plum") is None

    def test_an_upload_without_a_session_is_refused_before_the_body_is_parsed(
        self, test_client, monkeypatch
    ):
        parsed = []
        monkeypatch.setattr(MultiPartParser, "parse", _record_parse(parsed))
        assert upload(test_client, b"0" * (3 * 1024 * 1024)).status_code == 401
        manifest = {"id": "plum", "name": "Plum", "version": "1", "variables": LIGHT}
        assert upload(test_client, zip_of(manifest)).status_code == 401
        assert parsed == []

    def test_export_and_versions_are_public_reads(self, test_client):
        theme_installer.write_manifest(
            "plum",
            {
                "id": "plum",
                "name": "Plum",
                "version": "1.0.0",
                "variables": LIGHT,
                "dark_mode": DARK,
            },
        )
        exported = test_client.get("/api/themes/plum/export")
        assert exported.status_code == 200
        assert exported.headers["content-type"] == "application/zip"
        assert test_client.get("/api/config").json()["themeVersions"] == {"plum": "1.0.0"}


def test_the_api_contract_says_export_is_a_zip(test_client):
    spec = test_client.get("/openapi.json").json()
    content = spec["paths"]["/api/themes/{theme_id}/export"]["get"]["responses"]["200"]["content"]
    assert list(content) == ["application/zip"]
    assert content["application/zip"]["schema"] == {"type": "string", "format": "binary"}
    body = spec["paths"]["/api/themes/install"]["post"]["requestBody"]
    assert "multipart/form-data" in body["content"]


def theme_repo(theme_id, version="1.0.0"):
    """A GitHub archive holding one theme, in the folder ``theme``."""
    manifest = {
        "id": theme_id,
        "name": theme_id.title(),
        "version": version,
        "theme_api": 2,
        "variables": LIGHT,
        "dark_mode": DARK,
    }
    return zip_of(manifest, folder="repo-main/theme")


def install_from_repo(client, archive, **extra):
    http = AsyncMock()
    http.__aenter__.return_value = http
    http.get.return_value = MagicMock(status_code=200, content=archive)
    with patch("httpx.AsyncClient", return_value=http):
        return client.post(
            "/api/plugins/github/install",
            json={"repo_url": "https://github.com/user/repo", "plugin_path": "theme", **extra},
        )


def already_here(theme_id):
    """A theme that got a reserved id from an older Calvin."""
    manifest = json.loads(
        zipfile.ZipFile(io.BytesIO(theme_repo(theme_id))).read("repo-main/theme/theme.json")
    )
    theme_installer.write_manifest(theme_id, {**manifest, "made_here": {"from": "calvin"}})


@pytest.mark.integration
class TestReservedIds:
    """calvin, light and dark name no theme, so none may take them (calvin-r1zq)."""

    @pytest.mark.parametrize("name", ["Dark", "Light", "Calvin"])
    def test_a_theme_made_here_gets_the_next_id_and_can_be_chosen(self, test_client, name):
        theme_id = f"{name.lower()}-2"
        made = test_client.post("/api/themes/custom", json=body(name=name))
        assert made.status_code == 201, made.text
        assert (made.json()["theme"]["id"], made.json()["theme"]["name"]) == (theme_id, name)

        saved = test_client.post("/api/config", json={"selectedTheme": theme_id})
        assert saved.status_code == 200, saved.text
        assert test_client.get("/api/config").json()["selectedTheme"] == theme_id
        assert test_client.get(f"/api/plugins/{theme_id}").json()["selectable"] is True

    @pytest.mark.parametrize("theme_id", ["dark", "light", "calvin"])
    def test_an_upload_never_takes_the_id(self, test_client, theme_id):
        archive = theme_repo(theme_id).replace(b"repo-main/theme/", b"repo-main-theme/")
        for on_clash in (None, "replace"):
            answer = upload(test_client, archive, on_clash)
            assert answer.status_code == 409, answer.text
            detail = answer.json()["detail"]
            assert (detail["suggested_id"], detail["can_replace"]) == (f"{theme_id}-2", False)
            # No theme is here to look for.
            assert detail["reserved"] is True
            assert "already here" not in detail["message"]
            assert f"{theme_id.title()} 2" in detail["message"]
        added = upload(test_client, archive, "add")
        assert added.status_code == 201, added.text
        assert added.json()["theme"]["id"] == f"{theme_id}-2"
        assert not (theme_installer.themes_dir / theme_id).exists()

    @pytest.mark.parametrize("theme_id", ["dark", "light", "calvin", "none", "null", "undefined"])
    def test_a_repository_theme_with_the_id_is_refused(self, test_client, theme_id):
        for extra in ({}, {"force": True}, {"plugin_id": theme_id}):
            answer = install_from_repo(test_client, theme_repo(theme_id), **extra)
            assert answer.status_code == 400, answer.text
            detail = answer.json()["detail"]
            assert "reserved" in detail
            assert theme_id.title() in detail and "from a file" in detail
        assert not (theme_installer.themes_dir / theme_id).exists()

    def test_the_id_asked_for_counts_not_only_the_packages(self, test_client):
        answer = install_from_repo(test_client, theme_repo("plum"), plugin_id="dark")
        assert answer.status_code == 400, answer.text
        assert not (theme_installer.themes_dir / "dark").exists()

    def test_one_already_here_still_updates_every_way(self, test_client):
        already_here("dark")

        changed = test_client.put("/api/themes/custom/dark", json=body(name="Dark"))
        assert changed.status_code == 200, changed.text
        assert changed.json()["theme"]["version"] == "1.0.1"

        from_repo = install_from_repo(test_client, theme_repo("dark", "1.2.0"), force=True)
        assert from_repo.status_code == 200, from_repo.text
        assert theme_installer.installed_theme_versions()["dark"] == "1.2.0"

        archive = theme_repo("dark", "1.3.0").replace(b"repo-main/theme/", b"repo-main-theme/")
        clash = upload(test_client, archive).json()["detail"]
        assert (clash["reserved"], clash["can_replace"]) == (False, True)
        assert "already here" in clash["message"]
        replaced = upload(test_client, archive, "replace")
        assert replaced.status_code == 201, replaced.text
        assert theme_installer.installed_theme_versions()["dark"] == "1.3.0"

    @pytest.mark.parametrize("theme_id", ["dark", "light", "plum"])
    def test_deleting_a_theme_clears_its_choices_and_no_mode(self, test_client, theme_id):
        """A choice left behind would be taken for the retired theme at the next start."""
        already_here(theme_id)
        changed = test_client.put(f"/api/themes/custom/{theme_id}", json=body(name="Mine"))
        assert changed.status_code == 200, changed.text
        portal = test_client.portal
        portal.call(kr.set_overrides, "kitchen", {"selectedTheme": theme_id, "displayName": "K"})
        portal.call(kr.set_overrides, "office", {"selected_theme": "ocean"})
        test_client.post("/api/config", json={"selectedTheme": theme_id, "themeMode": "light"})

        assert test_client.delete(f"/api/plugins/installed/{theme_id}").status_code == 200
        portal.call(migrate_legacy_mode_themes)

        config = test_client.get("/api/config").json()
        assert (config["selectedTheme"], config["themeMode"]) == (None, "light")
        kitchen = portal.call(kr.get_overrides, "kitchen")
        assert (kitchen["selectedTheme"], kitchen["displayName"]) == (None, "K")
        assert "themeMode" not in kitchen
        assert portal.call(kr.get_overrides, "office")["selected_theme"] == "ocean"
