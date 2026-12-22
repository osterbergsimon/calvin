"""Saving plugin types and instances: one save of a plugin at a time, changed columns only.

Every save reads the stored row, puts in what its request carries and writes it,
all inside ``saving(type_id)``. So saves of one plugin take effect in the order
they came in, and none works from a row another save has changed since.

The running instance is brought in line afterwards, outside ``saving``, from what
is stored by then: starting and configuring can take minutes, and must hold up
neither a later save nor the switch.

Lock order: ``saving`` is never taken while holding an instance's lifecycle lock
(``PluginManager.get_lifecycle_lock``) or the reinstall lock, nor the other way
round, so none of them can wait for another in a circle.
"""

import asyncio
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Any
from weakref import WeakValueDictionary

from app.models.db_models import PluginDB, PluginTypeDB, utcnow
from app.utils.db_retry import retry_on_db_locked

# Kept only while someone holds or waits for them.
_save_locks: WeakValueDictionary[str, asyncio.Lock] = WeakValueDictionary()


@asynccontextmanager
async def saving(type_id: str) -> AsyncIterator[None]:
    """Hold the saves of one plugin type, its settings and its instances. Not reentrant."""
    lock = _save_locks.get(type_id)
    if lock is None:
        lock = _save_locks[type_id] = asyncio.Lock()
    async with lock:
        yield


@retry_on_db_locked(max_retries=5, initial_delay=0.1, max_delay=1.0)
async def save_columns(row: PluginDB | PluginTypeDB, **changes: Any) -> None:
    """Write only these columns of a row, retrying while SQLite is locked (R11)."""
    for column, value in {**changes, "updated_at": utcnow()}.items():
        setattr(row, column, value)
    await row.update(_columns=[*changes, "updated_at"])


async def switch_row_off(instance_id: str) -> bool:
    """Record that an instance is off. False if it is not stored."""
    row = await PluginDB.objects.get_or_none(id=instance_id)
    if row is None:
        return False
    await save_columns(row, enabled=False)
    return True
