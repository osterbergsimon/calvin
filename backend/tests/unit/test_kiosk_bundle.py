from pathlib import Path

import pytest

from app.services import kiosk_bundle


def _seed(root: Path):
    for bf in kiosk_bundle.BUNDLE_FILES:
        p = root / bf.repo_path
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(f"content-of-{bf.name}\n")
    for name, rel in kiosk_bundle.INSTALLER_FILES.items():
        p = root / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(f"content-of-{name}\n")


def test_manifest_lists_all_files_with_hashes(tmp_path):
    _seed(tmp_path)
    m = kiosk_bundle.build_manifest(tmp_path)
    assert m["min_python"] == "3.9"
    assert len(m["version"]) == 16
    names = {f["name"] for f in m["files"]}
    assert names == {bf.name for bf in kiosk_bundle.BUNDLE_FILES}
    for f in m["files"]:
        assert len(f["sha256"]) == 64
        assert f["target_path"].startswith("/")


def test_version_is_stable_and_content_sensitive(tmp_path):
    _seed(tmp_path)
    v1 = kiosk_bundle.bundle_version(tmp_path)
    assert v1 == kiosk_bundle.bundle_version(tmp_path)  # stable
    (tmp_path / kiosk_bundle.BUNDLE_FILES[0].repo_path).write_text("CHANGED\n")
    assert kiosk_bundle.bundle_version(tmp_path) != v1  # content-sensitive


def test_read_bundle_file_rejects_unknown_name(tmp_path):
    _seed(tmp_path)
    assert kiosk_bundle.read_bundle_file("calvin-x.service", tmp_path)
    with pytest.raises(KeyError):
        kiosk_bundle.read_bundle_file("../../etc/passwd", tmp_path)


def test_manifest_enable_flags(tmp_path):
    _seed(tmp_path)
    m = kiosk_bundle.build_manifest(tmp_path)
    enable = {f["name"]: f["enable"] for f in m["files"]}
    assert enable["calvin-display-agent.service"] is True
    assert enable["calvin-kiosk-remote.service"] is True
    assert enable["calvin-x.service"] is True
    assert enable["calvin_display_agent.py"] is False
    assert enable["update-kiosk.sh"] is False
    assert enable["calvin-kiosk-update.service"] is False


def test_wayland_bundle_files_never_switch_the_stack(tmp_path):
    # A bundle update must not enable the Wayland compositor (or the labwc config)
    # behind setup's back: exactly one compositor unit is enabled, and only
    # setup-kiosk.sh --display-stack decides which.
    _seed(tmp_path)
    m = kiosk_bundle.build_manifest(tmp_path)
    by_name = {f["name"]: f for f in m["files"]}
    for name in ("calvin-wayland.service", "autostart", "rc.xml"):
        assert name in by_name, name
        assert by_name[name]["enable"] is False, name
        assert by_name[name]["restart_unit"] is None, name
    assert by_name["calvin-wayland.service"]["target_path"] == (
        "/etc/systemd/system/calvin-wayland.service"
    )
    assert by_name["autostart"]["target_path"] == ("/home/calvin/.config/labwc/autostart")
    assert by_name["autostart"]["mode"] == "0755"
    assert by_name["rc.xml"]["target_path"] == "/home/calvin/.config/labwc/rc.xml"
    assert by_name["rc.xml"]["mode"] == "0644"


def test_cog_bundle_files_never_switch_the_stack(tmp_path):
    # Same rule for the third stack: the bundle ships calvin-cog.service and the
    # root panel helper, but only setup-kiosk.sh --display-stack enables cog, and
    # a bundle update must not restart a running display.
    _seed(tmp_path)
    m = kiosk_bundle.build_manifest(tmp_path)
    by_name = {f["name"]: f for f in m["files"]}
    for name in ("calvin-cog.service", "calvin-cog-panel.sh"):
        assert name in by_name, name
        assert by_name[name]["enable"] is False, name
        assert by_name[name]["restart_unit"] is None, name
    assert by_name["calvin-cog.service"]["target_path"] == (
        "/etc/systemd/system/calvin-cog.service"
    )
    assert by_name["calvin-cog-panel.sh"]["target_path"] == ("/usr/local/bin/calvin-cog-panel.sh")
    assert by_name["calvin-cog-panel.sh"]["mode"] == "0755"


