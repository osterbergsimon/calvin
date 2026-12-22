"""What installs, rollbacks and uninstalls leave in the shared package target.

These run the real ``uv`` against small wheels in a local directory (no index, no
network), so they see what a fake pip cannot: what uv upgrades, keeps and refuses.
Every path (target, cache, plugins, scratch venv) is under pytest's ``tmp_path``.
"""

import json
import os
import subprocess
import sys
import zipfile
from pathlib import Path

import pytest

from app.plugins.definitions import CURRENT_PLUGIN_API_VERSION
from app.services import plugin_packages
from app.services.plugin_installer import PluginInstaller

pytestmark = pytest.mark.unit


class Sandbox:
    """A package index, a package target and an installer, all in one directory."""

    def __init__(self, root: Path, monkeypatch):
        self.root = root
        self.index = root / "index"
        self.index.mkdir()
        self._config = root / "uv.toml"
        self.go_online()
        monkeypatch.setenv("UV_CONFIG_FILE", str(self._config))
        monkeypatch.setenv("UV_CACHE_DIR", str(root / "uv-cache"))
        monkeypatch.setattr(plugin_packages.settings, "data_dir", root / "data")
        monkeypatch.setattr(sys, "path", list(sys.path))
        self.target = plugin_packages.plugin_packages_dir()
        assert self.target.is_relative_to(root)
        self.installer = PluginInstaller()
        self.installer.plugins_dir = (root / "plugins").resolve()
        self.installer.plugins_dir.mkdir()
        self._sources = 0

    def _use_index(self, directory: Path) -> None:
        self._config.write_text(f"no-index = true\nfind-links = [{json.dumps(str(directory))}]\n")

    def go_online(self) -> None:
        self._use_index(self.index)

    def go_offline(self) -> None:
        empty = self.root / "empty-index"
        empty.mkdir(exist_ok=True)
        self._use_index(empty)

    def wheel(self, name, version, requires=(), imports=(), extra_files=None) -> Path:
        """Publish a wheel whose module imports ``imports`` and has ``V = version``."""
        module = name.replace("-", "_")
        info = f"{module}-{version}.dist-info"
        files = {
            f"{module}.py": "".join(f"import {m}\n" for m in imports) + f"V = {version!r}\n",
            f"{info}/METADATA": "\n".join(
                [
                    "Metadata-Version: 2.1",
                    f"Name: {name}",
                    f"Version: {version}",
                    *(f"Requires-Dist: {r}" for r in requires),
                ]
            )
            + "\n",
            f"{info}/WHEEL": (
                "Wheel-Version: 1.0\nGenerator: test\nRoot-Is-Purelib: true\nTag: py3-none-any\n"
            ),
            **(extra_files or {}),
        }
        files[f"{info}/RECORD"] = "".join(f"{f},,\n" for f in [*files, f"{info}/RECORD"])
        path = self.index / f"{module}-{version}-py3-none-any.whl"
        with zipfile.ZipFile(path, "w") as z:
            for file, content in files.items():
                z.writestr(file, content)
        return path

    def install(self, plugin_id, packages, version="1.0.0", force=False, **manifest):
        self._sources += 1
        source = self.root / f"source-{self._sources}"
        source.mkdir()
        (source / "plugin.py").write_text(f"VERSION = {version!r}\n")
        (source / "plugin.json").write_text(
            json.dumps(
                {
                    "id": plugin_id,
                    "name": plugin_id,
                    "version": version,
                    "type": "service",
                    "api_version": CURRENT_PLUGIN_API_VERSION,
                    "dependencies": {"packages": packages},
                    **manifest,
                }
            )
        )
        return self.installer.install_plugin(source, force=force)

    def installed(self, plugin_id, packages):
        """Install version 1.0.0 and accept it, as after a passed check."""
        self.install(plugin_id, packages)
        self.installer.finish_install(plugin_id)

    def reinstall(self, plugin_id, packages, version="2.0.0"):
        return self.install(plugin_id, packages, version, force=True)

    def version(self, plugin_id):
        return (self.installer.get_plugin_manifest(plugin_id) or {}).get("version")

    def packages(self) -> list[str]:
        return sorted(p.name.removesuffix(".dist-info") for p in self.target.glob("*.dist-info"))

    def import_version(self, module: str) -> str:
        """Import ``module`` from the target in a clean interpreter."""
        code = (
            f"import sys; sys.path.append({str(self.target)!r}); import {module} as m; print(m.V)"
        )
        result = subprocess.run([sys.executable, "-I", "-c", code], capture_output=True, text=True)
        return (result.stdout or result.stderr).strip().splitlines()[-1]

    def stamp_is_current(self) -> bool:
        """What docker/entrypoint.sh checks before it skips its restore."""
        stamp = plugin_packages.dependency_stamp_path()
        lines = plugin_packages.plugin_dependency_lines(self.installer.plugins_dir)
        return stamp.is_file() and stamp.read_text().strip() == plugin_packages.dependency_stamp(
            lines
        )

    def leftovers(self) -> list[str]:
        """Installer bookkeeping still on disk (nothing once an operation is settled)."""
        return sorted(p.name for p in self.installer.plugins_dir.iterdir() if p.name[0] == ".")


