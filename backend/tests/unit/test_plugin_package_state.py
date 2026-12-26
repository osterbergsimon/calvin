"""What installs, rollbacks and uninstalls leave in the shared package target.

These run the real ``uv`` against small wheels in a local directory (no index, no
network), so they see what a fake pip cannot: what uv upgrades, keeps and refuses.
Every path (target, cache, plugins, scratch venv) is under pytest's ``tmp_path``.
"""

import json
import os
import shutil
import subprocess
import sys
import zipfile
from pathlib import Path

import pytest
from loguru import logger

from app.plugins.definitions import CURRENT_PLUGIN_API_VERSION
from app.services import plugin_package_state, plugin_packages
from app.services.plugin_installer import PluginInstaller
from app.services.plugin_package_state import read_target, set_aside_metadata

pytestmark = pytest.mark.unit

ENTRYPOINT = Path(__file__).parents[3] / "docker" / "entrypoint.sh"
runs_the_entrypoint = pytest.mark.skipif(sys.platform == "win32", reason="a shell script")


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

    def wheel(self, name, version, requires=(), imports=(), extra_files=None, folders=()) -> Path:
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
            for folder in folders:
                z.writestr(zipfile.ZipInfo(f"{folder}/"), "")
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

    def put(self, files, listed_by=None) -> None:
        """Write ``files`` into the target, named in the RECORD of ``listed_by`` if given."""
        for name, content in files.items():
            path = self.target / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(content if isinstance(content, bytes) else content.encode())
        if listed_by:
            with (self.target / f"{listed_by}.dist-info" / "RECORD").open("a") as record:
                record.writelines(f"{name},,\n" for name in files)

    def set_aside(self) -> list[str]:
        """The metadata Calvin moved out of the target."""
        return sorted(p.name for p in (self.target.parent / "set-aside").glob("*/*"))

    def packages(self) -> list[str]:
        return sorted(p.name.removesuffix(".dist-info") for p in self.target.glob("*.dist-info"))

    def import_version(self, module: str) -> str:
        """Import ``module`` from the target in a clean interpreter."""
        code = (
            f"import sys; sys.path.append({str(self.target)!r}); import {module} as m; print(m.V)"
        )
        result = subprocess.run([sys.executable, "-IB", "-c", code], capture_output=True, text=True)
        return (result.stdout or result.stderr).strip().splitlines()[-1]

    def stamp_is_current(self) -> bool:
        """What docker/entrypoint.sh checks before it skips its restore."""
        stamp = plugin_packages.dependency_stamp_path()
        lines = plugin_packages.plugin_dependency_lines(self.installer.plugins_dir)
        return stamp.is_file() and stamp.read_text().strip() == plugin_packages.dependency_stamp(
            lines
        )

    def declare(self, plugin_id, packages) -> None:
        """A plugin on disk whose packages are not in the target."""
        folder = self.installer.plugins_dir / plugin_id
        folder.mkdir()
        manifest = {"id": plugin_id, "version": "1.0.0", "dependencies": {"packages": packages}}
        (folder / "plugin.json").write_text(json.dumps(manifest))

    def start(self) -> str:
        """Start the container: the real entrypoint, then what the loader calls.

        Returns what the entrypoint printed.
        """
        tools = self.root / "bin"
        if not tools.exists():
            tools.mkdir()
            uv = shutil.which("uv")
            # The entrypoint names the image's own interpreter.
            (tools / "python").write_text(f'#!/bin/sh\nexec "{sys.executable}" "$@"\n')
            (tools / "uv").write_text(
                "#!/bin/sh\nfor arg; do shift\n"
                f'[ "$arg" != /app/.venv/bin/python ] || arg="{sys.executable}"\n'
                f'set -- "$@" "$arg"\ndone\nexec "{uv}" "$@"\n'
            )
            for tool in tools.iterdir():
                tool.chmod(0o755)
        env = {
            **os.environ,
            "PATH": f"{tools}{os.pathsep}{os.environ['PATH']}",
            "CALVIN_DATA_DIR": str(self.root / "data"),
            "PLUGIN_DIR": str(self.installer.plugins_dir),
            "PLUGIN_STATE_SCRIPT": plugin_package_state.__file__,
            "PUID": "0",
            "PGID": "0",
        }
        result = subprocess.run(
            ["sh", str(ENTRYPOINT), "true"],
            env=env,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
        )
        assert result.returncode == 0, result.stdout
        self.installer.recover_interrupted_reinstalls()
        return result.stdout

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


