"""Shutdowns that overlap with a cancelled, abandoned or replaced start (calvin-mtnf)."""

import asyncio

import pytest

from app.plugins import manager as manager_module
from app.plugins.manager import PluginManager
from app.plugins.protocols import BackendPlugin
from app.services import backend_scheduler as scheduler_module
from app.services.backend_scheduler import BackendPluginScheduler

pytestmark = pytest.mark.unit


class Held(BackendPlugin):
    """A backend plugin that waits in the hook named by ``hold`` until ``release`` is set."""

    def __init__(self, hold=None, swallow=False):
        super().__init__("one", "One", True)
        self.hold = hold
        self.swallow = swallow
        self.reached = asyncio.Event()
        self.release = asyncio.Event()
        self.client_open = False
        self.worker = False

    async def _at(self, hook):
        if hook != self.hold:
            return
        self.reached.set()
        while not self.release.is_set():
            try:
                await self.release.wait()
            except asyncio.CancelledError:
                if not self.swallow:
                    raise

    async def initialize(self):
        await self._at("initialize")
        self.client_open = True

    async def cleanup(self):
        self.client_open = False

    async def start_worker(self):
        await self._at("start_worker")
        self.worker = True

    async def stop_worker(self):
        await self._at("stop_worker")
        self.worker = False

    async def get_schedule_config(self):
        await self._at("get_schedule_config")
        return {"enabled": True, "interval": 3600}

    async def run_scheduled_task(self):
        return {"success": True}


@pytest.fixture
def scheduler(monkeypatch):
    scheduler = BackendPluginScheduler()
    monkeypatch.setattr(scheduler_module, "backend_plugin_scheduler", scheduler)
    return scheduler


@pytest.fixture
def manager(scheduler):
    return PluginManager()


async def reached(plugin):
    await asyncio.wait_for(plugin.reached.wait(), 5)


async def until(condition):
    async with asyncio.timeout(5):
        while not condition():
            await asyncio.sleep(0.01)


async def refresh(plugin):
    pass


async def test_shutdown_cancelled_midway_still_stops_the_old_worker(manager):
    old, new = Held(hold="stop_worker"), Held()
    await manager.register(old)
    assert await manager.start_plugin("one")
    manager.replace_instances([(old, new)], [], refresh)

    start = asyncio.create_task(manager.start_plugin("one"))
    await reached(old)
    start.cancel()
    with pytest.raises(asyncio.CancelledError):
        await start
    old.release.set()

    assert await manager.settle("one")
    assert (old.worker, new.worker) == (False, True)


@pytest.mark.parametrize("hook", ["initialize", "get_schedule_config"])
async def test_deleted_instance_leaves_the_job_of_its_successor(manager, scheduler, hook):
    old, new = Held(hold=hook), Held()
    await manager.register(old)
    start = asyncio.create_task(manager.start_plugin("one"))
    await reached(old)
    delete = asyncio.create_task(manager.remove_plugin("one"))
    await until(lambda: manager.get_plugin("one") is None)
    # As the create route does it: without the lifecycle lock.
    await manager.register(new)
    await new.initialize()
    new.start()
    await scheduler.register_plugin_tasks(new)

    old.release.set()
    await asyncio.gather(start, delete)

    assert (old.is_running(), old.client_open, old.worker) == (False, False, False)
    assert "one" in scheduler.get_registered_tasks()
    assert scheduler.get_task_owner("one") is new


@pytest.mark.parametrize("hook", ["initialize", "start_worker"])
async def test_abandoned_start_that_ends_later_is_cleaned_up(manager, monkeypatch, hook):
    monkeypatch.setattr(manager_module, "PLUGIN_START_TIMEOUT", 0.05)
    plugin = Held(hold=hook, swallow=True)
    await manager.register(plugin)
    await manager.start_plugin("one")
    await manager.stop_plugin("one")

    plugin.release.set()
    await until(lambda: not manager_module._abandoned_calls)

    assert (plugin.is_running(), plugin.client_open, plugin.worker) == (False, False, False)


async def test_abandoned_start_leaves_a_running_instance_alone(manager, monkeypatch):
    monkeypatch.setattr(manager_module, "PLUGIN_START_TIMEOUT", 0.05)
    plugin = Held(hold="initialize", swallow=True)
    await manager.register(plugin)
    assert not await manager.start_plugin("one")
    plugin.hold = None
    assert await manager.start_plugin("one")

    plugin.release.set()
    await until(lambda: not manager_module._abandoned_calls)

    assert (plugin.is_running(), plugin.client_open, plugin.worker) == (True, True, True)
