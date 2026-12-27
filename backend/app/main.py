"""Main FastAPI application entry point."""

import asyncio
import logging
import os
import sys
import time
from collections.abc import Sequence
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

from fastapi.responses import JSONResponse  # noqa: E402

# Configure loguru for better, simpler logging
from loguru import logger

# Configure logging FIRST, before any other imports that might trigger database initialization
# Import settings first to get log level
from app import __version__
from app.config import settings

# Remove loguru's default handler and configure our own
logger.remove()

# Map settings log level to loguru levels
log_level_map = {
    "DEBUG": "DEBUG",
    "INFO": "INFO",
    "WARNING": "WARNING",
    "ERROR": "ERROR",
    "CRITICAL": "CRITICAL",
}
log_level = log_level_map.get(settings.log_level.upper(), "INFO")

# Add handler with our desired format. ``diagnose`` annotates each traceback
# frame with its local values, and pairing frames hold screen secrets and
# install codes, so it must stay off (the message patcher never sees them).
LOGURU_SINK_OPTIONS: dict[str, Any] = {
    "level": log_level,
    "colorize": True,  # Enable colors for better readability
    "diagnose": False,
}
logger.add(
    sys.stderr,
    format=(
        "<green>{time:YYYY-MM-DD HH:mm:ss}</green> | "
        "<level>{level: <8}</level> | "
        "<cyan>{name}</cyan>:<cyan>{function}</cyan>:<cyan>{line}</cyan> - "
        "<level>{message}</level>"
    ),
    **LOGURU_SINK_OPTIONS,
)


# Intercept standard logging and redirect to loguru
#
# WHY WE NEED THIS:
# Many third-party libraries (SQLAlchemy, FastAPI, uvicorn, httpx, etc.) use Python's
# standard logging module, not loguru. Without InterceptHandler, those library logs would
# go through standard logging with its own format/handlers, creating inconsistent output.
#
# InterceptHandler catches ALL standard logging calls and redirects them to loguru, so:
# - All logs use the same format and handlers (unified output)
# - All logs respect our log level configuration
# - We get consistent log formatting across the entire application
#
# This is especially important for SQLAlchemy query logs, FastAPI request logs, etc.
class InterceptHandler(logging.Handler):
    """Intercept standard logging messages and route them to loguru."""

    def emit(self, record):
        # Map standard logging numeric levels to loguru level names
        level_map = {
            logging.DEBUG: "DEBUG",
            logging.INFO: "INFO",
            logging.WARNING: "WARNING",
            logging.ERROR: "ERROR",
            logging.CRITICAL: "CRITICAL",
        }
        # Get loguru level name from the numeric level
        level_name = level_map.get(record.levelno, "INFO")

        # Find the caller frame that's not in logging module
        try:
            frame = sys._getframe(6)  # Skip logging internals
            depth = 6
            while frame and frame.f_code.co_filename == logging.__file__:
                frame = frame.f_back
                depth += 1
        except (ValueError, AttributeError):
            depth = 0

        # Use loguru's opt to log with proper exception info and depth
        # Import logger here to avoid circular import issues
        from loguru import logger as loguru_logger

        loguru_logger.opt(depth=depth, exception=record.exc_info).log(
            level_name, record.getMessage()
        )


# Set up standard logging interception for compatibility
logging.basicConfig(handlers=[InterceptHandler()], level=0, force=True)

# Configure SQL-related stdlib loggers to flow through InterceptHandler.
# CALVIN_SQL_ECHO=1 turns on SQL statement logging without editing this file.
# Runtime queries go Ormar -> `databases` lib -> aiosqlite, so `databases` is
# the useful logger; SQLAlchemy loggers cover metadata.create_all() in init.
# Must be done BEFORE database.py is imported (which creates the engine).
_sql_log_level = logging.DEBUG if os.environ.get("CALVIN_SQL_ECHO") == "1" else logging.WARNING
for sql_logger_name in (
    "databases",
    "sqlalchemy.engine",
    "sqlalchemy.pool",
    "sqlalchemy.dialects",
):
    sql_logger = logging.getLogger(sql_logger_name)
    sql_logger.setLevel(_sql_log_level)
    sql_logger.handlers = [InterceptHandler()]
    sql_logger.propagate = False

