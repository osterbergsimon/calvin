"""A forced reinstall serves the new version without a restart (calvin-e6kq).

Through the real install routes, with two small fixture plugins in two
versions: a service plugin with its own helper modules, and a backend plugin
with a worker, a schedule and an event subscription.
"""

import asyncio
import io
import json
import sys
import threading
import time
import zipfile
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from app.plugins import manager as manager_module
from app.plugins import reinstall as reinstall_module
from app.plugins.loader import plugin_loader
from app.plugins.manager import plugin_manager
from app.services.backend_scheduler import backend_plugin_scheduler
from app.services.event_system import event_system
from app.services.plugin_installer import plugin_installer

pytestmark = pytest.mark.integration

SERVICE_ID = "swap_service"
BACKEND_ID = "swap_backend"
IMAGE_ID = "swap_image"
CALENDAR_ID = "swap_calendar"

# Lets a test hold a plugin inside one of its hooks. In the child-process check
# there are no gates.
GATE_CODE = """
import sys


async def at_gate(plugin, hook):
    gates = sys.modules.get("swap_gates")
    if gates is not None:
        await gates.arrive(type(plugin).metadata.version, hook, plugin.name)

"""

SERVICE_CODE = (
    GATE_CODE
    + """
import asyncio
from pathlib import Path

import swap_helper
from swap_package.inner import INNER_VERSION

from app.plugins.definitions import PluginMetadata
from app.plugins.protocols import ServicePlugin


class SwapService(ServicePlugin):
    metadata = PluginMetadata(
        type_id="{type_id}",
        name="Swap service",
        version="{version}",
        instance_config_schema={{
            "url": {{"type": "string", "default": ""}},
            "hold_start": {{"type": "string", "default": ""}},
            "hold_fetch": {{"type": "string", "default": ""}},
        }},
        display_schema={{"kind": "{kind}"}},
    )

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.client_open = False
        self.fetching = 0

    async def configure(self, config):
        await super().configure(config)
        await at_gate(self, "configure")
        {configure}

    async def initialize(self):
        await at_gate(self, "initialize")
        {initialize}
        self.client_open = True

    async def cleanup(self):
        await at_gate(self, "cleanup")
        self.client_open = False

    async def fetch(self, start_date=None, end_date=None):
        self.fetching += 1
        while "{version}" == "1.0.0" and Path(self.config["hold_fetch"] or "/nope").exists():
            await asyncio.sleep(0.01)
            if not self.client_open:
                raise RuntimeError("client has been closed")
        assert self.client_open
        return {{
            "version": "{version}",
            "helper": swap_helper.VERSION,
            "package": INNER_VERSION,
            "url": self.config["url"],
        }}
"""
)

HOLD_START = """while Path(self.config["hold_start"] or "/nope").exists():
            await asyncio.sleep(0.01)"""

BACKEND_CODE = (
    GATE_CODE
    + """
from app.plugins.definitions import PluginMetadata
from app.plugins.protocols import BackendPlugin


class SwapBackend(BackendPlugin):
    metadata = PluginMetadata(type_id="{type_id}", name="Swap backend", version="{version}")
    version = "{version}"

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.worker = False
        self.client_open = False
        self.events = []

    async def initialize(self):
        await at_gate(self, "initialize")
        {initialize}
        self.client_open = True

    async def cleanup(self):
        await at_gate(self, "cleanup")
        self.client_open = False

    async def start_worker(self):
        self.worker = True

    async def stop_worker(self):
        await at_gate(self, "stop_worker")
        self.worker = False
        {stop_worker}

    async def get_schedule_config(self):
        return {{"enabled": True, "interval": 3600}}

    async def run_scheduled_task(self):
        return {{"success": True}}

    async def get_subscribed_events(self):
        return ["swap_event_{version}", "swap_event"]

    async def handle_event(self, event_type, event_data):
        self.events.append(event_type)
"""
)


IMAGE_CODE = (
    GATE_CODE
    + """
from app.plugins.definitions import PluginMetadata
from app.plugins.protocols import ImagePlugin


class SwapImage(ImagePlugin):
    metadata = PluginMetadata(type_id="{type_id}", name="Swap image", version="{version}")

    async def get_images(self):
        await at_gate(self, "get_images")
        return [{{"id": "picture-{version}", "filename": "a.jpg", "source": self.plugin_id}}]

    async def get_image(self, image_id):
        return None

    async def get_image_data(self, image_id):
        return None

    async def scan_images(self):
        return await self.get_images()
"""
)

CALENDAR_CODE = (
    GATE_CODE
    + """
from datetime import UTC, datetime

from app.models.calendar import CalendarEvent
from app.plugins.definitions import PluginMetadata
from app.plugins.protocols import CalendarPlugin


class SwapCalendar(CalendarPlugin):
    metadata = PluginMetadata(type_id="{type_id}", name="Swap calendar", version="{version}")

    async def fetch_events(self, start_date, end_date):
        await at_gate(self, "fetch_events")
        day = datetime(2026, 6, 15, 12, tzinfo=UTC)
        return [
            CalendarEvent(
                id="event", title="from {version}", start=day, end=day, source=self.plugin_id
            )
        ]
"""
)

CODE = {
    SERVICE_ID: SERVICE_CODE,
    BACKEND_ID: BACKEND_CODE,
    IMAGE_ID: IMAGE_CODE,
    CALENDAR_ID: CALENDAR_CODE,
}