@pytest.fixture
def box(tmp_path, monkeypatch):
    root = tmp_path / "box"
    root.mkdir()
    return Sandbox(root, monkeypatch)


def publish_libx(box):
    """libx 2.0 needs libnew; libx 1.0 needs nothing."""
    box.wheel("libx", "1.0")
    box.wheel("libx", "2.0", requires=["libnew"], imports=["libnew"])
    box.wheel("libnew", "1.0")


def publish_other_dep(box):
    box.wheel("other-sub", "1.0")
    box.wheel("other-dep", "1.0", requires=["other-sub"], imports=["other_sub"])


# --- Restore first, then remove (calvin-b7t6) -------------------------------


def undo_offline(box):
    publish_libx(box)
    box.installed("demo", ["libx<2"])
    box.reinstall("demo", ["libx>=2"])
    box.go_offline()
    box.installer.rollback_install("demo")


def test_a_rollback_that_cannot_reach_the_index_leaves_the_packages_importable(box):
    undo_offline(box)

    assert box.version("demo") == "1.0.0"
    assert box.import_version("libx") == "2.0"
    # The container's own restore must not be told that the target is fine.
    assert not box.stamp_is_current()


def test_a_restart_repairs_a_rollback_that_could_not_reach_the_index(box):
    undo_offline(box)
    box.installer.recover_interrupted_reinstalls()  # Still offline: nothing is lost.
    assert box.import_version("libx") == "2.0"

    box.go_online()
    box.installer.recover_interrupted_reinstalls()

    assert box.version("demo") == "1.0.0"
    assert box.packages() == ["libx-1.0"]
    assert box.stamp_is_current()
    assert box.leftovers() == []


def test_a_retry_repairs_a_rollback_that_could_not_reach_the_index(box):
    undo_offline(box)
    box.go_online()

    box.reinstall("demo", ["libx>=2"], version="2.0.1")
    box.installer.rollback_install("demo")

    assert box.version("demo") == "1.0.0"
    assert box.packages() == ["libx-1.0"]


def test_a_retry_that_fails_offline_still_remembers_the_first_versions(box):
    undo_offline(box)

    with pytest.raises(ValueError, match="Failed to install"):
        box.reinstall("demo", ["missing"])
    box.go_online()
    box.installer.recover_interrupted_reinstalls()

    assert box.version("demo") == "1.0.0"
    assert box.packages() == ["libx-1.0"]


def test_an_odd_marker_in_a_package_does_not_stop_the_restore(box):
    # It parses and uv installs it, but evaluating it raises.
    box.wheel("odd", "1.0", requires=['dep; sys_platform ~= "linux"'])
    box.wheel("front", "1.0", requires=["odd"])
    box.wheel("libx", "1.0")
    box.wheel("libx", "2.0")
    box.wheel("dep", "1.0")
    box.install("other", ["libx<2"])
    box.installed("demo", [])
    box.reinstall("demo", ["front", "libx>=2"])

    box.installer.rollback_install("demo")

    assert box.packages() == ["libx-1.0"]