logger.info(f"Loguru logging configured with level: {log_level}")

from fastapi import Depends, FastAPI, HTTPException, Request  # noqa: E402
from fastapi.encoders import jsonable_encoder  # noqa: E402
from fastapi.exceptions import RequestValidationError  # noqa: E402
from fastapi.middleware.cors import CORSMiddleware  # noqa: E402
from starlette.exceptions import HTTPException as StarletteHTTPException  # noqa: E402
from starlette.routing import Route  # noqa: E402

from app.api.routes import (  # noqa: E402
    backup,
    calendar,
    config,
    demo,
    health,
    holidays,
    images,
    keyboard,
    kiosk_pairing,
    kiosks,
    plugins,
    security,
    share,
    system,
    themes,
)
from app.mcp_server.gateway import mcp_gateway  # noqa: E402
from app.security.install import apply_startup_admin_password, install_security  # noqa: E402
from app.security.route_policy import enforce_route_policy  # noqa: E402
from app.services.frontend_static import register_frontend_static_routes  # noqa: E402
from app.services.scheduler import calendar_scheduler  # noqa: E402
from app.utils.db_retry import retry_on_db_locked  # noqa: E402

# Plugin classes are auto-discovered by the loader when modules are imported

# Use loguru logger (already imported at top of file)


async def _initialize_database():
    """Initialize database and run migrations."""
    from app.database import database
    from app.utils.db_init import initialize_database

    await initialize_database(settings.database_path, database=database, run_migrations=True)
    logger.info("Database initialized and migrations completed")


@retry_on_db_locked(max_retries=5, initial_delay=0.1, max_delay=1.0)
async def _wants_default_instance(type_id: str) -> bool:
    """Whether the plugin type is on (or not stored yet) and has no instance."""
    from app.models.db_models import PluginDB, PluginTypeDB

    plugin_type = await PluginTypeDB.objects.get_or_none(type_id=type_id)
    if plugin_type and not plugin_type.enabled:
        return False
    return await PluginDB.objects.get_or_none(type_id=type_id) is None


async def _create_default_plugin_instance(
    plugin_registry, type_id: str, plugin_id: str, name: str, config: dict
):
    """Create a default plugin instance if the plugin type is enabled and no instance exists."""
    try:
        if not await _wants_default_instance(type_id):
            return
        logger.info(f"Creating default {name} plugin instance...")
        await plugin_registry.register_plugin(
            plugin_id=plugin_id,
            type_id=type_id,
            name=name,
            config=config,
            enabled=True,
        )
        logger.info(f"Default {name} plugin instance created")
    except Exception as e:
        logger.warning(f"Failed to create default {name} instance: {e}")


async def _initialize_plugins():
    """Load plugins from database and create default instances."""
    from app.plugins.registry import plugin_registry

    await plugin_registry.load_plugins_from_db()
    logger.info("Loaded plugins from database")

    # Auto-create default instances for image plugins if enabled and no instance exists.
    # Local images store under settings.image_dir (IMAGE_DIR / data dir), so the
    # instance config carries no path of its own.
    await _create_default_plugin_instance(
        plugin_registry,
        type_id="local",
        plugin_id="local-images",
        name="Local Images",
        config={},
    )


DEFAULT_KEYBOARD_MAPPINGS = {
    "KEY_1": "generic_prev",
    "KEY_2": "generic_expand_close",
    "KEY_3": "generic_next",
    "KEY_4": "region_next",
    "KEY_5": "screen_prev",
    "KEY_6": "screen_next",
    "KEY_7": "mode_settings",
    "KEY_SPACE": "photos_toggle_pause",
}


