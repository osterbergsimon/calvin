"""The required Calvin version of a plugin (calvin-nzhd.1, updates design §2)."""

import json
import shutil
import subprocess

import pytest
from packaging.utils import canonicalize_name

from app.plugins import compat
from app.plugins.definitions import CURRENT_PLUGIN_API_VERSION
from app.plugins.loader import PluginLoader
from app.services.plugin_installer import PluginInstaller


@pytest.fixture
def release_build(monkeypatch):
    """A release image running 0.1.0-rc.3."""
    monkeypatch.delenv("CALVIN_CHANNEL", raising=False)
    monkeypatch.setenv("CALVIN_VERSION", "0.1.0-rc.3")
    compat.is_release_build.cache_clear()
    yield
    compat.is_release_build.cache_clear()


@pytest.fixture
def installer(tmp_path):
    installer = PluginInstaller()
    installer.plugins_dir = (tmp_path / "installed").resolve()
    installer.plugins_dir.mkdir()
    return installer


def make_repo(tmp_path, name="repo", plugin_id="demo", version="1.0.0", calvin=None, **extra):
    repo = tmp_path / name
    plugin_dir = repo / plugin_id
    plugin_dir.mkdir(parents=True)
    manifest = {
        "id": plugin_id,
        "name": "Demo",
        "version": version,
        "type": "service",
        "api_version": CURRENT_PLUGIN_API_VERSION,
        **extra,
    }
    if calvin is not None:
        manifest["requirements"] = {"calvin": calvin}
    (plugin_dir / "plugin.json").write_text(json.dumps(manifest))
    (plugin_dir / "plugin.py").write_text(f"VERSION = {version!r}\n")
    return repo


def tree(path):
    return sorted(str(p.relative_to(path)) for p in path.rglob("*"))


@pytest.mark.unit
@pytest.mark.parametrize(
    ("running", "requires", "met"),
    [
        ("0.1.0-rc.3", None, True),
        ("0.1.0-rc.3", ">=0.1.0-rc.4", False),
        ("0.1.0-rc.4", ">=0.1.0-rc.4", True),
        ("0.1.0-rc.10", ">=0.1.0-rc.4", True),
        ("0.1.0", ">=0.1.0-rc.10", True),
        ("0.1.1-rc.1", ">=0.1.0", True),
        ("0.2.0-rc.1", ">=0.1.0", True),
        ("0.1.0-rc.10", ">=0.1.0", False),
        ("0.3.9", ">=0.2.0, <0.4.0", True),
        ("0.4.0", ">=0.2.0, <0.4.0", False),
        ("0.1.0", "==0.1.0", False),
        ("0.1.0", "~=0.1", False),
        ("0.1.0", "^0.1.0", False),
        ("0.1.0", ">=banana", False),
        ("0.1.0", "0.1.0", False),
        ("0.1.0", "", False),
        ("0.1.0", 4, False),
    ],
)
def test_specifier_table(release_build, monkeypatch, running, requires, met):
    monkeypatch.setenv("CALVIN_VERSION", running)
    assert compat.check_requirement(requires).met is met


@pytest.mark.unit
def test_update_helps_only_when_a_lower_bound_is_unmet(release_build):
    assert compat.check_requirement(">=0.2.0").update_helps is True
    assert compat.check_requirement("<0.1.0-rc.2").update_helps is False
    assert compat.check_requirement("==1").update_helps is False


@pytest.mark.unit
def test_unreadable_requirement_says_so(release_build):
    assert compat.check_requirement("~=1.0").readable is False


@pytest.mark.unit
def test_develop_image_meets_every_requirement(release_build, monkeypatch):
    monkeypatch.setenv("CALVIN_CHANNEL", "develop")
    compat.is_release_build.cache_clear()
    assert compat.get_channel() == "development"
    assert compat.check_requirement(">=99.0.0").met is True