def test_bundle_carries_the_screen_off_drm_holder(tmp_path):
    # The panel helper starts the holder on screen-off (calvin-e8ze), so a bundle
    # update must deliver both files, and never enable or restart the unit.
    _seed(tmp_path)
    by_name = {f["name"]: f for f in kiosk_bundle.build_manifest(tmp_path)["files"]}
    expected = {
        "calvin-drm-hold.py": ("/usr/local/bin/calvin-drm-hold.py", "0755"),
        "calvin-drm-hold.service": ("/etc/systemd/system/calvin-drm-hold.service", "0644"),
    }
    for name, (target, mode) in expected.items():
        assert name in by_name, name
        assert by_name[name]["target_path"] == target
        assert by_name[name]["mode"] == mode
        assert by_name[name]["enable"] is False, name
        assert by_name[name]["restart_unit"] is None, name


def test_bundle_carries_both_kiosk_browser_units(tmp_path):
    """The start URL with #pair= arrives with the units, not a separate install.

    One Update brings the new agent and both browser units, so the agent's own
    one-time restart (not the Update, which never restarts cog) applies the new
    start URL to whichever browser the screen runs (design section 6).
    """
    _seed(tmp_path)
    by_name = {f["name"]: f for f in kiosk_bundle.build_manifest(tmp_path)["files"]}
    for name in ("calvin-kiosk-remote.service", "calvin-cog.service"):
        assert name in by_name, name
        assert by_name[name]["target_path"] == f"/etc/systemd/system/{name}"
        assert by_name[name]["mode"] == "0644"
    assert by_name["calvin-cog.service"]["restart_unit"] is None


def test_enable_does_not_change_version(tmp_path):
    # The version hash must depend on file contents only, not the enable field.
    import hashlib

    _seed(tmp_path)
    m = kiosk_bundle.build_manifest(tmp_path)
    blob = "\n".join(
        f"{f['name']}:{f['sha256']}" for f in sorted(m["files"], key=lambda f: f["name"])
    )
    assert m["version"] == hashlib.sha256(blob.encode()).hexdigest()[:16]


def _key_paths(tmp_path, monkeypatch):
    update_key = tmp_path / "keys" / "kiosk-update-signing.key"
    legacy_key = tmp_path / "keys" / "kiosk-signing.key"
    monkeypatch.setattr(kiosk_bundle.settings, "kiosk_update_key_path", update_key)
    monkeypatch.setattr(kiosk_bundle.settings, "kiosk_signing_key_path", legacy_key)
    return update_key, legacy_key


def test_signed_manifest_verifies(tmp_path, monkeypatch):
    from app.services import kiosk_signing

    _seed(tmp_path)
    _key_paths(tmp_path, monkeypatch)
    m = kiosk_bundle.build_signed_manifest(tmp_path)
    public = kiosk_bundle.signing_public_key()
    assert m["signing_key"] == public
    assert [s["key"] for s in m["ed25519_signatures"]] == [public]
    assert kiosk_signing.verify_ed25519(m, public) is True
    # signing does not change the version hash
    assert m["version"] == kiosk_bundle.build_manifest(tmp_path)["version"]


@pytest.mark.parametrize(
    "change",
    [
        lambda m: m["files"][0].__setitem__("sha256", "f" * 64),
        lambda m: m["files"][0].__setitem__("target_path", "/usr/local/bin/other"),
        lambda m: m["installer"][0].__setitem__("sha256", "f" * 64),
        lambda m: m.__setitem__("version", "0" * 16),
        lambda m: m.__setitem__("signing_key", "ab" * 32),
        lambda m: m.__setitem__("extra", True),
    ],
)
def test_signed_manifest_change_detected(tmp_path, monkeypatch, change):
    from app.services import kiosk_signing

    _seed(tmp_path)
    _key_paths(tmp_path, monkeypatch)
    m = kiosk_bundle.build_signed_manifest(tmp_path)
    public = kiosk_bundle.signing_public_key()
    change(m)
    assert kiosk_signing.verify_ed25519(m, public) is False


