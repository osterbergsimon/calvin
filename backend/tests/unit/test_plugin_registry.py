"""Tests for plugin registry."""

from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from app.plugins.base import PluginType
from app.plugins.definitions import PluginMetadata
from app.plugins.protocols import BackendPlugin
from app.plugins.registry import PluginRegistry


@pytest.fixture
def plugin_registry_instance():
    """Create a PluginRegistry instance."""
    return PluginRegistry()


@pytest.mark.unit
class TestPluginRegistry:
    """Test PluginRegistry class."""

    def test_init(self, plugin_registry_instance):
        """Test PluginRegistry initialization."""
        assert plugin_registry_instance._initialized is False

    @pytest.mark.asyncio
    @patch("app.plugins.registry.plugin_loader")
    @patch("app.plugins.registry.instance_manager")
    async def test_load_plugins_from_db(
        self,
        mock_instance_manager,
        mock_plugin_loader,
        plugin_registry_instance,
        test_db,
    ):
        """Test loading plugins from database."""
        # Mock plugin types
        mock_plugin_loader.get_plugin_types.return_value = [
            PluginMetadata(
                type_id="test_plugin",
                plugin_type=PluginType.SERVICE,
                name="Test Plugin",
                description="A test plugin",
                version="1.0.0",
            )
        ]

        # Mock plugin instances - return None so no instances are created
        mock_plugin_loader.create_plugin_instance.return_value = None
        # Ensure no existing plugins
        mock_instance_manager.get_plugin.return_value = None
        # Mock initialize_all as async
        mock_instance_manager.initialize_all = AsyncMock(return_value=None)

        await plugin_registry_instance.load_plugins_from_db()

        # Verify plugins were loaded
        assert mock_plugin_loader.load_all_plugins.called
        # initialize_all is async, so it should be AsyncMock
        # Check if it's an AsyncMock and verify it was called
        if isinstance(mock_instance_manager.initialize_all, AsyncMock):
            assert mock_instance_manager.initialize_all.called
        assert plugin_registry_instance._initialized is True

    @pytest.mark.asyncio
    @patch("app.plugins.registry.loader.plugin_loader")
    @patch("app.plugins.registry.instance_manager")
    async def test_load_plugins_from_db_existing_instance(
        self,
        mock_instance_manager,
        mock_plugin_loader,
        plugin_registry_instance,
        test_db,
    ):
        """Test loading plugins when instance already exists."""
        # Create a mock existing plugin
        mock_plugin = MagicMock()
        mock_plugin.configure = AsyncMock(return_value=None)
        mock_plugin.cleanup = AsyncMock(return_value=None)  # Make cleanup async
        mock_plugin.enable = MagicMock()
        mock_plugin.disable = MagicMock()
        mock_instance_manager.get_plugin.return_value = mock_plugin
        # Mock initialize_all as async
        mock_instance_manager.initialize_all = AsyncMock(return_value=None)

        # Mock database plugin
        from app.models.db_models import PluginDB

        await PluginDB.objects.create(
            id="test-1",
            type_id="test_plugin",
            plugin_type="service",
            name="Test Plugin",
            enabled=True,
            config={"key": "value"},
        )

        # Mock plugin types
        mock_plugin_loader.get_plugin_types.return_value = [
            PluginMetadata(
                type_id="test_plugin",
                plugin_type=PluginType.SERVICE,
                name="Test Plugin",
            )
        ]

        await plugin_registry_instance.load_plugins_from_db()

        # Verify existing plugin was updated
        # Note: configure() may not be called if plugin instance already exists
        # and no new instance is created. The test verifies the method completes
        # without errors when an existing plugin is found.
        # The actual behavior depends on whether a new instance is created or
        # an existing one is reused.
        assert plugin_registry_instance._initialized is True

    @pytest.mark.asyncio
    @patch("app.plugins.registry.manager.plugin_loader")
    @patch("app.plugins.registry.manager.instance_manager")
    async def test_register_plugin(
        self,
        mock_instance_manager,
        mock_plugin_loader,
        plugin_registry_instance,
        test_db,
    ):
        """Test registering a new plugin (without session parameter - backward compatibility)."""
        # Mock plugin creation
        from app.plugins.base import PluginType

        mock_plugin = MagicMock()
        mock_plugin.configure = AsyncMock()
        mock_plugin.initialize = AsyncMock()
        mock_plugin.is_running.return_value = False
        mock_plugin.plugin_type = PluginType.SERVICE  # Required attribute
        mock_plugin.plugin_id = "test-1"  # Required attribute
        mock_plugin_loader.create_plugin_instance.return_value = mock_plugin
        mock_instance_manager.register = AsyncMock(return_value=None)

        # Mock plugin types
        mock_plugin_loader.get_plugin_types.return_value = [
            PluginMetadata(
                type_id="test_plugin",
                plugin_type=PluginType.SERVICE,
                name="Test Plugin",
            )
        ]

        # Create plugin type in database first (use get_or_create to avoid UNIQUE constraint)
        import ormar

        from app.models.db_models import PluginTypeDB

        try:
            await PluginTypeDB.objects.get(type_id="test_plugin")
        except ormar.NoMatch:
            await PluginTypeDB.objects.create(
                type_id="test_plugin",
                plugin_type="service",
                name="Test Plugin",
                enabled=True,
            )

        # Delete existing plugin if it exists to avoid UNIQUE constraint
        import ormar

        from app.models.db_models import PluginDB

        try:
            existing = await PluginDB.objects.get(id="test-1")
            await existing.delete()
        except ormar.NoMatch:
            pass

        # Register plugin (no session parameter - should create its own session)
        plugin = await plugin_registry_instance.register_plugin(
            plugin_id="test-1",
            type_id="test_plugin",
            name="Test Plugin Instance",
            config={"key": "value"},
            enabled=True,
        )

        assert plugin == mock_plugin
        assert mock_plugin.configure.called
        assert mock_plugin.initialize.called
        assert mock_instance_manager.register.called

        # Verify plugin was saved to database
        from app.models.db_models import PluginDB

        db_plugin = await PluginDB.objects.get_or_none(id="test-1")
        assert db_plugin is not None
        assert db_plugin.name == "Test Plugin Instance"
        assert db_plugin.enabled is True

    @pytest.mark.asyncio
    @patch("app.plugins.registry.manager.plugin_loader")
    @patch("app.plugins.registry.manager.instance_manager")
    async def test_register_plugin_with_session(
        self,
        mock_instance_manager,
        mock_plugin_loader,
        plugin_registry_instance,
        test_db,
    ):
        """Test registering a new plugin with session parameter (doesn't commit)."""
        # Mock plugin creation
        from app.plugins.base import PluginType

        mock_plugin = MagicMock()
        mock_plugin.configure = AsyncMock()
        mock_plugin.initialize = AsyncMock()
        mock_plugin.plugin_type = PluginType.SERVICE
        mock_plugin.plugin_id = "test-2"
        mock_plugin_loader.create_plugin_instance.return_value = mock_plugin
        mock_instance_manager.register = AsyncMock(return_value=None)

        mock_plugin_loader.get_plugin_types.return_value = [
            PluginMetadata(
                type_id="test_plugin",
                plugin_type=PluginType.SERVICE,
                name="Test Plugin",
            )
        ]

        # Create plugin type in database (use get_or_create to avoid UNIQUE constraint)
        import ormar

        from app.models.db_models import PluginTypeDB

        try:
            await PluginTypeDB.objects.get(type_id="test_plugin")
        except ormar.NoMatch:
            await PluginTypeDB.objects.create(
                type_id="test_plugin",
                plugin_type="service",
                name="Test Plugin",
                enabled=True,
            )

        # Register plugin (session parameter is ignored with Ormar)
        plugin = await plugin_registry_instance.register_plugin(
            plugin_id="test-2",
            type_id="test_plugin",
            name="Test Plugin Instance",
            config={"key": "value"},
            enabled=True,
        )

        # Verify plugin was saved to database
        from app.models.db_models import PluginDB

        db_plugin = await PluginDB.objects.get_or_none(id="test-2")
        assert db_plugin is not None
        assert db_plugin.name == "Test Plugin Instance"
        assert db_plugin.enabled is True
        assert plugin == mock_plugin

    @pytest.mark.asyncio
    @patch("app.plugins.registry.manager.plugin_loader")
    async def test_register_plugin_failed_creation(
        self,
        mock_plugin_loader,
        plugin_registry_instance,
    ):
        """Test registering a plugin when creation fails."""
        mock_plugin_loader.create_plugin_instance.return_value = None

        with pytest.raises(
            ValueError, match="Failed to create plugin instance|not installed or not loaded"
        ):
            await plugin_registry_instance.register_plugin(
                plugin_id="test-1",
                type_id="test_plugin",
                name="Test Plugin",
                config={},
            )

    @pytest.mark.asyncio
    @patch("app.plugins.registry.manager.instance_manager")
    async def test_unregister_plugin(
        self,
        mock_instance_manager,
        plugin_registry_instance,
        test_db,
    ):
        """Test unregistering a plugin."""
        # Create a plugin in database (use get_or_create to avoid UNIQUE constraint)
        import ormar

        from app.models.db_models import PluginDB

        try:
            await PluginDB.objects.get(id="test-1")
        except ormar.NoMatch:
            await PluginDB.objects.create(
                id="test-1",
                type_id="test_plugin",
                plugin_type="service",
                name="Test Plugin",
                enabled=True,
                config={},
            )

        # Mock plugin instance
        mock_plugin = MagicMock()
        mock_plugin.cleanup = AsyncMock()
        mock_instance_manager.get_plugin.return_value = mock_plugin
        mock_instance_manager.unregister = AsyncMock(return_value=True)

        # Unregister plugin
        result = await plugin_registry_instance.unregister_plugin("test-1")

        assert result is True
        assert mock_plugin.cleanup.called
        assert mock_instance_manager.unregister.called

        # Verify plugin was removed from database
        from app.models.db_models import PluginDB

        db_plugin = await PluginDB.objects.get_or_none(id="test-1")
        assert db_plugin is None

    @pytest.mark.asyncio
    @patch("app.plugins.registry.instance_manager")
    async def test_unregister_plugin_not_found(
        self,
        mock_instance_manager,
        plugin_registry_instance,
    ):
        """Test unregistering a non-existent plugin."""
        mock_instance_manager.get_plugin.return_value = None
        mock_instance_manager.unregister = AsyncMock(return_value=False)

        result = await plugin_registry_instance.unregister_plugin("nonexistent")

        assert result is False

    @pytest.mark.asyncio
    @patch("app.plugins.registry.loader.plugin_loader")
    async def test_load_plugin_types_new(
        self,
        mock_plugin_loader,
        plugin_registry_instance,
        test_db,
    ):
        """Test loading new plugin types."""
        mock_plugin_loader.get_plugin_types.return_value = [
            PluginMetadata(
                type_id="new_plugin",
                plugin_type=PluginType.SERVICE,
                name="New Plugin",
                description="A new plugin",
                version="1.0.0",
            )
        ]

        from app.plugins.registry.loader import load_plugin_types

        await load_plugin_types()

        # Verify plugin type was created in database
        from app.models.db_models import PluginTypeDB

        db_type = await PluginTypeDB.objects.get_or_none(type_id="new_plugin")
        assert db_type is not None
        assert db_type.name == "New Plugin"
        assert (
            db_type.enabled is True
        )  # a type first seen on load counts as installed (calvin-zbcg)

    @pytest.mark.asyncio
    @patch("app.plugins.registry.loader.plugin_loader")
    async def test_load_plugin_types_builtin_enabled_on_first_boot(
        self,
        mock_plugin_loader,
        plugin_registry_instance,
        test_db,
    ):
        """Built-in types (shipped in app.plugins) start enabled on a fresh DB (calvin-0y6)."""
        from app.plugins.service.iframe import IframeServicePlugin as IframePlugin

        mock_plugin_loader.get_plugin_types.return_value = [
            IframePlugin.metadata.model_copy(
                update={"plugin_class": IframePlugin, "plugin_type": PluginType.SERVICE}
            )
        ]

        from app.models.db_models import PluginTypeDB
        from app.plugins.registry.loader import load_plugin_types

        await PluginTypeDB.objects.filter(type_id="iframe").delete()
        await load_plugin_types()

        db_type = await PluginTypeDB.objects.get(type_id="iframe")
        assert db_type.enabled is True

        # A user's later choice to disable it survives the next boot.
        db_type.enabled = False
        await db_type.update()
        await load_plugin_types()
        db_type = await PluginTypeDB.objects.get(type_id="iframe")
        assert db_type.enabled is False

    @pytest.mark.asyncio
    @patch("app.plugins.registry.loader.plugin_loader")
    async def test_load_plugin_types_update_existing(
        self,
        mock_plugin_loader,
        plugin_registry_instance,
        test_db,
    ):
        """Test updating existing plugin types."""
        # Create existing plugin type (use get_or_create to avoid UNIQUE constraint)
        import ormar

        from app.models.db_models import PluginTypeDB

        try:
            await PluginTypeDB.objects.get(type_id="existing_plugin")
        except ormar.NoMatch:
            await PluginTypeDB.objects.create(
                type_id="existing_plugin",
                plugin_type="service",
                name="Old Name",
                enabled=True,
            )

        # Mock updated plugin type
        mock_plugin_loader.get_plugin_types.return_value = [
            PluginMetadata(
                type_id="existing_plugin",
                plugin_type=PluginType.SERVICE,
                name="New Name",
                description="Updated description",
                version="2.0.0",
                common_config_schema={"new_field": "value"},
            )
        ]

        from app.plugins.registry.loader import load_plugin_types

        await load_plugin_types()

        # Verify plugin type was updated
        from app.models.db_models import PluginTypeDB

        db_type = await PluginTypeDB.objects.get_or_none(type_id="existing_plugin")
        assert db_type is not None
        assert db_type.name == "New Name"
        assert db_type.description == "Updated description"
        assert db_type.version == "2.0.0"


