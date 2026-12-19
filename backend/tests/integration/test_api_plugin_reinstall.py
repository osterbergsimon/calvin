"""A forced reinstall serves the new version without a restart (calvin-e6kq).

Through the real install routes, with two small fixture plugins in two
versions: a service plugin with its own helper modules, and a backend plugin
with a worker, a schedule and an event subscription.
"""

import io
import json
import threading
import time
import zipfile
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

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

SERVICE_CODE = """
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
        {configure}

    async def initialize(self):
        {initialize}
        self.client_open = True

    async def cleanup(self):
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

HOLD_START = """while Path(self.config["hold_start"] or "/nope").exists():
            await asyncio.sleep(0.01)"""

BACKEND_CODE = """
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
        self.client_open = True

    async def cleanup(self):
        self.client_open = False

    async def start_worker(self):
        self.worker = True

    async def stop_worker(self):
        self.worker = False

    async def get_schedule_config(self):
        return {{"enabled": True, "interval": 3600}}

    async def run_scheduled_task(self):
        return {{"success": True}}

    async def get_subscribed_events(self):
        return ["swap_event_{version}", "swap_event"]

    async def handle_event(self, event_type, event_data):
        self.events.append(event_type)
"""


IMAGE_CODE = """
from app.plugins.definitions import PluginMetadata
from app.plugins.protocols import ImagePlugin


class SwapImage(ImagePlugin):
    metadata = PluginMetadata(type_id="{type_id}", name="Swap image", version="{version}")

    async def get_images(self):
        return [{{"id": "picture-{version}", "filename": "a.jpg", "source": self.plugin_id}}]

    async def get_image(self, image_id):
        return None

    async def get_image_data(self, image_id):
        return None

    async def scan_images(self):
        return await self.get_images()
"""

CALENDAR_CODE = """
from datetime import UTC, datetime

from app.models.calendar import CalendarEvent
from app.plugins.definitions import PluginMetadata
from app.plugins.protocols import CalendarPlugin


class SwapCalendar(CalendarPlugin):
    metadata = PluginMetadata(type_id="{type_id}", name="Swap calendar", version="{version}")

    async def fetch_events(self, start_date, end_date):
        day = datetime(2026, 6, 15, 12, tzinfo=UTC)
        return [
            CalendarEvent(
                id="event", title="from {version}", start=day, end=day, source=self.plugin_id
            )
        ]
"""

CODE = {
    SERVICE_ID: SERVICE_CODE,
    BACKEND_ID: BACKEND_CODE,
    IMAGE_ID: IMAGE_CODE,
    CALENDAR_ID: CALENDAR_CODE,
}


def package(
    version, *, plugin_id=SERVICE_ID, kind="status", configure="pass", initialize="pass", code=None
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
    yield directory
    for plugin_id in (SERVICE_ID, BACKEND_ID, IMAGE_ID, CALENDAR_ID):
        plugin_loader.unload_installed_plugin(plugin_id)


@pytest.fixture(params=["github", "local"])
def install(request, test_client, tmp_path, monkeypatch):
    """Force-install a package through one of the two routes that can."""

    def from_github(files):
        buffer = io.BytesIO()
        with zipfile.ZipFile(buffer, "w") as archive:
            for name, text in files.items():
                archive.writestr(f"repo-main/demo/{name}", text)
        http = AsyncMock()
        http.__aenter__.return_value = http
        http.get.return_value = MagicMock(status_code=200, content=buffer.getvalue())
        with patch("httpx.AsyncClient", return_value=http):
            return test_client.post(
                "/api/plugins/github/install",
                json={
                    "repo_url": "https://github.com/user/repo",
                    "plugin_path": "demo",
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