def test_signed_manifest_has_no_shared_key_fields_on_a_new_server(tmp_path, monkeypatch):
    _seed(tmp_path)
    _, legacy_key = _key_paths(tmp_path, monkeypatch)
    m = kiosk_bundle.build_signed_manifest(tmp_path)
    assert "signature" not in m and "sig_alg" not in m
    assert not legacy_key.exists()  # never created any more


def test_signed_manifest_keeps_shared_key_fields_for_older_screens(tmp_path, monkeypatch):
    """A server that already has the shared key still signs with it, over everything."""
    from app.services import kiosk_signing

    _seed(tmp_path)
    _, legacy_key = _key_paths(tmp_path, monkeypatch)
    legacy_key.parent.mkdir(parents=True)
    legacy_key.write_text("ab" * 32)
    m = kiosk_bundle.build_signed_manifest(tmp_path)
    assert m["sig_alg"] == "hmac-sha256"
    # What an older updater checks: everything but its own two fields.
    rest = {k: v for k, v in m.items() if k not in ("signature", "sig_alg")}
    assert kiosk_signing.verify(rest, m["signature"], bytes.fromhex("ab" * 32)) is True
    assert kiosk_signing.verify_ed25519(m, m["signing_key"]) is True


def test_signed_manifest_during_rotation_is_signed_by_both_keys(tmp_path, monkeypatch):
    from app.services import kiosk_signing

    _seed(tmp_path)
    update_key, _ = _key_paths(tmp_path, monkeypatch)
    old_public = kiosk_bundle.signing_public_key()
    new_public = kiosk_signing.rotate(update_key)
    assert new_public != old_public
    m = kiosk_bundle.build_signed_manifest(tmp_path)
    assert m["signing_key"] == new_public
    assert kiosk_signing.verify_ed25519(m, old_public) is True
    assert kiosk_signing.verify_ed25519(m, new_public) is True
    kiosk_signing.finish_rotation(update_key)
    m = kiosk_bundle.build_signed_manifest(tmp_path)
    assert kiosk_signing.verify_ed25519(m, old_public) is False
    assert kiosk_signing.verify_ed25519(m, new_public) is True


def test_manifest_lists_installer_hashes(tmp_path):
    # The one-command installer verifies setup-kiosk.sh/setup-common.sh against these
    # (signed) hashes, so a baked signing key authenticates the whole install chain.
    import hashlib

    _seed(tmp_path)
    m = kiosk_bundle.build_manifest(tmp_path)
    got = {f["name"]: f["sha256"] for f in m["installer"]}
    assert set(got) == {"setup-kiosk.sh", "setup-common.sh"}
    want = hashlib.sha256(b"content-of-setup-kiosk.sh\n").hexdigest()
    assert got["setup-kiosk.sh"] == want


def test_installer_hashes_do_not_change_bundle_version(tmp_path):
    # Editing a setup script must not flag every kiosk for an agent update.
    _seed(tmp_path)
    v1 = kiosk_bundle.bundle_version(tmp_path)
    (tmp_path / kiosk_bundle.INSTALLER_FILES["setup-common.sh"]).write_text("CHANGED\n")
    assert kiosk_bundle.bundle_version(tmp_path) == v1


def test_read_installer_file_allowlisted(tmp_path):
    _seed(tmp_path)
    assert kiosk_bundle.read_installer_file("setup-kiosk.sh", tmp_path) == (
        b"content-of-setup-kiosk.sh\n"
    )
    with pytest.raises(KeyError):
        kiosk_bundle.read_installer_file("setup.sh", tmp_path)
    with pytest.raises(KeyError):
        kiosk_bundle.read_installer_file("../scripts/setup-kiosk.sh", tmp_path)


def test_bundle_dir_setting_overrides_repo_dir(tmp_path, monkeypatch):
    # The Docker image ships the bundle outside any checkout (KIOSK_BUNDLE_DIR).
    _seed(tmp_path)
    monkeypatch.setattr(kiosk_bundle.settings, "repo_dir", tmp_path / "nope")
    monkeypatch.setattr(kiosk_bundle.settings, "kiosk_bundle_dir", tmp_path)
    assert kiosk_bundle.read_bundle_file("calvin-x.service")


