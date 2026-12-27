import stat

import pytest

from app.services import kiosk_signing


def test_corrupt_key_file_names_path(tmp_path):
    p = tmp_path / "k.key"
    p.write_text("not-hex-zzzz")
    with pytest.raises(ValueError, match=str(p)):
        kiosk_signing.load_or_create_key(p)


def test_key_created_0600_and_idempotent(tmp_path):
    p = tmp_path / "sub" / "kiosk-signing.key"
    k1 = kiosk_signing.load_or_create_key(p)
    assert len(k1) == 32
    assert p.exists()
    assert stat.S_IMODE(p.stat().st_mode) == 0o600
    k2 = kiosk_signing.load_or_create_key(p)
    assert k1 == k2  # not regenerated


def test_canonical_is_sorted_and_compact():
    assert kiosk_signing.canonical({"b": 1, "a": 2}) == b'{"a":2,"b":1}'


def test_sign_verify_roundtrip_and_tamper():
    key = bytes(range(32))
    m = {"version": "abc", "files": [{"name": "x", "sha256": "0" * 64}]}
    sig = kiosk_signing.sign(m, key)
    assert kiosk_signing.verify(m, sig, key) is True
    assert kiosk_signing.verify({**m, "version": "abd"}, sig, key) is False
    assert kiosk_signing.verify(m, "deadbeef", key) is False


# --- Ed25519 update key -----------------------------------------------------


def test_update_key_created_0600_and_idempotent(tmp_path):
    p = tmp_path / "sub" / "kiosk-update-signing.key"
    k1 = kiosk_signing.load_or_create_update_key(p)
    assert stat.S_IMODE(p.stat().st_mode) == 0o600
    assert len(bytes.fromhex(p.read_text())) == 32
    k2 = kiosk_signing.load_or_create_update_key(p)
    assert kiosk_signing.public_key_hex(k1) == kiosk_signing.public_key_hex(k2)


@pytest.mark.parametrize("content", ["not-hex-zzzz", "abcd", ""])
def test_corrupt_update_key_names_path_and_is_not_replaced(tmp_path, content):
    p = tmp_path / "k.key"
    p.write_text(content)
    with pytest.raises(ValueError, match=str(p)):
        kiosk_signing.load_or_create_update_key(p)
    assert p.read_text() == content


def test_empty_update_key_error_says_what_to_do(tmp_path):
    p = tmp_path / "k.key"
    p.write_text("")
    with pytest.raises(ValueError) as err:
        kiosk_signing.load_or_create_update_key(p)
    assert f"{p} is empty" in str(err.value)
    assert "Put it back from a backup" in str(err.value)
    assert "delete the file" in str(err.value)


def test_empty_previous_key_error_says_what_to_do(tmp_path):
    p = tmp_path / "k.key"
    kiosk_signing.load_or_create_update_key(p)
    previous = kiosk_signing.previous_key_path(p)
    previous.write_text("")
    with pytest.raises(ValueError) as err:
        kiosk_signing.load_update_keys(p)
    assert f"{previous} is empty" in str(err.value)
    assert "Put it back from a backup" in str(err.value)
    assert "delete the file" in str(err.value)


def test_fingerprint_is_128_bits_of_sha256_in_groups():
    import hashlib

    public = "ab" * 32
    want = hashlib.sha256(bytes.fromhex(public)).hexdigest()[:32]
    got = kiosk_signing.fingerprint(public)
    assert got.replace("-", "") == want
    assert [len(g) for g in got.split("-")] == [4] * 8


def test_ed25519_sign_verify_and_tamper(tmp_path):
    key = kiosk_signing.load_or_create_update_key(tmp_path / "a.key")
    other = kiosk_signing.load_or_create_update_key(tmp_path / "b.key")
    m = kiosk_signing.sign_ed25519(
        {"version": "abc", "files": [{"name": "x", "sha256": "1"}]}, [key]
    )
    public = kiosk_signing.public_key_hex(key)
    assert m["signing_key"] == public
    assert kiosk_signing.verify_ed25519(m, public) is True
    assert kiosk_signing.verify_ed25519(m, kiosk_signing.public_key_hex(other)) is False
    assert kiosk_signing.verify_ed25519(m, "zz") is False
    assert kiosk_signing.verify_ed25519({**m, "version": "abd"}, public) is False
    # A signature entry that only carries the right key's name does not count.
    forged = kiosk_signing.sign_ed25519({"version": "abc", "files": []}, [other])
    forged["ed25519_signatures"][0]["key"] = public
    assert kiosk_signing.verify_ed25519(forged, public) is False
    # Unsigned, and junk in the list.
    assert kiosk_signing.verify_ed25519({"version": "abc"}, public) is False
    assert (
        kiosk_signing.verify_ed25519({**m, "ed25519_signatures": ["x", {"key": public}]}, public)
        is False
    )