def package(
    version,
    *,
    plugin_id=SERVICE_ID,
    kind="status",
    configure="pass",
    initialize="pass",
    stop_worker="pass",
    code=None,
):
    """The plugin's files, by path inside its own directory."""
    manifest = {
        "id": plugin_id,
        "name": plugin_id,
        "version": version,
        "type": plugin_id.removeprefix("swap_"),
        "api_version": 1,
    }
    if code is None:
        code = CODE[plugin_id].format(
            type_id=plugin_id,
            version=version,
            kind=kind,
            configure=configure,
            initialize=initialize,
            stop_worker=stop_worker,
        )
    return {
        "plugin.json": json.dumps(manifest),
        "plugin.py": code,
        "swap_helper.py": f"VERSION = {version!r}\n",
        "swap_package/__init__.py": "",
        "swap_package/inner.py": f"INNER_VERSION = {version!r}\n",
    }


@pytest.fixture(autouse=True)
def plugins_dir(tmp_path, monkeypatch):
    directory = (tmp_path / "installed").resolve()
    directory.mkdir()
    monkeypatch.setattr(plugin_installer, "plugins_dir", directory)
    # A lock that was waited for belongs to that test's event loop.
    monkeypatch.setattr(reinstall_module, "_change_lock", asyncio.Lock(), raising=False)
    plugin_manager._lifecycle_locks.clear()
    yield directory
    for plugin_id in (SERVICE_ID, BACKEND_ID, IMAGE_ID, CALENDAR_ID):
        plugin_loader.unload_installed_plugin(plugin_id)


@pytest.fixture(params=["github", "local"])
def install(request, test_client, tmp_path, monkeypatch):
    """Force-install a package through one of the two routes that can."""

    archives = {}

    class FakeGitHub:
        """One for the whole test: overlapping installs each fetch their own branch."""

        def __init__(self, **_):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *_):
            return None

        async def get(self, url, **_):
            return MagicMock(status_code=200, content=archives[url.rsplit("/", 1)[1]])

    def from_github(files):
        buffer = io.BytesIO()
        with zipfile.ZipFile(buffer, "w") as archive:
            for name, text in files.items():
                archive.writestr(f"repo-main/demo/{name}", text)
        branch = f"b{time.monotonic_ns()}"
        archives[f"{branch}.zip"] = buffer.getvalue()
        return test_client.post(
            "/api/plugins/github/install",
            json={
                "repo_url": "https://github.com/user/repo",
                "plugin_path": "demo",
                "branch": branch,
                "force": True,
            },
        )

    def from_local(files):
        repo = tmp_path / f"repo-{time.monotonic_ns()}"
        for name, text in files.items():
            target = repo / "demo" / name
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(text)
        return test_client.post(
            "/api/plugins/local/install",
            json={"local_path": str(repo), "plugin_path": "demo", "force": True},
        )

    if request.param == "github":
        monkeypatch.setattr("httpx.AsyncClient", FakeGitHub)
        return from_github
    from app.api.routes.plugins import github

    monkeypatch.setattr(github, "settings", SimpleNamespace(is_dev_mode=True))
    return from_local


def create(client, name, *, plugin_id=SERVICE_ID, enabled=True, **config):
    response = client.post(
        f"/api/plugins/{plugin_id}/instances",
        json={"name": name, "enabled": enabled, "config": config},
    )
    assert response.status_code == 200, response.text
    return response.json()["instance"]["id"]


def data(client, instance_id):
    return client.get(f"/api/plugins/{instance_id}/data")


def rows(client, plugin_id=SERVICE_ID):
    return client.get(f"/api/plugins/{plugin_id}/instances").json()["instances"]


def type_entry(client, plugin_id=SERVICE_ID):
    return next(p for p in client.get("/api/plugins").json()["plugins"] if p.get("id") == plugin_id)


def wait_for(condition, what):
    deadline = time.monotonic() + 20
    while not condition():
        assert time.monotonic() < deadline, f"timed out waiting for {what}"
        time.sleep(0.01)


class Background:
    """Run one request while the test looks at the app."""

    def __init__(self, call):
        self.response = None
        self._thread = threading.Thread(target=self._run, args=(call,), daemon=True)
        self._thread.start()

    def _run(self, call):
        self.response = call()

    def result(self):
        self._thread.join(timeout=30)
        assert self.response is not None, "the request did not finish"
        return self.response


def test_running_instance_serves_the_new_version(test_client, install):
    assert install(package("1.0.0")).status_code == 200
    instance_id = create(test_client, "one", url="http://one")
    assert data(test_client, instance_id).json()["version"] == "1.0.0"

    response = install(package("2.0.0", kind="card-grid"))

    assert response.status_code == 200, response.text
    assert data(test_client, instance_id).json() == {
        "version": "2.0.0",
        "helper": "2.0.0",
        "package": "2.0.0",
        "url": "http://one",
    }
    assert type_entry(test_client)["display_schema"]["kind"] == "card-grid"
    assert plugin_loader.get_plugin_class(SERVICE_ID).metadata.version == "2.0.0"