def _seed_install_template(root: Path):
    p = root / kiosk_bundle.INSTALL_SCRIPT_PATH
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(
        "#!/usr/bin/env bash\nSERVER_URL='@CALVIN_SERVER_URL@'\nSERVER_KEY='@CALVIN_SERVER_KEY@'\n"
    )


def test_render_install_script_bakes_server_url(tmp_path):
    _seed_install_template(tmp_path)
    out = kiosk_bundle.render_install_script("http://tower.local:8000/", tmp_path)
    assert "SERVER_URL='http://tower.local:8000'" in out
    assert "@CALVIN_SERVER_URL@" not in out


@pytest.mark.parametrize(
    "url",
    [
        "http://evil'$(reboot)'/",
        "http://host:8000/`id`",
        "ftp://host/",
        "http://host name/",
    ],
)
def test_render_install_script_refuses_unsafe_url(tmp_path, url):
    # The URL comes from the request Host header: never let it inject shell.
    _seed_install_template(tmp_path)
    out = kiosk_bundle.render_install_script(url, tmp_path)
    assert "SERVER_URL=''" in out
    assert "reboot" not in out and "`" not in out


def test_render_install_script_bakes_server_key(tmp_path, monkeypatch):
    _seed_install_template(tmp_path)
    _key_paths(tmp_path, monkeypatch)
    out = kiosk_bundle.render_install_script("http://tower.local:8000/", tmp_path)
    assert f"SERVER_KEY='{kiosk_bundle.signing_public_key()}'" in out
    assert "@CALVIN_SERVER_KEY@" not in out


def test_real_install_script_has_the_placeholders():
    """The served installer only pins a key if the template still carries the marker."""
    template = (Path(__file__).resolve().parents[3] / kiosk_bundle.INSTALL_SCRIPT_PATH).read_text()
    assert template.count("'@CALVIN_SERVER_KEY@'") == 1
    assert template.count("'@CALVIN_SERVER_URL@'") == 1


def test_ensure_signing_key_creates_key(tmp_path, monkeypatch):
    update_key, legacy_key = _key_paths(tmp_path, monkeypatch)
    assert kiosk_bundle.ensure_signing_key() == update_key
    assert len(update_key.read_text().strip()) == 64
    assert not legacy_key.exists()


def test_signing_key_info(tmp_path, monkeypatch):
    import re

    _key_paths(tmp_path, monkeypatch)
    info = kiosk_bundle.signing_key_info()
    assert info["alg"] == "ed25519"
    assert re.fullmatch(r"[0-9a-f]{64}", info["publicKey"])
    assert re.fullmatch(r"[0-9a-f]{4}(-[0-9a-f]{4}){7}", info["fingerprint"])
    assert kiosk_bundle.signing_key_info() == info  # stable


def test_bundle_version_cached_while_files_unchanged(tmp_path, monkeypatch):
    """The 60 s kiosk poll must not re-hash an unchanged bundle (calvin-stnq)."""
    _seed(tmp_path)
    v1 = kiosk_bundle.bundle_version(tmp_path)
    calls = []
    real = kiosk_bundle._sha256
    monkeypatch.setattr(kiosk_bundle, "_sha256", lambda p: calls.append(p) or real(p))
    assert kiosk_bundle.bundle_version(tmp_path) == v1
    assert kiosk_bundle.bundle_version(tmp_path) == v1
    assert calls == []


def test_bundle_version_cache_invalidated_on_change(tmp_path):
    _seed(tmp_path)
    v1 = kiosk_bundle.bundle_version(tmp_path)
    target = tmp_path / kiosk_bundle.BUNDLE_FILES[0].repo_path
    target.write_text("CHANGED, and longer than before\n")
    v2 = kiosk_bundle.bundle_version(tmp_path)
    assert v2 != v1
    assert v2 == kiosk_bundle._version_from(
        [
            {"name": bf.name, "sha256": kiosk_bundle._sha256(tmp_path / bf.repo_path)}
            for bf in kiosk_bundle.BUNDLE_FILES
        ]
    )