def test_signature_is_bound_to_the_manifest_context(tmp_path):
    """The signed bytes carry a fixed prefix, so the key signs nothing else by accident."""
    key = kiosk_signing.load_or_create_update_key(tmp_path / "a.key")
    m = kiosk_signing.sign_ed25519({"version": "abc"}, [key])
    assert kiosk_signing.signed_bytes(m).startswith(b"calvin-kiosk-manifest-v1\n")
    assert b"ed25519_signatures" not in kiosk_signing.signed_bytes(m)


def test_rotate_keeps_previous_and_refuses_a_second_open_rotation(tmp_path):
    p = tmp_path / "kiosk-update-signing.key"
    old = kiosk_signing.public_key_hex(kiosk_signing.load_or_create_update_key(p))
    new = kiosk_signing.rotate(p)
    previous = kiosk_signing.previous_key_path(p)
    assert previous.name == "kiosk-update-signing.previous.key"
    assert stat.S_IMODE(previous.stat().st_mode) == 0o600
    assert stat.S_IMODE(p.stat().st_mode) == 0o600
    keys = [kiosk_signing.public_key_hex(k) for k in kiosk_signing.load_update_keys(p)]
    assert keys == [new, old]
    with pytest.raises(RuntimeError, match="already open"):
        kiosk_signing.rotate(p)
    assert [kiosk_signing.public_key_hex(k) for k in kiosk_signing.load_update_keys(p)] == keys
    assert kiosk_signing.finish_rotation(p) is True
    assert kiosk_signing.finish_rotation(p) is False
    assert [kiosk_signing.public_key_hex(k) for k in kiosk_signing.load_update_keys(p)] == [new]


def test_cli_show_rotate_finish(tmp_path, monkeypatch, capsys):
    from app.config import settings

    p = tmp_path / "kiosk-update-signing.key"
    monkeypatch.setattr(settings, "kiosk_update_key_path", p)
    assert kiosk_signing._main(["show"]) == 0
    first = kiosk_signing.fingerprint(
        kiosk_signing.public_key_hex(kiosk_signing.load_or_create_update_key(p))
    )
    out = capsys.readouterr().out
    assert first in out
    assert p.read_text().strip() not in out  # never the private key
    assert kiosk_signing._main(["rotate"]) == 0
    assert kiosk_signing._main(["rotate"]) == 1  # still open
    capsys.readouterr()
    assert kiosk_signing._main(["show"]) == 0
    assert first in capsys.readouterr().out  # listed as the previous key
    assert kiosk_signing._main(["finish-rotation"]) == 0
    assert kiosk_signing._main(["bogus"]) == 2


# --- the key files survive failed writes, crashes and a root shell ----------


def _disk_full(*_args, **_kwargs):
    raise OSError(28, "No space left on device")


def test_failed_first_write_leaves_no_key_file(tmp_path, monkeypatch):
    path = tmp_path / "keys" / "k.key"
    with monkeypatch.context() as m:
        m.setattr(kiosk_signing.os, "write", _disk_full)
        m.setattr(kiosk_signing.os, "fsync", _disk_full)
        with pytest.raises(OSError):
            kiosk_signing.load_or_create_update_key(path)
    assert list(path.parent.iterdir()) == []
    kiosk_signing.load_or_create_update_key(path)  # works once there is space