def test_instances_keep_config_state_and_order(test_client, install):
    assert install(package("1.0.0")).status_code == 200
    first = create(test_client, "first", url="http://first")
    off = create(test_client, "off", url="http://off", enabled=False)
    stopped = create(test_client, "stopped", url="http://stopped")
    last = create(test_client, "last", url="http://last")
    assert test_client.post(f"/api/plugins/instances/{stopped}/stop").status_code == 200
    test_client.put(
        f"/api/plugins/{SERVICE_ID}/instances/order", json={last: 1, stopped: 2, off: 3, first: 4}
    )
    rows_before = rows(test_client)
    live_before = list(plugin_manager._plugins)
    types_before = [t.type_id for t in plugin_loader.get_plugin_types()]

    assert install(package("2.0.0")).status_code == 200

    assert rows(test_client) == rows_before
    assert list(plugin_manager._plugins) == live_before
    assert [t.type_id for t in plugin_loader.get_plugin_types()] == types_before
    new_class = plugin_loader.get_plugin_class(SERVICE_ID)
    for instance_id in (first, off, stopped, last):
        assert type(plugin_manager.get_plugin(instance_id)) is new_class
    assert data(test_client, first).json()["version"] == "2.0.0"
    assert data(test_client, last).json()["url"] == "http://last"
    assert data(test_client, off).status_code == 409
    assert data(test_client, stopped).status_code == 409


def test_old_instance_is_shut_down(test_client, install):
    assert install(package("1.0.0")).status_code == 200
    instance_id = create(test_client, "one")
    old = plugin_manager.get_plugin(instance_id)
    assert old.client_open

    assert install(package("2.0.0")).status_code == 200

    assert not old.is_running()
    assert not old.client_open


def test_backend_jobs_and_subscriptions_move_to_the_new_instance(test_client, install):
    assert install(package("1.0.0", plugin_id=BACKEND_ID)).status_code == 200
    instance_id = create(test_client, "one", plugin_id=BACKEND_ID)
    old = plugin_manager.get_plugin(instance_id)
    assert old.worker

    assert install(package("2.0.0", plugin_id=BACKEND_ID)).status_code == 200

    new = plugin_manager.get_plugin(instance_id)
    assert (old.worker, old.client_open, old.is_running()) == (False, False, False)
    assert new.version == "2.0.0"
    assert (new.worker, new.client_open, new.is_running()) == (True, True, True)

    job_id = f"backend_plugin_{instance_id}"
    jobs = [job for job in backend_plugin_scheduler.scheduler.get_jobs() if job.id == job_id]
    assert backend_plugin_scheduler.get_registered_tasks()[instance_id] == job_id
    # Jobs stay pending while the scheduler is not running; the last one wins.
    job_plugins = [
        cell.cell_contents
        for cell in jobs[-1].func.__closure__
        if hasattr(cell.cell_contents, "run_scheduled_task")
    ]
    assert job_plugins == [new]

    assert not event_system._subscribers.get("swap_event_1.0.0")
    test_client.portal.call(event_system.emit_event, "swap_event", {}, True)
    assert old.events == []
    assert new.events == ["swap_event"]


@pytest.mark.parametrize(
    "broken",
    [
        {"code": "raise RuntimeError('broken')"},
        {"code": "VALUE = 1"},
        {"configure": "raise RuntimeError('cannot take this config')"},
    ],
    ids=["import-error", "no-plugin-class", "configure-error"],
)
def test_failed_reinstall_leaves_the_old_version_running(test_client, install, broken):
    assert install(package("1.0.0")).status_code == 200
    instance_id = create(test_client, "one", url="http://one")
    old = plugin_manager.get_plugin(instance_id)

    response = install(package("2.0.0", kind="card-grid", **broken))

    assert response.status_code == 400, response.text
    assert plugin_manager.get_plugin(instance_id) is old
    assert data(test_client, instance_id).json() == {
        "version": "1.0.0",
        "helper": "1.0.0",
        "package": "1.0.0",
        "url": "http://one",
    }
    assert type_entry(test_client)["display_schema"]["kind"] == "status"
    assert plugin_installer.get_plugin_manifest(SERVICE_ID)["version"] == "1.0.0"
    # And the next good version still goes in.
    assert install(package("3.0.0")).status_code == 200
    assert data(test_client, instance_id).json()["helper"] == "3.0.0"


def test_failure_after_the_load_puts_the_old_version_back(test_client, install):
    assert install(package("1.0.0")).status_code == 200
    instance_id = create(test_client, "one")
    old = plugin_manager.get_plugin(instance_id)

    with patch(
        "app.api.routes.plugins.github.load_plugin_types_for_single",
        AsyncMock(side_effect=RuntimeError("database is locked")),
    ):
        assert install(package("2.0.0")).status_code == 500

    assert plugin_manager.get_plugin(instance_id) is old
    assert plugin_loader.get_plugin_class(SERVICE_ID) is type(old)
    assert data(test_client, instance_id).json()["version"] == "1.0.0"
    assert plugin_installer.get_plugin_manifest(SERVICE_ID)["version"] == "1.0.0"


def test_request_while_the_new_instance_starts_waits_for_it(test_client, install, tmp_path):
    hold = tmp_path / "hold-start"
    assert install(package("1.0.0")).status_code == 200
    instance_id = create(test_client, "one", hold_start=str(hold))
    old = plugin_manager.get_plugin(instance_id)
    hold.touch()

    reinstall = Background(lambda: install(package("2.0.0", initialize=HOLD_START)))
    wait_for(lambda: plugin_manager.get_plugin(instance_id) is not old, "the swap")
    poll = Background(lambda: data(test_client, instance_id))
    time.sleep(0.2)
    assert poll.response is None
    hold.unlink()

    assert poll.result().status_code == 200, poll.response.text
    assert poll.response.json()["version"] == "2.0.0"
    assert reinstall.result().status_code == 200