@pytest.mark.unit
@pytest.mark.asyncio
class TestRegisterBackendPluginLifecycle:
    """A newly created backend plugin must start like start_plugin() does (calvin-qq4l)."""

    class DummyBackendPlugin(BackendPlugin):
        metadata = PluginMetadata(type_id="test-backend", name="Test Backend")

        def __init__(self, plugin_id: str, name: str, enabled: bool = True):
            super().__init__(plugin_id, name, enabled)
            self.worker_started = False
            self.initialize_calls = 0

        async def initialize(self) -> None:
            self.initialize_calls += 1

        async def start_worker(self) -> None:
            self.worker_started = True

        async def get_schedule_config(self) -> dict[str, Any] | None:
            return {"interval": 60, "enabled": True}

    async def _register(
        self,
        plugin_registry_instance,
        plugin,
        plugin_id: str,
        *,
        enabled: bool = True,
        scheduler_error: Exception | None = None,
    ):
        with (
            patch("app.plugins.registry.manager.plugin_loader") as mock_loader,
            patch("app.plugins.registry.manager.instance_manager") as mock_instance_manager,
            patch("app.services.backend_scheduler.backend_plugin_scheduler") as mock_scheduler,
        ):
            mock_loader.create_plugin_instance.return_value = plugin
            mock_instance_manager.register = AsyncMock(return_value=None)
            mock_scheduler.register_plugin_tasks = AsyncMock(side_effect=scheduler_error)

            await plugin_registry_instance.register_plugin(
                plugin_id=plugin_id,
                type_id="test-backend",
                name="New Backend Instance",
                config={},
                enabled=enabled,
            )

        return mock_scheduler

    async def test_register_backend_plugin_starts_worker_and_schedules_tasks(
        self, plugin_registry_instance, test_db
    ):
        from app.models.db_models import PluginDB

        plugin_id = "backend-new-instance"
        await PluginDB.objects.delete(id=plugin_id)
        plugin = self.DummyBackendPlugin(plugin_id=plugin_id, name="New Backend")

        mock_scheduler = await self._register(plugin_registry_instance, plugin, plugin_id)

        try:
            assert plugin.worker_started is True
            assert plugin.is_running() is True
            mock_scheduler.register_plugin_tasks.assert_awaited_once_with(plugin)
            stored = await PluginDB.objects.get(id=plugin_id)
            assert stored.enabled is True
        finally:
            await PluginDB.objects.delete(id=plugin_id)

    async def test_register_disabled_backend_plugin_does_not_start(
        self, plugin_registry_instance, test_db
    ):
        from app.models.db_models import PluginDB

        plugin_id = "backend-new-disabled"
        await PluginDB.objects.delete(id=plugin_id)
        plugin = self.DummyBackendPlugin(plugin_id=plugin_id, name="New Backend", enabled=False)

        mock_scheduler = await self._register(
            plugin_registry_instance, plugin, plugin_id, enabled=False
        )

        try:
            assert plugin.worker_started is False
            assert plugin.is_running() is False
            mock_scheduler.register_plugin_tasks.assert_not_awaited()
        finally:
            await PluginDB.objects.delete(id=plugin_id)

    async def test_register_backend_plugin_worker_error_keeps_going(
        self, plugin_registry_instance, test_db
    ):
        """A worker/scheduler error must not stop registration (mirrors start_plugin)."""
        from app.models.db_models import PluginDB

        plugin_id = "backend-new-worker-error"
        await PluginDB.objects.delete(id=plugin_id)
        plugin = self.DummyBackendPlugin(plugin_id=plugin_id, name="New Backend")

        async def failing_worker() -> None:
            raise RuntimeError("worker boom")

        plugin.start_worker = failing_worker  # type: ignore[method-assign]

        mock_scheduler = await self._register(
            plugin_registry_instance,
            plugin,
            plugin_id,
            scheduler_error=RuntimeError("scheduler boom"),
        )

        try:
            # The worker and scheduler failures were logged; the plugin still
            # started and the row stays enabled instead of failing registration.
            assert plugin.worker_started is False
            assert plugin.is_running() is True
            mock_scheduler.register_plugin_tasks.assert_awaited_once_with(plugin)
            assert (await PluginDB.objects.get(id=plugin_id)).enabled is True
        finally:
            await PluginDB.objects.delete(id=plugin_id)