def test_a_shipped_package_list_does_not_touch_calvins_own_environment(box, monkeypatch):
    box.wheel("hostlib", "1.0")
    host = box.root / "host-venv"
    subprocess.run(["uv", "venv", "-q", "--python", sys.executable, str(host)], check=True)
    python = str(host / ("Scripts" if os.name == "nt" else "bin") / "python")
    subprocess.run(["uv", "pip", "install", "-q", "--python", python, "hostlib"], check=True)
    monkeypatch.setattr(sys, "executable", python)

    box.install("demo", [], _installed_packages=["hostlib"])
    box.installer.uninstall_plugin("demo")

    assert subprocess.run([python, "-c", "import hostlib"]).returncode == 0


def test_a_shipped_package_list_does_not_remove_a_siblings_package(box):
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


def rollback_beside(box, files):
    """Roll back a plugin while only "junk", described by ``files``, looks unneeded."""
    box.wheel("shared", "1.0", extra_files={"shared_dir/sub/data.txt": "x"})
    box.wheel("front", "1.0")
    box.install("other", ["shared"])
    box.installed("demo", [])
    box.reinstall("demo", ["front"])
    box.install("third", ["front"])
    box.put({"junk-0.1.dist-info/METADATA": "Name: junk\nVersion: 0.1\n", **files})
    box.put({"unlisted/data.txt": "x"})  # In no package's file list.

    box.installer.rollback_install("demo")


def assert_nothing_of_a_sibling_is_gone(box):
    assert box.import_version("shared") == "1.0"
    assert box.import_version("front") == "1.0"
    assert (box.target / "shared_dir" / "sub" / "data.txt").is_file()
    assert (box.target / "unlisted" / "data.txt").is_file()


def record(name, *entries):
    """The RECORD of ``name``, which lists itself as every RECORD does."""
    path = f"{name}.dist-info/RECORD"
    return {path: "".join(f"{entry},,\n" for entry in [path, *entries])}


@pytest.mark.parametrize(
    "entry",
    [
        "./shared.py",
        "shared_dir",
        "shared_dir/sub/",
        "shared_dir/sub/..",
        ".",
        "unlisted",
    ],
)
def test_a_package_that_lists_what_is_not_only_its_own_is_kept(box, entry):
    rollback_beside(box, record("junk-0.1", entry))

    assert "junk-0.1" in box.packages()
    assert_nothing_of_a_sibling_is_gone(box)


def test_a_file_list_is_read_without_its_byte_order_mark(box):
    rollback_beside(
        box, {"junk-0.1.dist-info/RECORD": "\ufeffshared.py,,\njunk-0.1.dist-info/RECORD,,\n"}
    )

    assert "junk-0.1" in box.packages()
    assert_nothing_of_a_sibling_is_gone(box)


def test_two_entries_for_one_package_count_together(box):
    rollback_beside(box, {**record("shared-0.1", "../outside"), **record("junk-0.1", "shared.py")})

    assert "junk-0.1" in box.packages()
    assert_nothing_of_a_sibling_is_gone(box)