@pytest.mark.unit
@pytest.mark.parametrize(("tags", "channel"), [("v{v}\n", "release"), ("", "development")])
def test_checkout_is_a_release_only_on_its_own_tag(release_build, monkeypatch, tags, channel):
    from app import __version__

    monkeypatch.delenv("CALVIN_VERSION")
    compat.is_release_build.cache_clear()

    def fake_run(cmd, **kwargs):
        return subprocess.CompletedProcess(cmd, 0, stdout=tags.format(v=__version__), stderr="")

    monkeypatch.setattr(compat.subprocess, "run", fake_run)
    assert compat.get_channel() == channel


@pytest.mark.unit
def test_install_refused_with_nothing_on_disk(release_build, installer, tmp_path):
    repo = make_repo(tmp_path, calvin=">=0.1.0-rc.4", dependencies={"packages": ["nope"]})
    installer._install_pip_requirements = lambda manifest: pytest.fail("pip ran")

    with pytest.raises(compat.PluginNeedsNewerCalvinError) as refused:
        installer.install_plugin_from_repo(repo, "demo")

    assert refused.value.requires == ">=0.1.0-rc.4"
    assert refused.value.running == "0.1.0-rc.3"
    assert tree(installer.plugins_dir) == []


@pytest.mark.unit
def test_forced_reinstall_that_is_refused_keeps_the_old_copy(release_build, installer, tmp_path):
    installer.install_plugin_from_repo(make_repo(tmp_path, "old"), "demo")
    before = tree(installer.plugins_dir)
    newer = make_repo(tmp_path, "new", version="2.0.0", calvin=">=0.1.0-rc.4")

    with pytest.raises(compat.PluginNeedsNewerCalvinError):
        installer.install_plugin_from_repo(newer, "demo", force=True)

    assert tree(installer.plugins_dir) == before
    assert installer.get_plugin_manifest("demo")["version"] == "1.0.0"


@pytest.mark.unit
def test_forced_reinstall_whose_pip_fails_keeps_the_old_copy(installer, tmp_path):
    installer.install_plugin_from_repo(make_repo(tmp_path, "old"), "demo")
    before = tree(installer.plugins_dir)

    def boom(manifest):
        raise ValueError("pip install failed")

    installer._install_pip_requirements = boom
    with pytest.raises(ValueError, match="pip install failed"):
        installer.install_plugin_from_repo(
            make_repo(tmp_path, "new", version="2.0.0"), "demo", force=True
        )

    assert tree(installer.plugins_dir) == before
    assert (installer.plugins_dir / "demo" / "plugin.py").read_text() == "VERSION = '1.0.0'\n"


@pytest.mark.unit
def test_rollback_restores_the_replaced_copy_and_only_new_packages_go(installer, tmp_path):
    removed = []
    installer._install_pip_requirements = lambda m: list(m["dependencies"]["packages"])
    installer._uninstall_pip_requirements = removed.extend
    old = make_repo(tmp_path, "old", dependencies={"packages": ["kept>=1"]})
    new = make_repo(
        tmp_path, "new", version="2.0.0", dependencies={"packages": ["kept>=2", "added"]}
    )
    installer.install_plugin_from_repo(old, "demo")
    installer.install_plugin_from_repo(new, "demo", force=True)

    installer.rollback_install("demo")

    assert installer.get_plugin_manifest("demo")["version"] == "1.0.0"
    assert removed == ["added"]
    assert [p["id"] for p in installer.get_installed_plugins()] == ["demo"]


@pytest.mark.unit
def test_finish_drops_the_replaced_copy_and_the_packages_it_no_longer_needs(installer, tmp_path):
    removed = []
    installer._install_pip_requirements = lambda m: list(m["dependencies"]["packages"])
    installer._uninstall_pip_requirements = removed.extend
    installer.install_plugin_from_repo(
        make_repo(tmp_path, "old", dependencies={"packages": ["gone", "kept"]}), "demo"
    )
    installer.install_plugin_from_repo(
        make_repo(tmp_path, "new", version="2.0.0", dependencies={"packages": ["kept"]}),
        "demo",
        force=True,
    )

    installer.finish_install("demo")

    assert removed == ["gone"]
    assert tree(installer.plugins_dir) == [
        "demo",
        "demo/plugin.json",
        "demo/plugin.py",
    ]