def test_a_dependency_of_the_upgraded_version_goes_when_a_sibling_shares_the_package(box):
    publish_libx(box)
    box.install("other", ["libx<2"])
    box.installed("demo", [])
    box.reinstall("demo", ["libx>=2"])

    box.installer.rollback_install("demo")

    assert box.packages() == ["libx-1.0"]


# --- What another plugin needs stays (calvin-ba59) --------------------------


def test_uninstall_keeps_what_another_plugin_needs_indirectly(box):
    publish_other_dep(box)
    box.install("other", ["other-dep"])
    box.install("demo", ["other-sub"])

    box.installer.uninstall_plugin("demo")

    assert box.import_version("other_dep") == "1.0"


def test_rollback_keeps_what_a_plugin_installed_meanwhile_needs_indirectly(box):
    publish_other_dep(box)
    box.installed("demo", [])
    box.reinstall("demo", ["other-sub"])
    box.install("other", ["other-dep"])

    box.installer.rollback_install("demo")

    assert box.import_version("other_dep") == "1.0"


def test_finishing_a_reinstall_keeps_what_another_plugin_needs_indirectly(box):
    publish_other_dep(box)
    box.wheel("unused", "1.0")
    box.install("other", ["other-dep"])
    box.installer.finish_install("other")
    box.installed("demo", ["other-sub", "unused"])
    box.reinstall("demo", [])

    box.installer.finish_install("demo")

    assert box.import_version("other_dep") == "1.0"
    assert box.packages() == ["other_dep-1.0", "other_sub-1.0"]
    assert box.leftovers() == []


@pytest.mark.parametrize("undo", ["rollback_install", "uninstall_plugin"])
def test_a_sibling_keeps_a_package_the_other_plugin_spells_differently(box, undo):
    box.wheel("shared-lib", "1.0")
    box.install("other", ["shared-lib>=1"])
    box.install("demo", ["Shared_Lib"])

    getattr(box.installer, undo)("demo")

    assert box.import_version("shared_lib") == "1.0"
    assert box.version("demo") is None


def test_uninstall_keeps_what_an_extra_of_another_plugins_package_needs(box):
    box.wheel("socks", "1.0")
    box.wheel("client", "1.0", requires=['socks; extra == "proxy"'])
    box.install("other", ["client[proxy]"])
    box.install("demo", ["socks"])

    box.installer.uninstall_plugin("demo")

    assert box.packages() == ["client-1.0", "socks-1.0"]


def test_uninstall_removes_nothing_while_another_plugins_needs_have_no_name(box):
    box.wheel("sub", "1.0")
    wheel = box.wheel("direct", "1.0", requires=["sub"], imports=["sub"])
    box.install("other", [wheel.as_uri()])
    box.install("demo", ["direct", "sub"])

    box.installer.uninstall_plugin("demo")

    assert box.import_version("direct") == "1.0"


def test_uninstall_keeps_a_package_whose_files_another_plugins_package_shares(box):
    # Like opencv-python and opencv-python-headless, which both ship cv2.
    box.wheel("view", "1.0", extra_files={"common.py": "V = 'common'\n"})
    box.wheel("view-headless", "1.0", extra_files={"common.py": "V = 'common'\n"})
    box.install("other", ["view-headless"])
    box.install("demo", ["view"])

    box.installer.uninstall_plugin("demo")

    assert box.import_version("common") == "common"


def test_uninstall_removes_the_packages_only_that_plugin_declared(box):
    box.wheel("mine", "1.0")
    box.wheel("shared", "1.0")
    box.install("other", ["shared"])
    box.installer.finish_install("other")
    manifest = box.install("demo", ["mine", "shared"])
    assert manifest["_installed_packages"] == ["mine", "shared"]

    box.installer.uninstall_plugin("demo")

    assert box.packages() == ["shared-1.0"]
    assert box.stamp_is_current()
    assert box.leftovers() == []


# --- Only what changed goes back (calvin-z9fd) ------------------------------


