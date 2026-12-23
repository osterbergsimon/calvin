"""How much of a share link's limits its photos use (calvin-hx4a).

The upload records say what a link took in; the files say what is still there.
A record counts while the file at its path is still the one the upload wrote
(same size and time), so a photo the owner deletes makes room again. Records
are only read here, never removed.

A missing file means "deleted" only while the link's share folder is there.
Without its marker (:data:`~app.plugins.image.local.SHARE_FOLDER_MARKER`), as
on an unmounted drive, nothing is known about the files and every record counts.
"""

import errno
import os
import stat
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Literal

from app.plugins.image.local import SHARE_FOLDER_MARKER

# A look at the folder is reused while the folder's own time is unchanged:
# adding, deleting or renaming a file changes it. Writing into an existing file
# doesn't, so a look is never reused for longer than this many seconds.
MAX_AGE = 60.0
# Changes in the same clock tick share one folder time (2 s on FAT), so a look
# at a folder that changed this recently is not kept.
SETTLE_NS = 3 * 10**9

_GONE = (errno.ENOENT, errno.ENOTDIR)

# A file's size and mtime_ns, or None when there is no such file.
_Stamp = tuple[int, int] | None


@dataclass(frozen=True)
class _Look:
    folder: tuple[int, int, int]
    at: float
    files: dict[str, _Stamp]


def share_folder_present(image_dir: Path, folder: str) -> bool:
    """Whether the share folder (its marker) can be read right now."""
    try:
        os.stat(image_dir / folder / SHARE_FOLDER_MARKER)
    except OSError:
        return False
    return True


def missing_share_part(image_dir: Path, folder: str) -> Literal["folder", "marker"] | None:
    """What of the share folder can't be found: the folder, only its marker, or nothing."""
    if share_folder_present(image_dir, folder):
        return None
    try:
        is_folder = stat.S_ISDIR(os.stat(image_dir / folder).st_mode)
    except OSError:
        is_folder = False
    return "marker" if is_folder else "folder"


def upload_file_gone(image_dir: Path, upload: dict[str, Any]) -> bool:
    """Whether the share folder is there and has no file at the upload's path."""
    path = image_dir / upload["path"]
    try:
        os.stat(path)
    except OSError as exc:
        return exc.errno in _GONE and share_folder_present(image_dir, path.parent.name)
    return False


class LinkUsageCounter:
    """Counts links' photos. Reads the disk: call it from a worker thread."""

    def __init__(self) -> None:
        self._looks: dict[Path, _Look] = {}

    def count(
        self, image_dir: Path | None, folder: str, uploads: list[dict[str, Any]]
    ) -> tuple[int, int]:
        """``(photos, bytes)`` of the link's uploads that still exist.

        Every upload counts when ``image_dir`` is ``None`` (Local photos is
        off) or the share folder is not there.
        """
        if image_dir is not None and uploads:
            uploads = self._existing(image_dir, folder, uploads)
        return len(uploads), sum(upload["size"] for upload in uploads)

    def _existing(
        self, image_dir: Path, folder: str, uploads: list[dict[str, Any]]
    ) -> list[dict[str, Any]]:
        target = image_dir / folder
        now, now_ns = time.monotonic(), time.time_ns()
        try:
            info = os.stat(target)
        except OSError:
            return uploads
        stamp = (info.st_dev, info.st_ino, info.st_mtime_ns)
        look = self._looks.get(target)
        fresh = look is not None and look.folder == stamp and now - look.at < MAX_AGE
        files = dict(look.files) if look is not None and fresh else {}
        started = look.at if look is not None and fresh else now

        existing = []
        for upload in uploads:
            path = upload["path"]
            if path not in files:
                try:
                    found = os.stat(image_dir / path)
                    files[path] = (found.st_size, found.st_mtime_ns)
                except OSError as exc:
                    if exc.errno not in _GONE:
                        # Not known to be gone: keep counting it, look again next time.
                        existing.append(upload)
                        continue
                    files[path] = None
            if files[path] == (upload["size"], upload["mtimeNs"]):
                existing.append(upload)

        # Asked last: a drive that went away during the look proves nothing.
        if not share_folder_present(image_dir, folder):
            return uploads
        if now_ns - info.st_mtime_ns > SETTLE_NS:
            self._looks[target] = _Look(stamp, started, files)
        return existing