@pytest.mark.unit
def test_an_interrupted_reinstall_is_undone_at_start(installer, tmp_path):
    installer.install_plugin_from_repo(make_repo(tmp_path, "old"), "demo")
    installer.install_plugin_from_repo(
        make_repo(tmp_path, "new", version="2.0.0"), "demo", force=True
    )

    installer.recover_interrupted_reinstalls()

    assert installer.get_plugin_manifest("demo")["version"] == "1.0.0"


@pytest.mark.unit
def test_enumerate_flags_each_entry(release_build, installer, tmp_path):
    repo = make_repo(tmp_path, plugin_id="needs", calvin=">=0.1.0-rc.4")
    make_repo(tmp_path, plugin_id="fine")

    entries = {e["id"]: e for e in installer.enumerate_plugins_from_repo(repo)["plugins"]}

    assert entries["needs"]["requires_calvin"] == ">=0.1.0-rc.4"
    assert entries["needs"]["compatible"] is False
    assert entries["needs"]["calvin_update_helps"] is True
    assert entries["fine"]["requires_calvin"] is None
    assert entries["fine"]["compatible"] is True


@pytest.mark.unit
def test_loader_does_not_import_a_plugin_that_needs_a_newer_calvin(
    release_build, installer, tmp_path, monkeypatch
):
    plugin_dir = installer.plugins_dir / "demo"
    plugin_dir.mkdir()
    (plugin_dir / "plugin.json").write_text(
        json.dumps(
            {
                "id": "demo",
                "name": "Demo",
                "version": "2.0.0",
                "type": "service",
                "api_version": CURRENT_PLUGIN_API_VERSION,
                "requirements": {"calvin": ">=0.1.0-rc.4"},
            }
        )
    )
    (plugin_dir / "plugin.py").write_text("raise AssertionError('imported')\n")
    monkeypatch.setattr("app.plugins.loader.plugin_installer", installer)
    loader = PluginLoader()

    loader.load_installed_plugins()

    assert loader.get_needs_calvin("demo") == ">=0.1.0-rc.4"
    assert loader.get_load_error("demo") == "needs_calvin: >=0.1.0-rc.4"
    assert tree(installer.plugins_dir) == ["demo", "demo/plugin.json", "demo/plugin.py"]


@pytest.fixture
def fake_pip(installer, tmp_path, monkeypatch):
    """A package target on disk, and a pip that writes and removes dist-info in it."""
    target = tmp_path / "site-packages"
    target.mkdir()
    for module in ("app.services.plugin_installer", "app.services.plugin_packages"):
        monkeypatch.setattr(f"{module}.plugin_packages_dir", lambda *a, **k: target)

    def dist_infos(name):
        # Wheels write underscored dist-info dirs; callers pass canonical names.
        return [
            old
            for old in target.glob("*.dist-info")
            if canonicalize_name(old.name.removesuffix(".dist-info").rsplit("-", 1)[0])
            == canonicalize_name(name)
        ]

    def put(name, version, requires=()):
        for old in dist_infos(name):
            shutil.rmtree(old)
        info = target / f"{name}-{version}.dist-info"
        info.mkdir()
        lines = [f"Name: {name}", f"Version: {version}", *(f"Requires-Dist: {r}" for r in requires)]
        (info / "METADATA").write_text("\n".join(lines) + "\n")

    def run(cmd, **kwargs):
        if "uninstall" in cmd:
            for arg in cmd[cmd.index("uninstall") + 1 :]:
                if arg.startswith(("-", "/")):
                    continue
                for old in dist_infos(arg):
                    shutil.rmtree(old)
            return subprocess.CompletedProcess(cmd, 0, "", "")
        # "with-extra" pulls in a transitive package no plugin declares.
        if "with-extra" in cmd:
            put("with_extra", "1.0")
            put("transitive", "3.0")
        # "other-dep" (another plugin's) depends on "other-sub".
        if "other-dep" in cmd:
            put("other_dep", "1.0", requires=["other-sub>=1"])
            put("other_sub", "1.0")
        # "shared<2" resolves to 1.5, "shared>=2" to 2.0, "name==x" to x.
        for arg in cmd:
            if arg.startswith("shared"):
                put("shared", arg.split("==")[1] if "==" in arg else "1.5" if "<" in arg else "2.0")
            if arg == "broken":
                return subprocess.CompletedProcess(cmd, 1, "", "no such package")
        return subprocess.CompletedProcess(cmd, 0, "", "")

    monkeypatch.setattr("app.services.plugin_installer.subprocess.run", run)
    return lambda: sorted(p.name for p in target.glob("*.dist-info"))