def test_bundle_version_cache_invalidated_on_same_size_edit(tmp_path):
    """A same-size edit is caught by the mtime part of the key."""
    import os

    _seed(tmp_path)
    target = tmp_path / kiosk_bundle.BUNDLE_FILES[0].repo_path
    v1 = kiosk_bundle.bundle_version(tmp_path)
    original = target.read_text()
    target.write_text(original.upper())  # same length, different bytes
    st = target.stat()
    os.utime(target, ns=(st.st_atime_ns, st.st_mtime_ns + 1_000_000_000))
    assert kiosk_bundle.bundle_version(tmp_path) != v1


def test_bundle_version_cache_invalidated_on_atomic_rename_with_preserved_mtime(tmp_path):
    """An atomic replace (write temp, rename over) that keeps mtime and size is
    still caught: the new file has a new inode."""
    import os

    _seed(tmp_path)
    target = tmp_path / kiosk_bundle.BUNDLE_FILES[0].repo_path
    v1 = kiosk_bundle.bundle_version(tmp_path)
    st = target.stat()
    tmp = target.with_name(target.name + ".new")
    tmp.write_text(target.read_text().upper())  # same length, different bytes
    os.utime(tmp, ns=(st.st_atime_ns, st.st_mtime_ns))
    os.replace(tmp, target)
    new_st = target.stat()
    assert (new_st.st_mtime_ns, new_st.st_size) == (st.st_mtime_ns, st.st_size)
    assert new_st.st_ino != st.st_ino
    assert kiosk_bundle.bundle_version(tmp_path) != v1


def test_bundle_version_raises_for_removed_file_after_caching(tmp_path):
    """A cached version must not mask a bundle file that has since gone."""
    _seed(tmp_path)
    kiosk_bundle.bundle_version(tmp_path)
    (tmp_path / kiosk_bundle.BUNDLE_FILES[0].repo_path).unlink()
    with pytest.raises(FileNotFoundError):
        kiosk_bundle.bundle_version(tmp_path)


# -- the one-time pair code in the served installer (calvin-0xns) -------------

_PAIR_CODE_TEMPLATE = "SERVER='@CALVIN_SERVER_URL@'\nPAIR_CODE='__PAIR_CODE__'\n"


def _install_script_root(tmp_path: Path) -> Path:
    path = tmp_path / kiosk_bundle.INSTALL_SCRIPT_PATH
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(_PAIR_CODE_TEMPLATE)
    return tmp_path


def test_render_install_script_embeds_a_valid_pair_code(tmp_path):
    root = _install_script_root(tmp_path)
    code = "clv_pair_" + "a" * 22
    rendered = kiosk_bundle.render_install_script("http://calvin:8000", root, pair_code=code)
    assert f"PAIR_CODE='{code}'" in rendered
    assert "http://calvin:8000" in rendered
    assert "__PAIR_CODE__" not in rendered


def test_render_install_script_ignores_a_malformed_pair_code(tmp_path):
    root = _install_script_root(tmp_path)
    plain = kiosk_bundle.render_install_script("http://calvin:8000", root)
    for bad in (
        "",
        "clv_pair_short",
        "clv_pair_" + "a" * 21 + "'",
        "clv_pair_" + "a" * 22 + "\n",
        "clv_pair_$(touch /tmp/x)",
        "clv_pair_" + "a" * 21 + " ",
        "clv_kiosk_" + "a" * 43,
    ):
        assert (
            kiosk_bundle.render_install_script("http://calvin:8000", root, pair_code=bad) == plain
        )


def test_render_install_script_without_the_placeholder_is_unchanged(tmp_path):
    """Part A's real installer has no placeholder; a code changes nothing there."""
    root = tmp_path
    (root / "deploy/kiosk-agent").mkdir(parents=True)
    (root / kiosk_bundle.INSTALL_SCRIPT_PATH).write_text("echo plain\n")
    assert kiosk_bundle.render_install_script(
        "http://calvin:8000", root, pair_code="clv_pair_" + "a" * 22
    ) == ("echo plain\n")