def test_request_already_running_on_the_old_instance_is_answered(test_client, install, tmp_path):
    hold = tmp_path / "hold-fetch"
    hold.touch()
    assert install(package("1.0.0")).status_code == 200
    instance_id = create(test_client, "one", hold_fetch=str(hold))
    old = plugin_manager.get_plugin(instance_id)

    poll = Background(lambda: data(test_client, instance_id))
    wait_for(lambda: old.fetching, "the request to reach the old instance")
    assert install(package("2.0.0")).status_code == 200

    hold.unlink()
    assert poll.result().status_code == 200, poll.response.text
    assert poll.response.json()["version"] == "2.0.0"


def test_new_version_that_cannot_start_is_retried_not_disabled(test_client, install, tmp_path):
    down = tmp_path / "down"
    assert install(package("1.0.0")).status_code == 200
    instance_id = create(test_client, "one", hold_start=str(down))
    down.touch()
    initialize = """if Path(self.config["hold_start"]).exists():
            raise RuntimeError("service is down")"""

    assert install(package("2.0.0", initialize=initialize)).status_code == 200

    assert data(test_client, instance_id).status_code == 503
    assert rows(test_client)[0]["enabled"] is True
    down.unlink()
    assert data(test_client, instance_id).json()["version"] == "2.0.0"


def test_cached_images_come_from_the_new_version(test_client, install):
    def image_ids():
        return [image["id"] for image in test_client.get("/api/images/list").json()["images"]]

    assert install(package("1.0.0", plugin_id=IMAGE_ID)).status_code == 200
    create(test_client, "one", plugin_id=IMAGE_ID)
    current = "/api/images/current"
    assert "picture-1.0.0" in image_ids()
    assert test_client.get(current).json()["image"]["id"] == "picture-1.0.0"

    assert install(package("2.0.0", plugin_id=IMAGE_ID)).status_code == 200

    assert test_client.get(current).json()["image"]["id"] == "picture-2.0.0"
    assert "picture-1.0.0" not in image_ids()


def test_cached_events_come_from_the_new_version(test_client, install):
    from app.services import plugin_calendar_service

    plugin_calendar_service._cache.clear()  # shared by every test in this process

    def titles():
        response = test_client.get(
            "/api/calendar/events",
            params={"start_date": "2026-06-01T00:00:00Z", "end_date": "2026-06-30T00:00:00Z"},
        )
        return [event["title"] for event in response.json()["events"]]

    assert install(package("1.0.0", plugin_id=CALENDAR_ID)).status_code == 200
    create(test_client, "one", plugin_id=CALENDAR_ID)
    assert "from 1.0.0" in titles()

    assert install(package("2.0.0", plugin_id=CALENDAR_ID)).status_code == 200

    assert "from 2.0.0" in titles()
    assert "from 1.0.0" not in titles()


def test_instance_of_a_type_the_new_version_dropped_stops(test_client, install):
    extra = package("1.0.0")["plugin.py"].split("class SwapService")[1]
    two_types = package("1.0.0")["plugin.py"] + (
        "\n\nclass SwapExtra" + extra.replace('type_id="swap_service"', 'type_id="swap_extra"')
    )
    assert install(package("1.0.0", code=two_types)).status_code == 200
    kept = create(test_client, "kept")
    dropped = create(test_client, "dropped", plugin_id="swap_extra")
    old = plugin_manager.get_plugin(dropped)
    assert data(test_client, dropped).status_code == 200

    assert install(package("2.0.0")).status_code == 200

    assert not old.client_open
    assert data(test_client, dropped).status_code == 404
    assert data(test_client, kept).json()["version"] == "2.0.0"
    # Its settings stay stored, as they do over a restart.
    assert [row["name"] for row in rows(test_client, "swap_extra")] == ["dropped"]


def test_uninstall_then_install_gets_new_helper_modules(test_client, install):
    assert install(package("1.0.0")).status_code == 200
    assert test_client.delete(f"/api/plugins/installed/{SERVICE_ID}").status_code == 200

    assert install(package("2.0.0")).status_code == 200
    instance_id = create(test_client, "one")

    assert data(test_client, instance_id).json()["helper"] == "2.0.0"


class Gate:
    """Holds a plugin in one hook. It ignores a cancellation, like a stuck plugin."""

    def __init__(self):
        self.reached = threading.Event()
        self.released = threading.Event()
        self.arrivals = 0

    def wait_reached(self):
        assert self.reached.wait(20), "the plugin did not get to the gate"

    async def arrive(self):
        self.arrivals += 1
        self.reached.set()
        while not self.released.is_set():
            try:
                await asyncio.to_thread(self.released.wait)
            except asyncio.CancelledError:
                pass


@pytest.fixture
def gate(test_client, monkeypatch):
    """``gate(version, hook)`` holds that hook, for one instance name or for all."""
    gates = {}

    async def arrive(version, hook, name):
        for key in ((version, hook, name), (version, hook, None)):
            if key in gates:
                await gates[key].arrive()

    monkeypatch.setitem(sys.modules, "swap_gates", SimpleNamespace(arrive=arrive))

    def close(version, hook, name=None):
        return gates.setdefault((version, hook, name), Gate())

    yield close
    for held in gates.values():
        held.released.set()


@pytest.fixture
def short_timeouts(monkeypatch):
    monkeypatch.setattr(manager_module, "PLUGIN_START_TIMEOUT", 0.3, raising=False)
    monkeypatch.setattr(manager_module, "PLUGIN_STOP_TIMEOUT", 0.3, raising=False)


