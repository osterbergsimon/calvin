"""Counting a share link's photos from the files that still exist (calvin-hx4a)."""

import os
import time

import pytest

from app.plugins.image.local import SHARE_FOLDER_MARKER
from app.services import share_link_usage
from app.services.share_link_usage import MAX_AGE, LinkUsageCounter

FOLDER = "Guests"


@pytest.fixture
def photos(tmp_path):
    """Three photos in a share folder that last changed an hour ago."""
    folder = tmp_path / FOLDER
    folder.mkdir()
    (folder / SHARE_FOLDER_MARKER).touch()
    uploads = []
    for index in range(3):
        path = folder / f"p{index}.jpg"
        path.write_bytes(b"x" * 10)
        uploads.append(
            {"path": f"{FOLDER}/p{index}.jpg", "size": 10, "mtimeNs": path.stat().st_mtime_ns}
        )
    _settle(folder)
    return uploads


def _settle(folder):
    then = time.time() - 3600
    os.utime(folder, (then, then))


@pytest.fixture
def photo_stats(monkeypatch):
    """The photo files looked up on disk, in order."""
    seen = []
    real = os.stat

    def stat(path, *args, **kwargs):
        if str(path).endswith(".jpg"):
            seen.append(os.path.basename(path))
        return real(path, *args, **kwargs)

    monkeypatch.setattr(share_link_usage.os, "stat", stat)
    return seen


def test_an_unchanged_folder_is_not_read_photo_by_photo_again(tmp_path, photos, photo_stats):
    counter = LinkUsageCounter()
    assert counter.count(tmp_path, FOLDER, photos) == (3, 30)
    assert len(photo_stats) == 3
    for _ in range(5):
        assert counter.count(tmp_path, FOLDER, photos) == (3, 30)
    assert len(photo_stats) == 3


def test_a_delete_is_noticed_at_once(tmp_path, photos):
    counter = LinkUsageCounter()
    counter.count(tmp_path, FOLDER, photos)
    (tmp_path / photos[0]["path"]).unlink()
    assert counter.count(tmp_path, FOLDER, photos) == (2, 20)


def test_a_folder_that_just_changed_is_not_remembered(tmp_path, photos, photo_stats):
    """Two changes in one clock tick leave the same folder time."""
    folder = tmp_path / FOLDER
    os.utime(folder)
    changed = folder.stat().st_mtime_ns
    counter = LinkUsageCounter()
    assert counter.count(tmp_path, FOLDER, photos) == (3, 30)
    (tmp_path / photos[0]["path"]).unlink()
    os.utime(folder, ns=(changed, changed))
    assert counter.count(tmp_path, FOLDER, photos) == (2, 20)


def test_a_file_changed_in_place_is_noticed_within_max_age(tmp_path, photos, monkeypatch):
    counter = LinkUsageCounter()
    counter.count(tmp_path, FOLDER, photos)
    (tmp_path / photos[0]["path"]).write_bytes(b"other")
    now = time.monotonic()
    monkeypatch.setattr(share_link_usage.time, "monotonic", lambda: now + MAX_AGE)
    assert counter.count(tmp_path, FOLDER, photos) == (2, 20)


def test_a_photo_that_cannot_be_checked_still_counts(tmp_path, photos, monkeypatch):
    real = os.stat

    def stat(path, *args, **kwargs):
        if str(path).endswith("p0.jpg"):
            raise OSError(5, "Input/output error")
        return real(path, *args, **kwargs)

    monkeypatch.setattr(share_link_usage.os, "stat", stat)
    assert LinkUsageCounter().count(tmp_path, FOLDER, photos) == (3, 30)


@pytest.mark.parametrize("gone", ["marker", "folder", "image_dir"])
def test_without_the_share_folder_the_records_count(tmp_path, photos, gone):
    counter = LinkUsageCounter()
    counter.count(tmp_path, FOLDER, photos)
    if gone == "marker":
        (tmp_path / FOLDER / SHARE_FOLDER_MARKER).unlink()
        (tmp_path / photos[0]["path"]).unlink()
    elif gone == "folder":
        (tmp_path / FOLDER).rename(tmp_path / "away")
    image_dir = tmp_path / "nowhere" if gone == "image_dir" else tmp_path
    assert counter.count(image_dir, FOLDER, photos) == (3, 30)


def test_without_local_photos_the_records_count(tmp_path, photos):
    (tmp_path / photos[0]["path"]).unlink()
    assert LinkUsageCounter().count(None, FOLDER, photos) == (3, 30)