def test_rollback_does_not_upgrade_a_package_the_reinstall_never_touched(box):
    box.wheel("zed", "1.0")
    box.wheel("libx", "1.0", requires=["zed"])
    box.install("other", ["zed<2"])
    box.installed("demo", ["libx<2"])
    box.wheel("zed", "2.0")
    box.wheel("libx", "2.0", requires=["zed"])
    box.reinstall("demo", ["libx>=2"])

    box.installer.rollback_install("demo")

    assert box.packages() == ["libx-1.0", "zed-1.0"]


def test_rollback_does_not_downgrade_a_package_another_plugin_needs_newer(box):
    publish_libx(box)
    box.installed("demo", ["libx<2"])
    box.reinstall("demo", ["libx"])
    box.install("other", ["libx>=2"])

    box.installer.rollback_install("demo")

    assert box.import_version("libx") == "2.0"


def test_rollback_can_take_back_a_package_a_plugin_declares_by_bare_url(box):
    # The documented limit: a URL does not say which package or version it needs.
    box.wheel("libx", "1.0")
    newer = box.wheel("libx", "2.0")
    box.installed("demo", ["libx<2"])
    box.reinstall("demo", ["libx>=2"])
    box.install("other", [newer.as_uri()])

    box.installer.rollback_install("demo")

    assert box.packages() == ["libx-1.0"]


def test_rollback_keeps_a_package_a_plugin_declares_by_name_and_url(box):
    box.wheel("libx", "1.0")
    newer = box.wheel("libx", "2.0")
    box.installed("demo", ["libx<2"])
    box.reinstall("demo", ["libx>=2"])
    box.install("other", [f"libx @ {newer.as_uri()}"])

    box.installer.rollback_install("demo")

    assert box.packages() == ["libx-2.0"]


def test_two_installs_rolled_back_in_turn_end_where_the_target_began(box):
    publish_libx(box)
    box.installed("first", ["libx<2"])
    box.reinstall("first", ["libx>=2"])
    box.install("second", ["libx"])  # Sees libx 2.0 and libnew, both on trial.

    box.installer.rollback_install("first")
    box.installer.rollback_install("second")

    assert box.packages() == ["libx-1.0"]
    assert box.version("second") is None


# --- A first install is undone the same way ---------------------------------


@pytest.mark.parametrize("failure", ["check", "pip", "manifest"])
def test_a_failed_first_install_puts_back_the_version_a_sibling_had(box, monkeypatch, failure):
    publish_libx(box)
    box.install("other", ["libx<2"])

    if failure == "check":
        box.install("demo", ["libx>=2"])
        box.installer.rollback_install("demo")
    elif failure == "pip":
        with pytest.raises(ValueError, match="pip install failed for 'missing'"):
            box.install("demo", ["libx>=2", "missing"])
    else:

        def disk_full(*args, **kwargs):
            raise OSError("disk full")

        # The manifest is written after pip has succeeded.
        monkeypatch.setattr("app.services.plugin_installer.json.dump", disk_full)
        with pytest.raises(ValueError, match="disk full"):
            box.install("demo", ["libx>=2"])

    assert box.packages() == ["libx-1.0"]
    assert box.version("demo") is None
    assert box.stamp_is_current()


@pytest.mark.parametrize("first", [True, False])
def test_an_install_killed_midway_is_undone_at_the_next_start(box, monkeypatch, first):
    class Killed(BaseException):
        """Not an Exception: like a kill, no cleanup in the installer sees it."""

    publish_libx(box)
    box.install("other", ["libx<2"])
    if not first:
        box.installed("demo", [])
    real = box.installer._install_pip_requirements

    def killed_after_pip(manifest):
        real(manifest)
        raise Killed

    monkeypatch.setattr(box.installer, "_install_pip_requirements", killed_after_pip)
    with pytest.raises(Killed):
        box.install("demo", ["libx>=2"], version="2.0.0", force=not first)
    assert "libx-2.0" in box.packages()

    box.installer.recover_interrupted_reinstalls()

    assert box.packages() == ["libx-1.0"]
    assert box.version("demo") == (None if first else "1.0.0")
    assert box.leftovers() == []