@pytest.fixture
def no_timeouts(monkeypatch):
    """For a test that holds a plugin and must not see the host give up on it."""
    monkeypatch.setattr(manager_module, "PLUGIN_START_TIMEOUT", 3600.0)
    monkeypatch.setattr(manager_module, "PLUGIN_STOP_TIMEOUT", 3600.0)


def on_disk(plugin_id=SERVICE_ID):
    manifest = plugin_installer.get_plugin_manifest(plugin_id)
    return manifest and manifest["version"]


def version_of(instance_id):
    return type(plugin_manager.get_plugin(instance_id)).metadata.version


def assert_final(plugins_dir, version, plugin_id=SERVICE_ID):
    """The version is in, and a restart would not bring the old one back."""
    assert not (plugins_dir / ".replaced" / plugin_id).exists()
    plugin_installer.recover_interrupted_reinstalls()
    assert on_disk(plugin_id) == version
    assert plugin_loader.get_plugin_class(plugin_id).metadata.version == version


def waits_for_its_turn():
    lock = getattr(reinstall_module, "_change_lock", None)
    return bool(lock and lock._waiters)


# One plugin that does not answer holds up nobody else (M1)


@pytest.mark.parametrize("version, hook", [("1.0.0", "cleanup"), ("2.0.0", "initialize")])
def test_hanging_instance_holds_up_only_itself(
    test_client, install, plugins_dir, gate, no_timeouts, version, hook
):
    assert install(package("1.0.0")).status_code == 200
    create(test_client, "stuck", url="a")
    sibling = create(test_client, "sibling", url="b")
    held = gate(version, hook, "stuck")

    reinstall = Background(lambda: install(package("2.0.0")))
    held.wait_reached()
    other = Background(lambda: install(package("1.0.0", plugin_id=CALENDAR_ID)))
    poll = Background(lambda: data(test_client, sibling))

    assert other.result().status_code == 200
    assert poll.result().json()["version"] == "2.0.0"
    assert reinstall.response is None
    assert_final(plugins_dir, "2.0.0")
    held.released.set()
    assert reinstall.result().status_code == 200


@pytest.mark.parametrize(
    "version, hook", [("1.0.0", "stop_worker"), ("1.0.0", "cleanup"), ("2.0.0", "initialize")]
)
def test_hook_that_never_returns_is_given_up_on(
    test_client, install, plugins_dir, gate, short_timeouts, version, hook
):
    assert install(package("1.0.0", plugin_id=BACKEND_ID)).status_code == 200
    stuck = create(test_client, "stuck", plugin_id=BACKEND_ID, url="a")
    sibling = create(test_client, "sibling", plugin_id=BACKEND_ID, url="b")
    assert stuck != sibling
    gate(version, hook, "stuck")

    response = Background(lambda: install(package("2.0.0", plugin_id=BACKEND_ID))).result()

    assert response.status_code == 200, response.text
    assert_final(plugins_dir, "2.0.0", BACKEND_ID)
    assert version_of(stuck) == version_of(sibling) == "2.0.0"
    assert plugin_manager.get_plugin(sibling).is_running()
    started = hook != "initialize"
    assert plugin_manager.get_plugin(stuck).is_running() is started
    assert response.json()["not_started"] == ([] if started else [stuck])


def test_configure_that_never_returns_fails_the_reinstall(
    test_client, install, plugins_dir, gate, short_timeouts
):
    assert install(package("1.0.0")).status_code == 200
    instance_id = create(test_client, "one")
    gate("2.0.0", "configure")

    assert Background(lambda: install(package("2.0.0"))).result().status_code == 400

    assert data(test_client, instance_id).json()["version"] == "1.0.0"
    assert_final(plugins_dir, "1.0.0")


@pytest.mark.parametrize("action", ["stop", "disable", "delete"])
def test_user_is_not_held_by_a_plugin_that_does_not_stop(
    test_client, install, gate, short_timeouts, action
):
    assert install(package("1.0.0", plugin_id=BACKEND_ID)).status_code == 200
    instance_id = create(test_client, "one", plugin_id=BACKEND_ID)
    plugin = plugin_manager.get_plugin(instance_id)
    gate("1.0.0", "stop_worker")
    gate("1.0.0", "cleanup")

    Background(lambda: act_on(test_client, instance_id, action)).result()

    assert not plugin.is_running()
    assert instance_id not in backend_plugin_scheduler.get_registered_tasks()


# Nothing undoes the new version once it is in (M2)


def test_worker_that_lets_its_cancellation_out(test_client, install, plugins_dir):
    cancel = "task = __import__('asyncio').create_task(__import__('asyncio').sleep(3600))"
    stop_worker = f"{cancel}; task.cancel(); await task"
    assert (
        install(package("1.0.0", plugin_id=BACKEND_ID, stop_worker=stop_worker)).status_code == 200
    )
    ids = [create(test_client, name, plugin_id=BACKEND_ID, url=name) for name in ("one", "two")]

    response = install(package("2.0.0", plugin_id=BACKEND_ID))

    assert response.status_code == 200, response.text
    assert_final(plugins_dir, "2.0.0", BACKEND_ID)
    for instance_id in ids:
        assert version_of(instance_id) == "2.0.0"
        assert plugin_manager.get_plugin(instance_id).is_running()
        assert instance_id in backend_plugin_scheduler.get_registered_tasks()