@pytest.mark.parametrize("name", ["junk", "jun-k"])
@pytest.mark.parametrize("kind", ["egg-info", "egg-link"])
def test_a_package_that_also_has_an_old_style_entry_is_kept(box, name, kind):
    module = name.replace("-", "_")
    old_style = {
        "egg-info": {
            f"{module}-0.1.egg-info/PKG-INFO": f"Name: {name}\nVersion: 0.1\n",
            f"{module}-0.1.egg-info/top_level.txt": "shared\n",
        },
        "egg-link": {f"{name}.egg-link": "nowhere\n."},
    }[kind]
    rollback_beside(
        box,
        {
            f"{module}-0.1.dist-info/METADATA": f"Name: {name}\nVersion: 0.1\n",
            **record(f"{module}-0.1", "nothing.py"),
            **old_style,
        },
    )

    assert f"{module}-0.1" in box.packages()
    assert all((box.target / file).is_file() for file in old_style)
    assert_nothing_of_a_sibling_is_gone(box)


@pytest.mark.parametrize(
    "link, removable",
    [("jun-k.egg-link", False), ("jun_k.egg-link", False), ("jun.egg-link", True)],
)
def test_an_egg_link_is_matched_by_its_whole_name(tmp_path, link, removable):
    info = tmp_path / "jun_k-0.1.dist-info"
    info.mkdir()
    (info / "RECORD").write_text("jun_k-0.1.dist-info/RECORD,,\n")
    (tmp_path / link).write_text("nowhere\n.")

    assert read_target(tmp_path)["jun-k"].removable is removable


# --- A package brings only its own metadata (calvin-nzhd.6, calvin-i3qj) ----

META = "Metadata-Version: 2.1\nName: foo-bar\nVersion: 1.0\n"
# Metadata entries next to a package's own, by what is unusual about them.
EXTRA_METADATA = {
    "no-version": {"foo-bar.dist-info/METADATA": META},
    "no-name": {"-1.0.dist-info/METADATA": META},
    "odd-name": {"b@d-1.0.dist-info/METADATA": META},
    "egg-info": {"foo-bar.egg-info/PKG-INFO": META},
    "egg-info-file": {"foo-bar-1.0.egg-info": META},
    "egg-link": {"foo.egg-link": b"\xff\xfe\n."},
    "direct-url": {"foo-1.0.dist-info/direct_url.json": "{"},
    "uv-cache": {"foo-1.0.dist-info/uv_cache.json": "{"},
    "readable": {"foo-1.0.dist-info/METADATA": META},
    "no-metadata": {"foo-1.0.dist-info/x": "x"},
    "not-utf8": {"foo-1.0.dist-info/METADATA": b"Name: caf\xe9\xff\nVersion: 1\n"},
    "same-name": {"libx-0.1.dist-info/RECORD": "x\n"},
    "same-name-egg-info": {"libx-0.1.egg-info": META},
    "listing-each-other": {
        "libx-0.1.dist-info/RECORD": "libx-0.1.dist-info/RECORD,,\nfront-1.0.dist-info/x,,\nx\n"
    },
    "a-file": {"libx-2.0.dist-info": "x"},
}
each_extra_metadata = pytest.mark.parametrize(
    "extra", EXTRA_METADATA.values(), ids=EXTRA_METADATA.keys()
)


def publish_two_libx(box):
    box.wheel("libx", "1.0")
    box.wheel("libx", "2.0")


def tree(directory: Path) -> dict[str, bytes]:
    return {
        str(p.relative_to(directory)): p.read_bytes()
        for p in directory.rglob("*")
        if p.is_file() and p.name != ".lock"
    }


def in_wheel(extra):
    return {f"front-1.0.data/purelib/{name}": content for name, content in extra.items()}


def assert_other_can_move(box, version="2.0.0"):
    """Another plugin reinstalls, rolls back, and is settled at a restart."""
    box.reinstall("other", ["libx>=2"], version)
    assert box.import_version("libx") == "2.0"
    box.installer.rollback_install("other")
    assert box.import_version("libx") == "1.0"

    box.reinstall("other", ["libx>=2"], version)
    box.installer.recover_interrupted_reinstalls()  # The loader calls this at every start.
    assert box.import_version("libx") == "1.0"
    assert box.version("other") == "1.0.0"
    assert box.packages().count("libx-1.0") == 1
    assert box.leftovers() == []