@pytest.mark.parametrize("failing", ["write", "fsync", "replace"])
def test_failed_rotate_keeps_the_good_key(tmp_path, monkeypatch, failing):
    path = tmp_path / "k.key"
    before = kiosk_signing.public_key_hex(kiosk_signing.load_or_create_update_key(path))
    with monkeypatch.context() as m:
        m.setattr(kiosk_signing.os, failing, _disk_full)
        with pytest.raises(OSError):
            kiosk_signing.rotate(path)
    assert kiosk_signing.public_key_hex(kiosk_signing.load_update_keys(path)[0]) == before
    # Finishing at once is harmless, and a new rotation then works.
    kiosk_signing.finish_rotation(path)
    assert kiosk_signing.public_key_hex(kiosk_signing.load_update_keys(path)[0]) == before
    after = kiosk_signing.rotate(path)
    keys = [kiosk_signing.public_key_hex(k) for k in kiosk_signing.load_update_keys(path)]
    assert keys == [after, before]


def test_interrupted_rotate_can_simply_be_run_again(tmp_path, monkeypatch):
    path = tmp_path / "k.key"
    before = kiosk_signing.public_key_hex(kiosk_signing.load_or_create_update_key(path))
    with monkeypatch.context() as m:
        m.setattr(kiosk_signing.os, "replace", _disk_full)
        with pytest.raises(OSError):
            kiosk_signing.rotate(path)
    after = kiosk_signing.rotate(path)
    keys = [kiosk_signing.public_key_hex(k) for k in kiosk_signing.load_update_keys(path)]
    assert keys == [after, before]


@pytest.mark.parametrize("current", [None, "", "abcd", "not hex"])
def test_finish_rotation_refuses_without_a_usable_current_key(tmp_path, current):
    path = tmp_path / "k.key"
    kiosk_signing.load_or_create_update_key(path)
    kiosk_signing.rotate(path)
    previous = kiosk_signing.previous_key_path(path)
    kept = previous.read_text()
    path.unlink()
    if current is not None:
        path.write_text(current)
    with pytest.raises(RuntimeError, match="previous key was kept"):
        kiosk_signing.finish_rotation(path)
    assert previous.read_text() == kept


def test_rotate_as_root_gives_both_keys_the_old_keys_owner(tmp_path, monkeypatch):
    path = tmp_path / "k.key"
    kiosk_signing.load_or_create_update_key(path)
    owner = (path.stat().st_uid, path.stat().st_gid)
    calls = []
    monkeypatch.setattr(kiosk_signing.os, "geteuid", lambda: 0)
    monkeypatch.setattr(kiosk_signing.os, "fchown", lambda fd, u, g: calls.append((u, g)))
    kiosk_signing.rotate(path)
    assert calls == [owner, owner]


def test_keys_work_on_a_system_without_unix_owners(tmp_path, monkeypatch):
    """Windows has no os.geteuid and cannot open a folder to flush it."""
    path = tmp_path / "k.key"
    real_open = kiosk_signing.os.open

    def no_folders(target, flags, *args, **kwargs):
        if kiosk_signing.Path(target).is_dir():
            raise PermissionError(13, "Permission denied")
        return real_open(target, flags, *args, **kwargs)

    monkeypatch.delattr(kiosk_signing.os, "geteuid")
    monkeypatch.delattr(kiosk_signing.os, "fchown")
    monkeypatch.setattr(kiosk_signing.os, "open", no_folders)
    before = kiosk_signing.public_key_hex(kiosk_signing.load_or_create_update_key(path))
    after = kiosk_signing.rotate(path)
    keys = [kiosk_signing.public_key_hex(k) for k in kiosk_signing.load_update_keys(path)]
    assert keys == [after, before]


def _no_links(*_args, **_kwargs):
    raise PermissionError(1, "Operation not permitted")


def test_keys_work_in_a_folder_without_hard_links(tmp_path, monkeypatch):
    path = tmp_path / "keys" / "k.key"
    monkeypatch.setattr(kiosk_signing.os, "link", _no_links)
    before = kiosk_signing.public_key_hex(kiosk_signing.load_or_create_update_key(path))
    assert stat.S_IMODE(path.stat().st_mode) == 0o600
    after = kiosk_signing.rotate(path)
    keys = [kiosk_signing.public_key_hex(k) for k in kiosk_signing.load_update_keys(path)]
    assert keys == [after, before]
    names = {p.name for p in path.parent.iterdir()}
    assert names == {"k.key", "k.previous.key"}