@pytest.mark.parametrize("failing", ["dependency-stamp", "image-cache"])
def test_error_after_the_swap_does_not_fail_the_install(test_client, install, plugins_dir, failing):
    from app.services import plugin_image_service

    assert install(package("1.0.0", plugin_id=IMAGE_ID)).status_code == 200
    instance_id = create(test_client, "one", plugin_id=IMAGE_ID)

    def disk_full(*_):
        # The file install writes the stamp too, with the old copy still set aside.
        if not (plugins_dir / ".replaced").exists():
            raise OSError("disk full")

    if failing == "image-cache":
        broken = patch.object(plugin_image_service, "invalidate_cache", side_effect=disk_full)
    else:
        broken = patch("app.services.plugin_installer.write_dependency_stamp", disk_full)
    with broken:
        response = install(package("2.0.0", plugin_id=IMAGE_ID))

    assert response.status_code == 200, response.text
    assert plugin_manager.get_plugin(instance_id).is_running()
    assert_final(plugins_dir, "2.0.0", IMAGE_ID)


# What the user does during a reinstall is kept (M3, M4)


def test_edit_while_the_new_version_is_prepared(test_client, install, gate):
    assert install(package("1.0.0")).status_code == 200
    instance_id = create(test_client, "one", url="http://before")
    held = gate("2.0.0", "configure")

    reinstall = Background(lambda: install(package("2.0.0")))
    held.wait_reached()
    edit = test_client.put(
        f"/api/plugins/instances/{instance_id}",
        json={"config": {"url": "http://after"}, "name": "renamed"},
    )
    assert edit.status_code == 200
    held.released.set()

    assert reinstall.result().status_code == 200
    served = data(test_client, instance_id).json()
    assert (served["version"], served["url"]) == ("2.0.0", "http://after")
    assert plugin_manager.get_plugin(instance_id).name == "renamed"


def act_on(client, instance_id, action):
    url = f"/api/plugins/instances/{instance_id}"
    if action == "delete":
        return client.delete(url)
    if action == "disable":
        return client.put(url, json={"enabled": False})
    return client.post(f"{url}/{action}")


@pytest.mark.parametrize("action", ["stop", "disable", "delete"])
def test_stop_while_the_new_instance_starts(test_client, install, gate, action):
    assert install(package("1.0.0", plugin_id=BACKEND_ID)).status_code == 200
    instance_id = create(test_client, "one", plugin_id=BACKEND_ID)
    held = gate("2.0.0", "initialize")

    reinstall = Background(lambda: install(package("2.0.0", plugin_id=BACKEND_ID)))
    held.wait_reached()
    new = plugin_manager.get_plugin(instance_id)
    # Answered although the plugin is still starting.
    answer = Background(lambda: act_on(test_client, instance_id, action)).result()
    assert answer.status_code == 200, answer.text
    held.released.set()

    assert reinstall.result().status_code == 200
    assert reinstall.response.json()["not_started"] == []
    assert (new.is_running(), new.worker, new.client_open) == (False, False, False)
    assert instance_id not in backend_plugin_scheduler.get_registered_tasks()
    if action == "delete":
        assert plugin_manager.get_plugin(instance_id) is None
        subscribers = [pid for subs in event_system._subscribers.values() for pid, _ in subs]
        assert instance_id not in subscribers
        return
    # And it can be started again.
    if action == "stop":
        assert new.stopped_by_request
        assert act_on(test_client, instance_id, "start").status_code == 200
    else:
        enable = {"enabled": True}
        test_client.put(f"/api/plugins/instances/{instance_id}", json=enable)
    assert (new.is_running(), new.worker) == (True, True)


def test_start_while_the_new_instance_starts(test_client, install, gate):
    assert install(package("1.0.0")).status_code == 200
    instance_id = create(test_client, "one")
    held = gate("2.0.0", "initialize")

    reinstall = Background(lambda: install(package("2.0.0")))
    held.wait_reached()
    start = Background(lambda: act_on(test_client, instance_id, "start"))
    lock = plugin_manager.get_lifecycle_lock(instance_id)
    wait_for(lambda: lock._waiters or held.arrivals > 1, "the second start")
    held.released.set()

    assert start.result().status_code == 200
    assert reinstall.result().status_code == 200
    assert held.arrivals == 1
    assert data(test_client, instance_id).json()["version"] == "2.0.0"


# Instances that had no object come back (M5)


def test_reinstall_repairs_a_plugin_that_did_not_load(test_client, install, plugins_dir):
    assert install(package("1.0.0")).status_code == 200
    instance_id = create(test_client, "one", url="http://one")
    off = create(test_client, "off", enabled=False)
    # A start of Calvin on which the plugin does not load.
    for row in (instance_id, off):
        test_client.portal.call(plugin_manager.unregister, row)
    plugin_loader.unload_installed_plugin(SERVICE_ID)
    (plugins_dir / SERVICE_ID / "plugin.py").write_text("import not_there\n")
    plugin_loader.load_installed_plugins()
    assert plugin_loader.get_load_error(SERVICE_ID)

    assert install(package("2.0.0")).status_code == 200

    served = data(test_client, instance_id).json()
    assert (served["version"], served["url"]) == ("2.0.0", "http://one")
    assert plugin_manager.get_plugin(off) is None


def two_types(version):
    code = package(version)["plugin.py"]
    extra = code.split("class SwapService")[1]
    return f"{code}\n\nclass SwapExtra" + extra.replace(
        'type_id="swap_service"', 'type_id="swap_extra"'
    )