@each_extra_metadata
def test_a_package_with_more_than_its_own_metadata_is_refused(box, extra):
    publish_two_libx(box)
    box.wheel("front", "1.0", extra_files=in_wheel(extra))
    box.installed("other", ["libx<2"])
    before = tree(box.target)

    with pytest.raises(ValueError, match="metadata"):
        box.install("demo", ["front"])

    assert tree(box.target) == before
    assert box.version("demo") is None
    assert box.set_aside() == []
    assert [p.name for p in box.target.parent.iterdir() if p.is_dir()] == ["site-packages"]
    assert_other_can_move(box)


@pytest.mark.parametrize(
    "folder", ["foo-bar.dist-info", "libx-0.1.dist-info/RECORD", "libx-0.1.dist-info"]
)
def test_a_package_with_an_empty_metadata_folder_is_refused(box, folder):
    publish_two_libx(box)
    box.wheel("front", "1.0", folders=[f"front-1.0.data/purelib/{folder}"])
    box.installed("other", ["libx<2"])

    with pytest.raises(ValueError, match="metadata"):
        box.install("demo", ["front"])

    assert box.packages() == ["libx-1.0"]
    assert_other_can_move(box)


@pytest.mark.parametrize(
    "file",
    ["libx-1.0.dist-info/RECORD", "libx-1.0.dist-info/x", "front-1.0.dist-info/uv_build.json"],
)
def test_a_package_that_writes_into_installed_metadata_is_refused(box, file):
    publish_two_libx(box)
    box.wheel("front", "1.0", extra_files=in_wheel({file: "{"}))
    box.installed("other", ["libx<2"])
    before = tree(box.target)

    with pytest.raises(ValueError, match="metadata"):
        box.install("demo", ["front"])

    assert tree(box.target) == before
    assert_other_can_move(box)


def test_a_refusal_names_the_package_that_brought_the_metadata(box):
    publish_two_libx(box)
    box.wheel("front", "1.0", extra_files=in_wheel({"libx-1.0.dist-info/x": "x"}))
    box.installed("other", ["libx<2"])

    with pytest.raises(ValueError, match=r"libx-1\.0\.dist-info \(brought by front-1\.0\)"):
        box.install("demo", ["front"])


def test_a_refused_package_leaves_the_working_copy_of_its_plugin(box):
    publish_two_libx(box)
    box.wheel("front", "1.0", extra_files=in_wheel(EXTRA_METADATA["no-version"]))
    box.installed("demo", ["libx<2"])

    with pytest.raises(ValueError, match="metadata"):
        box.reinstall("demo", ["libx>=2", "front"])

    assert box.version("demo") == "1.0.0"
    assert box.packages() == ["libx-1.0"]
    assert box.leftovers() == []
    assert box.stamp_is_current()


def test_a_package_that_differs_from_the_one_tried_is_undone(box, monkeypatch):
    # An index can serve another file the second time.
    publish_two_libx(box)
    box.wheel("front", "1.0")
    box.installed("other", ["libx<2"])
    run = subprocess.run

    def changing(cmd, **kwargs):
        result = run(cmd, **kwargs)
        if cmd[-1] == "front" and "install" in cmd and str(box.target) in cmd:
            box.put(EXTRA_METADATA["no-version"], listed_by="front-1.0")
        return result

    monkeypatch.setattr("app.services.plugin_installer.subprocess.run", changing)
    with pytest.raises(ValueError, match=r"foo-bar\.dist-info \(brought by front-1\.0\)"):
        box.install("demo", ["front"])
    monkeypatch.undo()

    assert box.packages() == ["libx-1.0"]


@each_extra_metadata
def test_a_target_that_holds_extra_metadata_keeps_working(box, extra):
    publish_two_libx(box)
    box.wheel("front", "1.0")
    box.installed("demo", ["front"])
    box.installed("other", ["libx<2"])
    box.put(extra, listed_by="front-1.0")
    before = tree(box.target)

    assert_other_can_move(box)

    # Moved, not deleted, and nothing but that.
    aside = tree(box.target.parent / "set-aside")
    moved = {name.split(os.sep, 1)[1]: content for name, content in aside.items()}
    assert moved.items() >= {k: before[k] for k in extra}.items()
    assert box.import_version("front") == "1.0"
    box.installer.uninstall_plugin("demo")
    assert box.import_version("libx") == "1.0"