def reinstall_with_upgrade(installer, tmp_path, *extra):
    old = make_repo(tmp_path, "old", dependencies={"packages": ["shared<2"]})
    new = make_repo(
        tmp_path, "new", version="2.0.0", dependencies={"packages": ["shared>=2", *extra]}
    )
    installer.install_plugin_from_repo(old, "demo")
    installer.install_plugin_from_repo(new, "demo", force=True)


@pytest.mark.unit
@pytest.mark.parametrize("undo", ["rollback_install", "recover_interrupted_reinstalls"])
def test_undoing_a_reinstall_restores_the_old_package_versions(installer, tmp_path, fake_pip, undo):
    reinstall_with_upgrade(installer, tmp_path)
    assert fake_pip() == ["shared-2.0.dist-info"]

    getattr(installer, undo)(*(["demo"] if undo == "rollback_install" else []))

    assert fake_pip() == ["shared-1.5.dist-info"]
    assert tree(installer.plugins_dir) == ["demo", "demo/plugin.json", "demo/plugin.py"]


@pytest.mark.unit
def test_a_reinstall_whose_pip_fails_midway_restores_the_old_versions(
    installer, tmp_path, fake_pip
):
    with pytest.raises(ValueError, match="no such package"):
        reinstall_with_upgrade(installer, tmp_path, "broken")

    assert fake_pip() == ["shared-1.5.dist-info"]
    assert tree(installer.plugins_dir) == ["demo", "demo/plugin.json", "demo/plugin.py"]


@pytest.mark.unit
def test_undoing_a_reinstall_removes_transitive_packages_it_added(installer, tmp_path, fake_pip):
    reinstall_with_upgrade(installer, tmp_path, "with-extra")
    assert fake_pip() == [
        "shared-2.0.dist-info",
        "transitive-3.0.dist-info",
        "with_extra-1.0.dist-info",
    ]

    installer.rollback_install("demo")

    assert fake_pip() == ["shared-1.5.dist-info"]


@pytest.mark.unit
def test_undoing_a_reinstall_keeps_packages_a_plugin_installed_meanwhile_needs(
    installer, tmp_path, fake_pip
):
    reinstall_with_upgrade(installer, tmp_path, "with-extra")
    # The install lock is released between the reinstall and its rollback, so
    # another plugin can land in that gap and add packages to the shared target.
    other = make_repo(
        tmp_path, "other", plugin_id="other-plugin", dependencies={"packages": ["other-dep"]}
    )
    installer.install_plugin_from_repo(other, "other-plugin")

    installer.rollback_install("demo")

    assert fake_pip() == [
        "other_dep-1.0.dist-info",
        "other_sub-1.0.dist-info",
        "shared-1.5.dist-info",
    ]