def test_instance_of_a_type_that_comes_back_starts(test_client, install):
    assert install(package("1.0.0", code=two_types("1.0.0"))).status_code == 200
    instance_id = create(test_client, "extra", plugin_id="swap_extra")
    assert install(package("2.0.0")).status_code == 200
    assert data(test_client, instance_id).status_code == 404

    assert install(package("3.0.0", code=two_types("3.0.0"))).status_code == 200

    assert data(test_client, instance_id).json()["version"] == "3.0.0"


# One change of the installed plugins at a time (M6)


def test_broken_install_behind_a_good_one(test_client, install, plugins_dir, gate, tmp_path):
    assert install(package("1.0.0")).status_code == 200
    instance_id = create(test_client, "one")
    held = gate("2.0.0", "configure")
    # Files, since this one is held in the child process that checks it.
    checking, hold_check = tmp_path / "checking", tmp_path / "hold-check"
    hold_check.touch()
    broken_code = f"""
import time
from pathlib import Path

Path({str(checking)!r}).touch()
while Path({str(hold_check)!r}).exists():
    time.sleep(0.01)
raise RuntimeError("broken")
"""

    good = Background(lambda: install(package("2.0.0")))
    held.wait_reached()
    broken = Background(lambda: install(package("3.0.0", code=broken_code)))
    wait_for(lambda: checking.exists() or waits_for_its_turn(), "the second install")
    held.released.set()
    wait_for(lambda: version_of(instance_id) == "2.0.0", "the swap")
    hold_check.unlink()

    assert good.result().status_code == 200
    assert broken.result().status_code == 400
    assert_final(plugins_dir, "2.0.0")
    assert data(test_client, instance_id).json()["version"] == "2.0.0"


def test_uninstall_waits_for_the_install(test_client, install, plugins_dir, gate):
    assert install(package("1.0.0")).status_code == 200
    instance_id = create(test_client, "one")
    held = gate("2.0.0", "configure")

    reinstall = Background(lambda: install(package("2.0.0")))
    held.wait_reached()
    uninstall = Background(lambda: test_client.delete(f"/api/plugins/installed/{SERVICE_ID}"))
    wait_for(lambda: uninstall.response is not None or waits_for_its_turn(), "the uninstall")
    assert uninstall.response is None
    held.released.set()

    assert reinstall.result().status_code == 200
    assert uninstall.result().status_code == 200
    assert on_disk() is None
    assert plugin_loader.get_plugin_class(SERVICE_ID) is None
    assert plugin_manager.get_plugin(instance_id) is None


def test_zip_install_waits_for_the_install(test_client, install, gate):
    assert install(package("1.0.0")).status_code == 200
    create(test_client, "one")
    held = gate("2.0.0", "configure")
    upload = io.BytesIO()
    with zipfile.ZipFile(upload, "w") as archive:
        for name, text in package("1.0.0", plugin_id=IMAGE_ID).items():
            archive.writestr(name, text)

    reinstall = Background(lambda: install(package("2.0.0")))
    held.wait_reached()
    zipped = Background(
        lambda: test_client.post(
            "/api/plugins/install", files={"file": ("image.zip", upload.getvalue())}
        )
    )
    wait_for(lambda: zipped.response is not None or waits_for_its_turn(), "the upload")
    assert zipped.response is None
    held.released.set()

    assert reinstall.result().status_code == 200
    assert zipped.result().status_code == 200


# The minor findings


def test_events_fetched_from_the_old_version_are_not_cached(test_client, install, gate):
    from app.services import plugin_calendar_service

    plugin_calendar_service._cache.clear()  # shared by every test in this process

    def titles():
        response = test_client.get(
            "/api/calendar/events",
            params={"start_date": "2026-06-01T00:00:00Z", "end_date": "2026-06-30T00:00:00Z"},
        )
        return [event["title"] for event in response.json()["events"]]

    assert install(package("1.0.0", plugin_id=CALENDAR_ID)).status_code == 200
    create(test_client, "one", plugin_id=CALENDAR_ID)
    held = gate("1.0.0", "fetch_events")
    fetch = Background(titles)
    held.wait_reached()
    assert install(package("2.0.0", plugin_id=CALENDAR_ID)).status_code == 200
    held.released.set()
    fetch.result()

    assert "from 2.0.0" in titles()
    assert "from 1.0.0" not in titles()


def test_images_listed_by_the_old_version_are_not_cached(test_client, install, gate):
    assert install(package("1.0.0", plugin_id=IMAGE_ID)).status_code == 200
    create(test_client, "one", plugin_id=IMAGE_ID)
    held = gate("1.0.0", "get_images")
    listing = Background(lambda: test_client.get("/api/images/list"))
    held.wait_reached()
    assert install(package("2.0.0", plugin_id=IMAGE_ID)).status_code == 200
    held.released.set()
    listing.result()

    current = test_client.get("/api/images/current").json()["image"]
    assert current["id"] == "picture-2.0.0"