@retry_on_db_locked(max_retries=5, initial_delay=0.1, max_delay=1.0)
async def _add_default_keyboard_mappings() -> None:
    from app.services.keyboard_mapping_service import keyboard_mapping_service

    if not await keyboard_mapping_service.get_mappings():
        await keyboard_mapping_service.set_mappings(DEFAULT_KEYBOARD_MAPPINGS)
        logger.info("Initialized default keyboard mappings")


async def _initialize_keyboard_mappings():
    """Seed the default keyboard mapping if none exist. Never stops startup."""
    try:
        await _add_default_keyboard_mappings()
    except Exception as e:
        logger.warning(f"Could not check the key mapping; the next start tries again: {e}")


async def _initialize_image_service():
    """Initialize plugin image service and perform initial scan."""
    from app.services.plugin_image_service import PluginImageService

    plugin_image_service = PluginImageService()
    await plugin_image_service.scan_images()
    plugin_image_count = len(await plugin_image_service.get_images())
    logger.info(f"Plugin image service initialized: {plugin_image_count} images found")


# Warm-up work that makes network calls with long timeouts (image scan, calendar
# preload) runs after startup instead of blocking it, so /api/health answers
# immediately (audit R8). The set keeps a reference to each running task; a
# task removed from it would be a candidate for garbage collection mid-flight.
_startup_tasks: set[asyncio.Task] = set()


def _track_startup_task(name: str, coro) -> asyncio.Task:
    """Run a coroutine as a tracked background task and log any failure."""
    task = asyncio.create_task(coro, name=name)
    _startup_tasks.add(task)

    def _on_done(done: asyncio.Task) -> None:
        _startup_tasks.discard(done)
        if done.cancelled():
            return
        exc = done.exception()
        if exc is not None:
            logger.opt(exception=exc).error("Startup warm-up task {} failed: {}", name, exc)

    task.add_done_callback(_on_done)
    return task


async def _warm_up_calendar() -> None:
    """Preload the current and adjacent months into the calendar cache."""
    from app.services import plugin_calendar_service

    await plugin_calendar_service.preload_months(months_to_preload=1)
    logger.info("Calendar months preloaded")


def _start_warmup_tasks() -> list[asyncio.Task]:
    """Start the post-startup cache warm-ups and return their tasks."""
    return [
        _track_startup_task("startup-image-scan", _initialize_image_service()),
        _track_startup_task("startup-calendar-preload", _warm_up_calendar()),
    ]


async def _cancel_startup_tasks() -> None:
    """Cancel warm-up tasks still running at shutdown."""
    pending = [task for task in _startup_tasks if not task.done()]
    for task in pending:
        task.cancel()
    if pending:
        await asyncio.gather(*pending, return_exceptions=True)