def test_without_hard_links_a_key_made_meanwhile_is_kept(tmp_path, monkeypatch):
    path = tmp_path / "k.key"
    other = "ab" * 32

    def link(_src, dst):
        kiosk_signing.Path(dst).write_text(other)
        raise PermissionError(1, "Operation not permitted")

    monkeypatch.setattr(kiosk_signing.os, "link", link)
    kiosk_signing.load_or_create_update_key(path)
    assert path.read_text() == other


def test_without_hard_links_a_failed_write_leaves_no_key_file(tmp_path, monkeypatch):
    path = tmp_path / "keys" / "k.key"
    real_write = kiosk_signing.os.write
    calls = []

    def second_write_fails(fd, data):
        calls.append(fd)
        return _disk_full() if len(calls) == 2 else real_write(fd, data)

    with monkeypatch.context() as m:
        m.setattr(kiosk_signing.os, "link", _no_links)
        m.setattr(kiosk_signing.os, "write", second_write_fails)
        with pytest.raises(OSError, match="No space"):
            kiosk_signing.load_or_create_update_key(path)
    assert len(calls) == 2
    assert list(path.parent.iterdir()) == []


@pytest.mark.parametrize("step", ["rotate", "finish_rotation"])
def test_rotation_clears_temporary_key_files(tmp_path, step):
    path = tmp_path / "kiosk-update-signing.key"
    kiosk_signing.load_or_create_update_key(path)
    if step == "finish_rotation":
        kiosk_signing.rotate(path)
    for name in (
        ".kiosk-update-signing.key.ab12_xyz",
        ".kiosk-update-signing.previous.key.cd34_xyz",
    ):
        (tmp_path / name).write_text("00" * 32)
    keep = tmp_path / ".kiosk-update-signing.key.notes"
    keep.write_text("mine")
    getattr(kiosk_signing, step)(path)
    left = {p.name for p in tmp_path.iterdir() if p.name.startswith(".")}
    assert left == {keep.name}


def test_making_the_first_key_leaves_other_temporary_files(tmp_path):
    """One may belong to a second process that is making the key now (calvin-edzq)."""
    other = tmp_path / ".kiosk-update-signing.key.ab12_xyz"
    other.write_text("00" * 32)
    kiosk_signing.load_or_create_update_key(tmp_path / "kiosk-update-signing.key")
    assert other.exists()


def test_git_ignores_the_key_files_and_their_temporary_names():
    import subprocess
    from pathlib import Path

    repo = Path(__file__).resolve().parents[3]
    names = [
        "backend/data/kiosk-update-signing.key",
        "backend/data/kiosk-update-signing.previous.key",
        "backend/data/.kiosk-update-signing.key.ab12_xyz",
        "backend/data/.kiosk-update-signing.previous.key.ab12_xyz",
    ]
    done = subprocess.run(
        ["git", "check-ignore", "--no-index", *names], cwd=repo, capture_output=True, text=True
    )
    if done.returncode == 128:
        pytest.skip("not a git checkout")
    assert done.stdout.split() == names


def test_rotate_succeeds_when_only_the_last_flush_fails(tmp_path, monkeypatch, capsys):
    from app.config import settings

    path = tmp_path / "k.key"
    before = kiosk_signing.public_key_hex(kiosk_signing.load_or_create_update_key(path))
    monkeypatch.setattr(settings, "kiosk_update_key_path", path)
    real_replace, real_fsync = kiosk_signing.os.replace, kiosk_signing.os.fsync
    replaced = []

    def replace(src, dst):
        real_replace(src, dst)
        replaced.append(dst)

    monkeypatch.setattr(kiosk_signing.os, "replace", replace)
    monkeypatch.setattr(
        kiosk_signing.os, "fsync", lambda fd: _disk_full() if replaced else real_fsync(fd)
    )
    assert kiosk_signing._main(["rotate"]) == 0
    keys = [kiosk_signing.public_key_hex(k) for k in kiosk_signing.load_update_keys(path)]
    assert keys[1] == before
    assert kiosk_signing.fingerprint(keys[0]) in capsys.readouterr().out