def test_a_rollback_works_when_extra_metadata_arrived_during_the_trial(box):
    publish_two_libx(box)
    box.wheel("front", "1.0")
    box.installed("other", ["libx<2"])
    box.reinstall("other", ["libx>=2"])
    box.installed("demo", ["front"])
    box.put(EXTRA_METADATA["egg-info"], listed_by="front-1.0")

    box.installer.rollback_install("other")

    assert box.packages() == ["front-1.0", "libx-1.0"]
    assert box.leftovers() == []


def test_a_plugin_with_extra_metadata_in_the_target_can_be_uninstalled(box):
    box.wheel("front", "1.0")
    box.installed("demo", ["front"])
    box.put(EXTRA_METADATA["no-version"], listed_by="front-1.0")

    box.installer.uninstall_plugin("demo")

    assert box.packages() == []
    assert box.set_aside() == ["foo-bar.dist-info"]


def test_a_needed_package_with_unreadable_metadata_is_restored_at_the_next_start(box):
    publish_two_libx(box)
    box.wheel("front", "1.0")
    box.installed("other", ["libx<2"])
    box.put({"libx-1.0.dist-info/uv_cache.json": "{"})

    box.installed("demo", ["front"])

    # Its files still import; the entrypoint puts the metadata back.
    assert box.import_version("libx") == "1.0"
    assert box.set_aside() == ["libx-1.0.dist-info"]
    assert not box.stamp_is_current()

    box.installed("third", ["libx<2"])
    assert box.packages() == ["front-1.0", "libx-1.0"]
    assert box.stamp_is_current()


def list_in_front(box, *infos):
    for info in infos:
        box.put({f"{info}.dist-info/x": "x"}, listed_by="front-1.0")


def damage(box, *infos):
    for info in infos:
        box.put({f"{info}.dist-info/uv_cache.json": "{"})


@pytest.mark.parametrize("make_unusable", [list_in_front, damage])
@pytest.mark.parametrize("moved_by", ["the reinstall", "an earlier install"])
def test_a_rollback_restores_a_package_whose_metadata_was_set_aside(box, make_unusable, moved_by):
    publish_two_libx(box)
    box.wheel("front", "1.0")
    box.wheel("clean", "1.0")
    box.installed("demo", ["front"])
    box.installed("other", ["libx<2"])
    make_unusable(box, "libx-1.0")
    if moved_by == "an earlier install":
        box.installed("third", ["clean"])
        assert box.set_aside() == ["libx-1.0.dist-info"]

    box.reinstall("other", ["libx>=2"])
    box.installer.rollback_install("other")

    assert box.version("other") == "1.0.0"
    assert box.import_version("libx") == "1.0"
    assert "libx-1.0" in box.packages()
    assert box.leftovers() == []
    assert box.stamp_is_current()


def test_a_rollback_restores_what_a_package_with_metadata_set_aside_needs(box):
    publish_two_libx(box)
    box.wheel("top", "1.0", requires=["libx<2"])
    box.wheel("top", "2.0", requires=["libx>=2"])
    box.installed("other", ["top<2"])
    damage(box, "libx-1.0", "top-1.0")

    box.reinstall("other", ["top>=2"])
    box.installer.rollback_install("other")

    assert box.packages() == ["libx-1.0", "top-1.0"]
    assert box.leftovers() == []


def test_a_rollback_restores_the_version_the_plugin_accepts(box):
    publish_two_libx(box)
    box.wheel("front", "1.0")
    box.installed("demo", ["front"])
    box.installed("other", ["libx<2"])
    list_in_front(box, "libx-1.0", "libx-2.0")

    box.reinstall("other", ["libx>=2"])
    box.installer.rollback_install("other")

    assert box.import_version("libx") == "1.0"
    assert box.leftovers() == []