async def _initialize_default_config():
    """Initialize default configuration values if not present.

    Never stops startup: when the stored settings cannot be read, or a default
    cannot be written, the rest is left for the next start.
    """
    import json

    from app.services.config_service import config_service
    from app.services.kiosk_registry import PHOTO_FRAME_DEFAULTS

    # Define all default config values
    default_configs = {
        "orientation": "landscape",
        "apply_display_rotation": True,
        "calendar_split": 70.0,
        "dashboard_layout": {
            "version": 1,
            "preset": "split_two",
            "regions": [
                {"id": "region-1", "kind": "calendar", "size": 70},
                {"id": "region-2", "kind": "photos", "serviceId": None, "size": 30},
            ],
        },
        "dashboard_screens": {
            "version": 2,
            "activeScreenId": "screen-home",
            "screens": [
                {
                    "id": "screen-home",
                    "name": "Home",
                    "layout": {
                        "version": 1,
                        "preset": "split_two",
                        "regions": [
                            {"id": "region-1", "kind": "calendar", "serviceId": None, "size": 70},
                            {"id": "region-2", "kind": "photos", "serviceId": None, "size": 30},
                        ],
                    },
                    "activeRegionId": "region-1",
                }
            ],
        },
        "photo_frame_enabled": PHOTO_FRAME_DEFAULTS["photoFrameEnabled"],
        "photo_frame_timeout": PHOTO_FRAME_DEFAULTS["photoFrameTimeout"],
        "config_poll_interval": 30,  # 30 seconds
        "show_ui": True,
        "photo_rotation_interval": 30,  # 30 seconds
        "time_format": "24h",  # '12h' or '24h'
        "mode_indicator_timeout": 5,  # 5 seconds
        "keyboard_feedback_enabled": True,
        "keyboard_feedback_mode": "normal",
        "week_start_day": 1,  # Monday
        "show_week_numbers": False,
        "theme_mode": "auto",
        "dark_mode_start": 18,  # 6 PM
        "dark_mode_end": 6,  # 6 AM
        "display_schedule_enabled": False,
        "reboot_combo_key1": "KEY_1",
        "reboot_combo_key2": "KEY_7",
        "reboot_combo_duration": 10000,  # 10 seconds
        "display_timeout_enabled": False,
        "display_timeout": 0,  # 0 = never
        "image_display_mode": "smart",
        "randomize_images": "false",
        # Stored as a JSON string
        "display_schedule": json.dumps(
            [
                {"day": i, "enabled": True, "onTime": "06:00", "offTime": "22:00"}
                for i in range(7)  # 0=Monday, 6=Sunday
            ]
        ),
    }

    try:
        await config_service.add_missing(default_configs)
    except Exception as e:
        logger.warning(f"Could not add the default settings; the next start tries again: {e}")


async def _run_startup_copy(copy_to_screens) -> None:
    """Run a one-time copy of household values onto the screens.

    Never stops startup: a copy that fails is not marked done, so the next start
    tries again.
    """
    try:
        await copy_to_screens()
    except Exception as e:
        logger.warning(
            f"{copy_to_screens.__name__} did not finish; the next start tries again: {e}"
        )


async def _restore_on_start():
    """Seed a fresh install from CALVIN_RESTORE_FROM or <backup dir>/restore-on-start.*.

    Runs after plugins load and before defaults, so defaults only fill what
    the backup does not set. Never raises (see app.services.backup.seed).
    """
    from app.services.backup.seed import restore_on_start

    outcome = await restore_on_start()
    if outcome != "none":
        logger.info(f"Restore on start: {outcome}")


async def _start_schedulers():
    """Start background schedulers."""
    from app.services.backend_scheduler import backend_plugin_scheduler
    from app.services.display_power_service import display_power_service

    await calendar_scheduler.start()
    # Log message is now handled in scheduler.start()

    if await display_power_service.start():
        logger.info("Display power scheduler started")

    # Start backend plugin scheduler (plugins will register their tasks on initialization)
    await backend_plugin_scheduler.start()

    from app.services.backup.store import auto_backup_scheduler

    await auto_backup_scheduler.start()


async def _sync_display_orientation():
    """Sync display orientation with config (on Raspberry Pi, if enabled)."""
    from app.utils.host_control import host_control_enabled

    if not host_control_enabled():
        # A dev backend or container does not own the screen; xrandr would hit
        # the developer's desktop instead (calvin-hhok).
        logger.info("CALVIN_HOST_CONTROL is off - skipping startup display orientation sync")
        return

    from app.utils.platform import has_x11

    if not await asyncio.to_thread(has_x11):
        # Mode B (remote/display-less backend): the device-side display-agent owns
        # orientation. Skip the backend-local xrandr sync instead of failing on it.
        logger.debug(
            "No local X display; skipping backend orientation sync (device-side agent owns it)"
        )
        return

    from app.services.config_service import config_service
    from app.services.display_orientation_service import display_orientation_service

    try:
        apply_rotation = await config_service.get_value("apply_display_rotation", True)
        if apply_rotation:
            result = await display_orientation_service.sync_with_config()
            if result.get("success"):
                logger.info(f"Display orientation synced: {result.get('message')}")
            elif result.get("message") and "Not running on Raspberry Pi" not in result.get(
                "message", ""
            ):
                logger.info(f"Display orientation sync: {result.get('message')}")
        else:
            logger.info("Display rotation is disabled - skipping physical display rotation")
    except Exception as e:
        # Don't fail startup if orientation sync fails
        logger.warning(f"Failed to sync display orientation on startup: {e}")