def test_cancelled_request_does_not_leave_the_change_half_done(
    test_client, tmp_path, monkeypatch, plugins_dir, gate
):
    from app.api.routes.plugins import github

    monkeypatch.setattr(github, "settings", SimpleNamespace(is_dev_mode=True))

    def request(version):
        repo = tmp_path / version
        for name, text in package(version).items():
            target = repo / "demo" / name
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(text)
        return {"local_path": str(repo), "plugin_path": "demo", "force": True}

    assert test_client.post("/api/plugins/local/install", json=request("1.0.0")).status_code == 200
    instance_id = create(test_client, "one")
    held = gate("2.0.0", "configure")

    async def cancel_it():
        task = asyncio.create_task(github.install_plugin_from_local(request("2.0.0")))
        assert await asyncio.to_thread(held.reached.wait, 20)
        task.cancel()
        # The held plugin ignores the cancellation, so do not wait for it here.
        held.released.set()
        with pytest.raises(asyncio.CancelledError):
            await task

    test_client.portal.call(cancel_it)

    wait_for(
        lambda: (
            version_of(instance_id) == "2.0.0"
            and plugin_manager.get_plugin(instance_id).is_running()
        ),
        "the change to finish",
    )
    assert_final(plugins_dir, "2.0.0")


def test_response_names_the_instances_that_did_not_start(test_client, install):
    assert install(package("1.0.0", plugin_id=BACKEND_ID)).status_code == 200
    instance_id = create(test_client, "one", plugin_id=BACKEND_ID)

    response = install(
        package("2.0.0", plugin_id=BACKEND_ID, initialize="raise RuntimeError('down')")
    )

    assert response.status_code == 200
    assert response.json()["not_started"] == [instance_id]
    assert instance_id in response.json()["message"]


# Review round 2


def test_plugin_that_handles_its_own_network_timeout_starts(test_client, install, monkeypatch):
    """The photo plugins wait 30 s for their server, handle that and start anyway.

    Both limits at 1/50: the host's real one, and the 30 s inside the plugin.
    """
    scale = 1 / 50
    monkeypatch.setattr(
        manager_module, "PLUGIN_START_TIMEOUT", manager_module.PLUGIN_START_TIMEOUT * scale
    )
    initialize = f"""try:
            await asyncio.wait_for(asyncio.Event().wait(), {30 * scale})
        except TimeoutError:
            pass"""
    assert install(package("1.0.0")).status_code == 200
    instance_id = create(test_client, "one")

    response = install(package("2.0.0", initialize=initialize))

    assert response.json()["not_started"] == []
    assert plugin_manager.get_plugin(instance_id).is_running()
    assert act_on(test_client, instance_id, "stop").status_code == 200
    assert act_on(test_client, instance_id, "start").status_code == 200
    assert data(test_client, instance_id).json()["version"] == "2.0.0"


@pytest.mark.parametrize(
    "problem", ["raise RuntimeError('down')", "await asyncio.sleep(3600)"], ids=["raises", "hangs"]
)
def test_failed_start_closes_what_it_opened(test_client, install, short_timeouts, problem):
    initialize = f"""self.client_open = True
        type(self).opened = getattr(type(self), "opened", 0) + 1
        {problem}"""
    assert install(package("1.0.0")).status_code == 200
    instance_id = create(test_client, "one")

    response = install(package("2.0.0", initialize=initialize))

    assert response.json()["not_started"] == [instance_id]
    plugin = plugin_manager.get_plugin(instance_id)
    assert not plugin.client_open
    assert data(test_client, instance_id).status_code == 503
    assert type(plugin).opened == 2
    assert not plugin.client_open


def test_edit_is_kept_when_configure_does_not_answer(test_client, install, monkeypatch):
    configure = """if config.get("url") == "http://slow":
            await asyncio.sleep(3600)"""
    assert install(package("1.0.0", configure=configure)).status_code == 200
    instance_id = create(test_client, "one", url="http://before")
    monkeypatch.setattr(manager_module, "PLUGIN_START_TIMEOUT", 0.3)

    response = test_client.put(
        f"/api/plugins/{SERVICE_ID}", json={"_instance_id": instance_id, "url": "http://slow"}
    )

    assert response.status_code == 200, response.text
    assert rows(test_client)[0]["config"]["url"] == "http://slow"
    assert data(test_client, instance_id).json()["url"] == "http://slow"


def test_cancelled_github_install_runs_to_its_end(test_client, tmp_path, monkeypatch, plugins_dir):
    """Cancelled before the change had its turn, so before it read the downloaded files."""
    from app.api.routes.plugins import github

    upload = io.BytesIO()
    with zipfile.ZipFile(upload, "w") as archive:
        for name, text in package("1.0.0").items():
            archive.writestr(f"repo-main/demo/{name}", text)
    client = MagicMock()
    client.__aenter__ = AsyncMock(return_value=client)
    client.__aexit__ = AsyncMock(return_value=None)
    client.get = AsyncMock(return_value=MagicMock(status_code=200, content=upload.getvalue()))
    monkeypatch.setattr("httpx.AsyncClient", MagicMock(return_value=client))
    downloads = tmp_path / "downloads"
    downloads.mkdir()
    monkeypatch.setattr("tempfile.tempdir", str(downloads))

    async def cancel_it():
        async with reinstall_module._change_lock:
            task = asyncio.create_task(
                github.install_plugin_from_github(
                    {"repo_url": "https://github.com/user/repo", "plugin_path": "demo"}
                )
            )
            while not waits_for_its_turn():
                assert not task.done(), task.result()
                await asyncio.sleep(0.01)
            task.cancel()
            with pytest.raises(asyncio.CancelledError):
                await task

    test_client.portal.call(cancel_it)

    wait_for(lambda: plugin_loader.get_plugin_class(SERVICE_ID), "the change to finish")
    wait_for(lambda: not reinstall_module._tasks, "the change to finish")
    assert_final(plugins_dir, "1.0.0")
    assert list(downloads.iterdir()) == []