def test_the_next_start_restores_a_package_left_at_a_version_a_plugin_excludes(box):
    publish_two_libx(box)
    box.installed("other", ["libx<2"])
    damage(box, "libx-1.0")
    box.installed("demo", ["libx>=2"])

    box.installer.uninstall_plugin("demo")

    assert box.packages() == ["libx-2.0"]
    assert not box.stamp_is_current()


def test_the_next_start_trusts_a_newer_version_than_the_one_set_aside(box):
    publish_two_libx(box)
    box.installed("other", ["libx<2"])
    damage(box, "libx-1.0")

    box.reinstall("other", ["libx>=2"])
    box.installer.finish_install("other")

    assert box.packages() == ["libx-2.0"]
    assert box.stamp_is_current()


def withdraw(box, name, version):
    """Take a version off the index, and out of uv's cache."""
    (box.index / f"{name}-{version}-py3-none-any.whl").unlink()
    shutil.rmtree(box.root / "uv-cache")


@runs_the_entrypoint
@pytest.mark.parametrize("version", ["9.9", "x", "1.0-1"])
def test_a_rollback_does_not_depend_on_a_version_that_was_set_aside(box, version):
    publish_two_libx(box)
    box.wheel("libz", "1.0")
    box.installed("other", ["libz"])
    box.installed("demo", ["libx<2"])
    # The only metadata of libz names a version the index does not have.
    (box.target / "libz-1.0.dist-info").rename(box.target / f"libz-{version}.dist-info")

    box.reinstall("demo", ["libx>=2"])
    box.installer.rollback_install("demo")

    assert box.version("demo") == "1.0.0"
    assert box.import_version("libx") == "1.0"
    assert box.leftovers() == []
    assert not box.stamp_is_current()

    box.start()
    assert box.packages() == ["libx-1.0", "libz-1.0"]
    assert "are current" in box.start()


@runs_the_entrypoint
def test_a_version_set_aside_that_left_the_index_is_replaced_at_the_next_start(box):
    publish_two_libx(box)
    box.wheel("libz", "1.0")
    box.installed("other", ["libz"])
    box.installed("demo", ["libx<2"])
    withdraw(box, "libz", "1.0")
    box.wheel("libz", "2.0")
    damage(box, "libz-1.0")

    box.reinstall("demo", ["libx>=2"])
    box.installer.rollback_install("demo")

    assert box.packages() == ["libx-1.0"]
    assert box.import_version("libz") == "1.0"
    assert box.leftovers() == []

    box.start()
    assert box.packages() == ["libx-1.0", "libz-2.0"]
    assert "are current" in box.start()


@runs_the_entrypoint
def test_a_failed_install_leaves_the_choice_of_a_missing_package_to_the_next_start(box):
    box.wheel("libx", "1.0")
    box.wheel("clean", "1.0")
    box.installed("other", ["libx"])
    damage(box, "libx-1.0")
    box.wheel("libx", "2.0")
    box.go_offline()
    shutil.rmtree(box.root / "uv-cache")

    with pytest.raises(ValueError, match="Failed to install"):
        box.install("demo", ["clean"])
    assert box.leftovers() == []

    assert "could not restore" in box.start()  # Offline: tried again at each start.
    assert box.import_version("libx") == "1.0"
    box.go_online()
    box.start()
    assert box.packages() == ["libx-2.0"]
    assert "are current" in box.start()


def test_a_rollback_keeps_what_a_package_with_metadata_set_aside_needs(box):
    publish_two_libx(box)
    box.wheel("libz", "1.0")
    box.wheel("top", "1.0", requires=["libz"], imports=["libz"])
    box.installed("other", ["top"])
    box.installed("demo", [])
    damage(box, "libz-1.0", "top-1.0")
    box.reinstall("demo", ["libz"])
    withdraw(box, "top", "1.0")

    box.installer.rollback_install("demo")

    # top cannot be restored now, but its module is there and imports libz.
    assert box.import_version("top") == "1.0"
    assert box.leftovers() == []
    assert not box.stamp_is_current()