# Theme sync removed - themes are loaded from filesystem on-demand
# No database storage needed for themes.


async def _shutdown_services():
    """Shutdown all services and schedulers."""
    from app.plugins.manager import plugin_manager
    from app.services.backend_scheduler import backend_plugin_scheduler
    from app.services.display_power_service import display_power_service

    await _cancel_startup_tasks()

    await display_power_service.stop()
    logger.info("Display power scheduler stopped")

    calendar_scheduler.stop()
    logger.info("Calendar scheduler stopped")

    # Stop backend plugin scheduler (cleanup scheduled tasks)
    backend_plugin_scheduler.stop()

    from app.services.backup.store import auto_backup_scheduler

    auto_backup_scheduler.stop()

    await plugin_manager.cleanup_all()
    logger.info("Plugins cleaned up")


def _ensure_kiosk_signing_key():
    """Create the kiosk update signing key at startup (best-effort).

    Settings shows its fingerprint and the installer pins its public half, so it
    must exist before the first screen contacts the server.
    """
    from app.services import kiosk_bundle

    try:
        path = kiosk_bundle.ensure_signing_key()
        logger.info(f"Kiosk update signing key: {path.resolve()}")
    except Exception as e:
        logger.warning(f"Could not create kiosk signing key: {e}")


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Lifespan context manager for startup/shutdown."""
    from app.database import connect_db, disconnect_db
    from app.utils.legacy_data import migrate_legacy_data

    # Startup
    try:
        logger.info("Starting application lifecycle...")
        # Before the DB opens and the kiosk key is created: an install whose
        # data root moved off <backend>/data gets its old files copied over.
        migrate_legacy_data(settings)
        await connect_db()
        logger.info("Database connected")
        await _initialize_database()
        logger.info("Database initialized")
        # CALVIN_ADMIN_PASSWORD always wins, before anything that could serve.
        apply_startup_admin_password()
        await _initialize_plugins()
        logger.info("Plugins initialized")
        await _restore_on_start()
        await _initialize_keyboard_mappings()
        logger.info("Keyboard mappings initialized")
        await _initialize_default_config()
        logger.info("Default config initialized")
        from app.services.config_service import config_service
        from app.services.kiosk_registry import (
            clear_mode_mismatched_commands,
            migrate_drop_invalid_modes,
            migrate_global_photo_frame,
            migrate_global_room_name,
            migrate_global_screen_controls,
            migrate_strip_screen_now,
        )
        from app.services.legacy_mode_themes import migrate_legacy_mode_themes

        await _run_startup_copy(migrate_global_room_name)
        await _run_startup_copy(migrate_global_screen_controls)
        await _run_startup_copy(migrate_global_photo_frame)
        await migrate_strip_screen_now()
        # The restore warning promises a restart retries these two; both are
        # idempotent and read only, so a normal start is the retry (calvin-25g9).
        await migrate_drop_invalid_modes()
        await clear_mode_mismatched_commands(await config_service.get_config())
        await migrate_legacy_mode_themes()
        logger.info("Per-screen migrations checked")
        await _start_schedulers()
        logger.info("Schedulers started")
        await _sync_display_orientation()
        logger.info("Display orientation synced")
        _ensure_kiosk_signing_key()
        # Image scan and calendar preload make slow network calls; run them
        # after startup so the app answers /api/health immediately (audit R8).
        warmup_tasks = _start_warmup_tasks()
        logger.info(f"Started {len(warmup_tasks)} background warm-up task(s)")
        # Themes are loaded from filesystem on-demand - no database sync needed
        logger.info("Application startup complete - ready to serve requests")
    except Exception as e:
        logger.exception(f"Error during startup: {e}")
        raise

    async with mcp_gateway.lifespan():
        yield

    # Shutdown
    logger.info("Shutting down application...")
    await _shutdown_services()
    await disconnect_db()
    logger.info("Application shutdown complete")


app = FastAPI(
    title="Calvin Dashboard API",
    description="Lightweight DAKBoard alternative for Raspberry Pi",
    version="0.1.0",
    lifespan=lifespan,
    dependencies=[Depends(enforce_route_policy)],
)

# CORS middleware
# Parse CORS origins from config
if settings.cors_allow_all:
    # Allow all origins (development only)
    cors_origins = ["*"]
else:
    # Parse comma-separated origins from config
    cors_origins = [origin.strip() for origin in settings.cors_origins.split(",") if origin.strip()]

app.add_middleware(
    CORSMiddleware,
    allow_origins=cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

from app.middleware.admin_no_store import no_store_headers  # noqa: E402
from app.middleware.security_headers import SecurityHeadersMiddleware  # noqa: E402

app.add_middleware(SecurityHeadersMiddleware)

# Admin auth: the app-level dependency is registered above; this adds the auth
# router and Host/Origin middleware (CLV-9).
install_security(app)

# Outside the security middleware, so their refusals carry the headers too.
from app.middleware.security_headers import (  # noqa: E402
    HARDENING_HEADERS,
    HardeningHeadersMiddleware,
)

app.add_middleware(HardeningHeadersMiddleware)


# Dev-only HTTP request logging — enable with CALVIN_DEV_LOG_HTTP=1
if os.environ.get("CALVIN_DEV_LOG_HTTP") == "1":
    from starlette.middleware.base import BaseHTTPMiddleware

    class DevHTTPLogMiddleware(BaseHTTPMiddleware):
        async def dispatch(self, request, call_next):
            start = time.perf_counter()
            response = await call_next(request)
            duration_ms = (time.perf_counter() - start) * 1000
            logger.info(
                f"{request.method} {request.url.path} {response.status_code} {duration_ms:.1f}ms"
            )
            return response

    app.add_middleware(DevHTTPLogMiddleware)
    logger.info("Dev HTTP logging enabled (CALVIN_DEV_LOG_HTTP=1)")


# Global exception handlers for comprehensive error logging
@app.exception_handler(StarletteHTTPException)
async def http_exception_handler(request: Request, exc: StarletteHTTPException):
    """Handle HTTP exceptions (404, 401, etc.) with logging."""
    logger.warning(
        f"HTTP {exc.status_code} error: {exc.detail} | "
        f"Path: {request.url.path} | Method: {request.method}"
    )
    return JSONResponse(
        status_code=exc.status_code,
        content={"detail": exc.detail},
        # Keep e.g. Retry-After on a 429 and WWW-Authenticate on a 401.
        headers=getattr(exc, "headers", None),
    )


@app.exception_handler(HTTPException)
async def fastapi_http_exception_handler(request: Request, exc: HTTPException):
    """Handle FastAPI HTTP exceptions with logging."""
    logger.warning(
        f"HTTP {exc.status_code} error: {exc.detail} | "
        f"Path: {request.url.path} | Method: {request.method}"
    )
    return JSONResponse(
        status_code=exc.status_code,
        content={"detail": exc.detail},
        # Keep e.g. Retry-After on a 429 and WWW-Authenticate on a 401.
        headers=getattr(exc, "headers", None),
    )


# A request can carry thousands of extra keys, and pydantic reports one error
# per key. The answer and the log line stay bounded (calvin-6tp4).
MAX_VALIDATION_ERRORS = 10
MAX_VALIDATION_LOC_PART = 64
MAX_VALIDATION_MSG = 200


def _bounded_validation_errors(errors: Sequence[dict[str, Any]]) -> list[dict[str, Any]]:
    """The first few errors, with each string ``loc`` part and ``msg`` trimmed.

    Only ``type``, ``loc`` and ``msg`` survive: the request body and each
    error's ``input``/``ctx`` can carry passwords, and ``ctx`` may hold
    exception objects that aren't JSON-serialisable (audit S9). Ints in
    ``loc`` (list indexes) are kept as they are.
    """
    bounded: list[dict[str, Any]] = []
    for error in errors[:MAX_VALIDATION_ERRORS]:
        loc = error.get("loc")
        if isinstance(loc, (list, tuple)):
            loc = [
                part[:MAX_VALIDATION_LOC_PART] if isinstance(part, str) else part for part in loc
            ]
        msg = error.get("msg")
        if isinstance(msg, str):
            msg = msg[:MAX_VALIDATION_MSG]
        bounded.append({"type": error.get("type"), "loc": loc, "msg": msg})
    return bounded


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(request: Request, exc: RequestValidationError):
    """Handle request validation errors with a bounded answer and log line."""
    raw_errors = exc.errors()
    errors = _bounded_validation_errors(raw_errors)
    total = len(raw_errors)
    dropped = total - len(errors)
    logger.error(
        f"Validation error ({len(errors)} of {total}): {errors} | "
        f"Path: {request.url.path} | Method: {request.method}"
    )
    content: dict = {"detail": jsonable_encoder(errors), "body": "Validation error"}
    if dropped > 0:
        content["truncated"] = True
        content["errorCount"] = total
    return JSONResponse(status_code=422, content=content)


@app.exception_handler(Exception)
async def general_exception_handler(request: Request, exc: Exception):
    """Catch-all exception handler to log all unhandled errors."""
    # Full details (which may include secrets from exception messages) go to
    # the server log only; clients get a generic message (audit S9).
    logger.opt(exception=exc).error(
        f"Unhandled exception: {type(exc).__name__} | "
        f"Path: {request.url.path} | Method: {request.method} | "
        f"Client: {request.client.host if request.client else 'unknown'}"
    )

    return JSONResponse(
        status_code=500,
        content={"detail": "Internal server error", "type": type(exc).__name__},
        # ServerErrorMiddleware answers this outside every middleware.
        headers={**HARDENING_HEADERS, **no_store_headers(request.scope)},
    )


# Include routers
app.include_router(health.router, prefix="/api", tags=["health"])
app.include_router(config.router, prefix="/api", tags=["config"])
app.include_router(kiosks.router, prefix="/api", tags=["kiosks"])
app.include_router(kiosk_pairing.router, prefix="/api", tags=["kiosks"])
app.include_router(calendar.router, prefix="/api", tags=["calendar"])
app.include_router(holidays.router, prefix="/api", tags=["calendar"])
app.include_router(keyboard.router, prefix="/api", tags=["keyboard"])
app.include_router(images.router, prefix="/api", tags=["images"])
app.include_router(plugins.router, prefix="/api", tags=["plugins"])
app.include_router(themes.router, prefix="/api", tags=["themes"])
app.include_router(system.router, prefix="/api/system", tags=["system"])
app.include_router(security.router, prefix="/api", tags=["security"])
app.include_router(backup.router, prefix="/api", tags=["backup"])
app.include_router(demo.router, prefix="/api", tags=["demo"])
app.include_router(share.router, prefix="/api", tags=["share"])
app.include_router(share.share_target_router)

# MCP server (CLV-33). Not a FastAPI route, so the gateway authenticates itself:
# every request needs a bearer API key. Both spellings avoid a redirect on POST.
for _mcp_path in ("/api/mcp", "/api/mcp/"):
    app.router.routes.append(Route(_mcp_path, mcp_gateway, methods=["GET", "POST", "DELETE"]))

# Serve the built frontend: pre-compressed assets, public files, share pages
# and the SPA fallback. Get the project root (parent of backend directory).
project_root = Path(__file__).parent.parent.parent
frontend_dist = project_root / "frontend" / "dist"

if frontend_dist.exists():
    register_frontend_static_routes(app, frontend_dist)
else:
    # Fallback if frontend dist doesn't exist (development mode)
    @app.get("/")
    async def root():
        """Root endpoint."""
        return {"message": "Calvin Dashboard API", "version": __version__}