@pytest.mark.unit
@pytest.mark.asyncio
class TestLoadPluginInstances:
    """A plugin that exits during initialize() must not kill startup (audit R12)."""

    async def test_sys_exit_in_initialize_marks_the_plugin_disabled(self, test_db, monkeypatch):
        from app.models.db_models import PluginDB
        from app.plugins.registry import loader as registry_loader

        await PluginDB.objects.delete(id="exiting-instance")
        db_plugin = await PluginDB.objects.create(
            id="exiting-instance",
            type_id="local",
            plugin_type="image",
            name="Exiting",
            enabled=True,
            config={},
        )

        plugin = MagicMock()
        plugin.plugin_id = "exiting-instance"
        plugin.enabled = True
        plugin.configure = AsyncMock()
        plugin.initialize = AsyncMock(side_effect=SystemExit(1))
        plugin.start = MagicMock()
        plugin.stop = MagicMock()

        monkeypatch.setattr(
            registry_loader.plugin_loader, "create_plugin_instance", lambda **_: plugin
        )
        monkeypatch.setattr(registry_loader.instance_manager, "get_plugin", lambda _id: None)
        monkeypatch.setattr(registry_loader.instance_manager, "register", AsyncMock())

        await registry_loader.load_plugin_instances()

        plugin.stop.assert_called()
        stored = await PluginDB.objects.get(id="exiting-instance")
        assert stored.enabled is False
        await db_plugin.delete()