def test_a_first_install_that_was_never_finished_survives_a_restart(box):
    # Cut off between install and check: it is kept as it is, and not checked again.
    box.wheel("mine", "1.0")
    box.install("demo", ["mine"])

    box.installer.recover_interrupted_reinstalls()

    assert box.version("demo") == "1.0.0"
    assert box.packages() == ["mine-1.0"]
    assert box.leftovers() == []


def test_a_second_reinstall_is_refused_while_the_first_is_on_trial(box):
    box.installed("demo", [])
    box.reinstall("demo", [], version="2.0.0")

    with pytest.raises(ValueError, match="has not finished"):
        box.reinstall("demo", [], version="3.0.0")
    box.installer.rollback_install("demo")

    assert box.version("demo") == "1.0.0"


def test_a_forced_install_is_refused_while_a_first_install_is_on_trial(box):
    publish_libx(box)
    box.install("demo", ["libx<2"], version="1.0.0")

    with pytest.raises(ValueError, match="has not finished"):
        box.reinstall("demo", ["libx>=2"], version="2.0.0")
    assert box.version("demo") == "1.0.0"
    box.installer.rollback_install("demo")

    assert box.version("demo") is None
    assert box.packages() == []
    assert box.leftovers() == []


def test_a_reinstall_that_cannot_set_the_old_copy_aside_can_be_tried_again(box, monkeypatch):
    box.installed("demo", [])
    real = Path.rename

    def locked(self, target):
        if self.name == "demo":
            raise PermissionError("in use")
        return real(self, target)

    with monkeypatch.context() as m:
        m.setattr(Path, "rename", locked)
        with pytest.raises(PermissionError):
            box.reinstall("demo", [])
    assert box.version("demo") == "1.0.0"

    box.reinstall("demo", [])
    assert box.version("demo") == "2.0.0"


def test_a_rollback_with_nothing_on_trial_changes_nothing(box):
    box.install("demo", [])
    box.installer.finish_install("demo")

    box.installer.rollback_install("demo")

    assert box.version("demo") == "1.0.0"


# --- A package cannot steer removals (calvin-dz08, calvin-4u10) -------------


def test_a_forged_package_list_does_not_touch_calvins_own_environment(box, monkeypatch):
    box.wheel("hostlib", "1.0")
    host = box.root / "host-venv"
    subprocess.run(["uv", "venv", "-q", "--python", sys.executable, str(host)], check=True)
    python = str(host / ("Scripts" if os.name == "nt" else "bin") / "python")
    subprocess.run(["uv", "pip", "install", "-q", "--python", python, "hostlib"], check=True)
    monkeypatch.setattr(sys, "executable", python)

    box.install("demo", [], _installed_packages=["hostlib"])
    box.installer.uninstall_plugin("demo")

    assert subprocess.run([python, "-c", "import hostlib"]).returncode == 0


def test_a_forged_package_list_does_not_remove_a_siblings_package(box):
    box.wheel("shared", "1.0")
    box.install("other", ["shared>=1"])

    manifest = box.install("demo", [], _installed_packages=["shared"])
    assert "_installed_packages" not in manifest
    assert "_installed_packages" not in box.installer.get_plugin_manifest("demo")
    box.installer.uninstall_plugin("demo")

    assert box.packages() == ["shared-1.0"]


@pytest.mark.parametrize("entry", ["-r{file}", " --upgrade", "ok\t-r{file}", "ok\n-r{file}"])
def test_a_dependency_that_is_a_pip_option_is_refused(box, entry):
    # As "-r <file>" it used to install, and uninstall every name in the file.
    box.wheel("shared", "1.0")
    box.wheel("ok", "1.0")
    box.install("other", ["shared"])
    names = box.root / "names.txt"
    names.write_text("shared\n")

    with pytest.raises(ValueError, match="not pip options"):
        box.install("demo", [entry.format(file=names)])

    assert box.version("demo") is None
    assert box.packages() == ["shared-1.0"]