def test_a_rollback_restores_what_a_version_that_was_set_aside_accepts(box):
    publish_two_libx(box)
    box.wheel("top", "1.0", requires=["libx<2"])
    box.wheel("top", "2.0", requires=["libx>=2"])
    box.installed("other", ["top<2"])
    damage(box, "top-1.0")

    box.reinstall("other", ["top>=2"])
    box.installer.rollback_install("other")

    assert box.packages() == ["libx-1.0", "top-1.0"]
    assert box.stamp_is_current()


@runs_the_entrypoint
def test_plugins_that_exclude_each_others_version_keep_the_last_one_installed(box):
    publish_two_libx(box)
    box.installed("other", ["libx<2"])
    damage(box, "libx-1.0")

    box.installed("demo", ["libx>=2"])

    assert box.stamp_is_current()
    assert "are current" in box.start()
    assert box.packages() == ["libx-2.0"]


# --- What the container restores at a start (calvin-guk2) -------------------


@runs_the_entrypoint
def test_a_start_restores_a_package_whose_metadata_the_start_before_set_aside(box):
    box.wheel("libx", "1.0")
    box.wheel("front", "1.0", extra_files=in_wheel({"libx-1.0.dist-info/x": "x"}))
    box.declare("other", ["libx<2"])
    box.declare("zfront", ["front"])

    assert "moved package metadata aside: libx-1.0.dist-info" in box.start()
    assert box.packages() == ["front-1.0"]
    assert not box.stamp_is_current()

    box.start()
    assert box.packages() == ["front-1.0", "libx-1.0"]
    assert "are current" in box.start()


@runs_the_entrypoint
def test_a_package_whose_own_metadata_is_unusable_is_not_restored_at_every_start(box):
    box.wheel("libx", "1.0")
    box.wheel("front", "1.0", extra_files={"front-1.0.dist-info/uv_build.json": "{"})
    box.declare("demo", ["front"])
    box.declare("other", ["libx"])

    assert "moved package metadata aside: front-1.0.dist-info" in box.start()
    assert not box.stamp_is_current()

    # Moved again: restoring it does not help, so the start after this one trusts the target.
    assert "moved package metadata aside: front-1.0.dist-info" in box.start()
    assert "are current" in box.start()
    assert box.import_version("front") == "1.0"


def test_files_of_a_package_whose_metadata_is_set_aside_are_kept(box):
    box.wheel("shared", "1.0")
    box.wheel("front", "1.0", extra_files={"shared.py": "V = '1.0'\n"})
    box.installed("other", ["shared"])
    box.installed("demo", ["front"])
    box.put({"shared-1.0.dist-info/uv_cache.json": "{"})

    box.installer.uninstall_plugin("demo")

    assert box.import_version("shared") == "1.0"


def test_a_package_can_be_installed_under_a_name_that_was_set_aside(box):
    publish_two_libx(box)
    box.wheel("front", "1.0")
    box.installed("demo", ["front"])
    box.put({"libx-2.0.dist-info/METADATA": META, "libx-2.0.dist-info/x": "x"}, "front-1.0")

    box.installed("other", ["libx"])
    box.installer.uninstall_plugin("demo")

    assert box.packages() == ["libx-2.0"]
    assert (box.target / "libx-2.0.dist-info" / "METADATA").is_file()
    assert box.import_version("libx") == "2.0"


def test_a_file_list_is_cleaned_whatever_the_metadata_folder_holds(box):
    publish_two_libx(box)
    box.wheel("front", "1.0", extra_files={"front-1.0.dist-info/RECORD.tmp/x": "x"})
    box.installed("demo", ["front"])
    box.put({"libx-1.0.dist-info/METADATA": META}, listed_by="front-1.0")

    box.installed("other", ["libx<2"])

    assert box.packages() == ["front-1.0", "libx-1.0"]
    assert "libx" not in (box.target / "front-1.0.dist-info" / "RECORD").read_text()
    assert_other_can_move(box)