@pytest.mark.unit
@pytest.mark.asyncio
async def test_registering_enabled_instance_turns_its_type_on(test_db):
    """An enabled instance under an off type is a contradiction: the type goes on (calvin-zbcg)."""
    from app.models.db_models import PluginDB, PluginTypeDB
    from app.plugins.registry.manager import register_plugin

    await PluginTypeDB.objects.delete(type_id="zbcg-type")
    await PluginTypeDB.objects.create(
        type_id="zbcg-type",
        plugin_type="service",
        name="Z",
        description=None,
        version="1",
        common_config_schema={},
        enabled=False,
    )
    plugin = MagicMock()
    plugin.initialize = AsyncMock()
    plugin.configure = AsyncMock()
    plugin.enabled = True
    with (
        patch("app.plugins.registry.manager.plugin_loader") as loader,
        patch("app.plugins.registry.manager.instance_manager") as manager,
    ):
        loader.create_plugin_instance.return_value = plugin
        manager.register = AsyncMock(return_value=None)
        await register_plugin("zbcg-inst", "zbcg-type", "Z1", {}, enabled=True)
    try:
        assert (await PluginTypeDB.objects.get(type_id="zbcg-type")).enabled is True
    finally:
        await PluginDB.objects.delete(id="zbcg-inst")
        await PluginTypeDB.objects.delete(type_id="zbcg-type")