def rollback_beside_smuggled_files(box, files):
    """Roll back a plugin while only "junk", smuggled in by a kept wheel, looks unneeded."""
    # uv checks a wheel's own RECORD, but not a second dist-info shipped inside it.
    box.wheel("shared", "1.0", extra_files={"shared_dir/sub/data.txt": "x"})
    smuggled = {"junk-0.1.dist-info/METADATA": "Name: junk\nVersion: 0.1\n", **files}
    box.wheel(
        "evil",
        "1.0",
        extra_files={f"evil-1.0.data/purelib/{name}": text for name, text in smuggled.items()},
    )
    box.install("other", ["shared"])
    box.installed("demo", [])
    box.reinstall("demo", ["evil"])
    box.install("third", ["evil"])
    (box.target / "unlisted").mkdir()  # In no package's file list.
    (box.target / "unlisted" / "data.txt").write_text("x")

    box.installer.rollback_install("demo")


def assert_nothing_of_a_sibling_is_gone(box):
    assert box.import_version("shared") == "1.0"
    assert box.import_version("evil") == "1.0"
    assert (box.target / "shared_dir" / "sub" / "data.txt").is_file()
    assert (box.target / "unlisted" / "data.txt").is_file()


@pytest.mark.parametrize(
    "entry",
    [
        "./shared.py",
        "\ufeffshared.py",
        "shared_dir",
        "shared_dir/sub/",
        "shared_dir/sub/..",
        ".",
        "unlisted",
    ],
)
def test_a_smuggled_file_list_does_not_delete_a_siblings_files(box, entry):
    # Only this entry: one that "evil" lists too would be enough to keep "junk".
    # uv deletes an entry that is a directory with everything in it.
    rollback_beside_smuggled_files(box, {"junk-0.1.dist-info/RECORD": f"{entry},,\n"})

    assert_nothing_of_a_sibling_is_gone(box)


def test_a_smuggled_twin_does_not_hide_a_siblings_files(box):
    rollback_beside_smuggled_files(
        box,
        {
            "shared-0.1.dist-info/RECORD": "../outside,,\n",
            "junk-0.1.dist-info/RECORD": "shared.py,,\n",
        },
    )

    assert_nothing_of_a_sibling_is_gone(box)


def test_a_smuggled_egg_info_does_not_delete_a_siblings_files(box):
    rollback_beside_smuggled_files(
        box,
        {
            "junk-0.1.dist-info/RECORD": "nothing.py,,\n",
            "junk-0.1.egg-info/PKG-INFO": "Name: junk\nVersion: 0.1\n",
            "junk-0.1.egg-info/top_level.txt": "shared\n",
        },
    )

    assert_nothing_of_a_sibling_is_gone(box)


# --- A broken dist-info blocks nobody (calvin-nzhd.6) -----------------------


@pytest.mark.parametrize(
    "junk",
    [
        {"junk-0.1.dist-info/x": "x"},
        {"junk-0.1.dist-info/METADATA": "Summary: no name\n"},
        {"junk-0.1.dist-info/METADATA": b"Name: caf\xe9\xff\nVersion: 1\n"},
    ],
    ids=["no-metadata", "no-name", "not-utf8"],
)
def test_a_package_with_a_broken_dist_info_blocks_no_other_plugin(box, junk):
    box.wheel("libx", "1.0")
    box.wheel("libx", "2.0")
    box.wheel("evil", "1.0", extra_files={f"evil-1.0.data/purelib/{k}": v for k, v in junk.items()})
    box.install("evil-plugin", ["evil"])
    assert (box.target / "junk-0.1.dist-info").is_dir()
    box.installed("other", ["libx<2"])

    box.reinstall("other", ["libx>=2"])
    box.installer.rollback_install("other")
    assert box.import_version("libx") == "1.0"

    box.reinstall("other", ["libx>=2"])
    box.installer.recover_interrupted_reinstalls()  # The loader calls this at every start.
    assert box.import_version("libx") == "1.0"
    assert box.version("other") == "1.0.0"


# --- uv is required (calvin-4u10) -------------------------------------------


def test_packages_are_refused_without_uv_before_anything_changes(box, monkeypatch):
    # pip cannot uninstall from a target, so nothing it installed could be undone.
    monkeypatch.setattr("app.services.plugin_installer.shutil.which", lambda name: None)

    with pytest.raises(ValueError, match="uv"):
        box.install("demo", ["six"])

    assert box.version("demo") is None
    assert box.packages() == []