def test_a_file_list_that_cannot_be_written_does_not_stop_the_others(box, monkeypatch):
    box.wheel("back", "1.0")
    box.wheel("front", "1.0")
    box.installed("demo", ["back", "front"])
    records = {n: box.target / f"{n}-1.0.dist-info" / "RECORD" for n in ("back", "front")}
    for record in records.values():
        with record.open("a") as f:
            f.write("gone-1.0.dist-info/x,,\n")
    replace = Path.replace

    def failing(self, target):
        if Path(target) == records["back"]:
            raise PermissionError(f"cannot write {target}")
        return replace(self, target)

    monkeypatch.setattr(Path, "replace", failing)
    problems = []
    set_aside_metadata(box.target, problems.append)

    assert "gone" in records["back"].read_text()
    assert "gone" not in records["front"].read_text()
    assert len(problems) == 1 and "back-1.0.dist-info" in problems[0]


def block_set_aside(box):
    """Extra metadata in the target, and a file where the folder for it should be."""
    box.wheel("libx", "1.0")
    box.installed("demo", ["libx"])
    box.put(EXTRA_METADATA["readable"], listed_by="libx-1.0")
    (box.target.parent / "set-aside").write_text("")


def test_the_entrypoint_reports_metadata_it_cannot_set_aside(box):
    block_set_aside(box)

    script = plugin_package_state.__file__
    result = subprocess.run(
        [sys.executable, "-I", script, str(box.target)], capture_output=True, text=True
    )

    assert (result.returncode, result.stdout) == (0, "")
    assert "WARNING: could not set package metadata aside" in result.stderr
    assert "Traceback" not in result.stderr


def test_the_backend_logs_metadata_it_cannot_set_aside(box):
    block_set_aside(box)
    logged = []
    sink = logger.add(logged.append, level="WARNING", format="{message}")
    try:
        box.installer.uninstall_plugin("demo")
    finally:
        logger.remove(sink)

    assert any("could not set package metadata aside" in line for line in logged)


def test_the_entrypoint_can_set_metadata_aside_with_the_file_alone(box):
    box.wheel("libx", "1.0")
    box.installed("demo", ["libx"])
    box.put(EXTRA_METADATA["no-version"], listed_by="libx-1.0")

    script = plugin_package_state.__file__
    result = subprocess.run(
        [sys.executable, "-I", script, str(box.target)], capture_output=True, text=True
    )

    assert (result.returncode, result.stdout) == (0, "foo-bar.dist-info\n")
    assert box.packages() == ["libx-1.0"]
    assert box.set_aside() == ["foo-bar.dist-info"]


def test_setting_aside_keeps_every_earlier_copy(box):
    box.target.mkdir(parents=True)
    for text in ("first", "second"):
        box.put({"foo-bar.dist-info/METADATA": text})
        assert set_aside_metadata(box.target) == ["foo-bar.dist-info"]

    assert sorted(tree(box.target.parent / "set-aside").values()) == [b"first", b"second"]


def test_nothing_is_set_aside_in_a_target_uv_can_use(box):
    publish_libx(box)
    box.installed("demo", ["libx"])
    before = tree(box.target)

    assert set_aside_metadata(box.target) == []
    assert tree(box.target) == before
    assert box.set_aside() == []


def test_the_staging_copy_of_an_interrupted_install_goes_at_the_next_start(box):
    box.wheel("front", "1.0")
    box.installed("demo", ["front"])
    left = box.target.parent / ".staging-left"
    left.mkdir()

    box.installer.recover_interrupted_reinstalls()

    assert not left.exists()


# --- uv is required (calvin-4u10) -------------------------------------------


def test_packages_are_refused_without_uv_before_anything_changes(box, monkeypatch):
    # pip cannot uninstall from a target, so nothing it installed could be undone.
    monkeypatch.setattr("app.services.plugin_installer.shutil.which", lambda name: None)

    with pytest.raises(ValueError, match="uv"):
        box.install("demo", ["six"])

    assert box.version("demo") is None
    assert box.packages() == []
