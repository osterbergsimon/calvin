"""Signing for the kiosk bundle manifest.

Ed25519 is the signature screens check: the server keeps the private key in its
data directory and every screen pins the public key (see
docs/setup/KIOSK_PROVISIONING.md). The HMAC functions remain for screens that
were installed with the older shared key and have not updated yet.

Rotation from a shell::

    python -m app.services.kiosk_signing show
    python -m app.services.kiosk_signing rotate
    python -m app.services.kiosk_signing finish-rotation
"""

import hashlib
import hmac
import json
import os
import re
import secrets
import sys
import tempfile
from pathlib import Path

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import (
    Ed25519PrivateKey,
    Ed25519PublicKey,
)
from loguru import logger

ALG = "hmac-sha256"
ED25519_ALG = "ed25519"
# Bound into every Ed25519 signature so it can never be mistaken for a signature
# over some other document.
ED25519_CONTEXT = b"calvin-kiosk-manifest-v1\n"
# Manifest fields that carry signatures and so are not themselves signed.
SIGNATURE_FIELDS = ("signature", "sig_alg", "ed25519_signatures")


def _read_hex_key(path: Path, what: str) -> bytes:
    raw = path.read_text().strip()
    if not raw:
        raise ValueError(
            f"{what} at {path} is empty. Put it back from a backup, or delete the file and "
            "restart the server; a screen that trusts only this key then needs the install "
            "command with --replace-key."
        )
    try:
        key = bytes.fromhex(raw)
    except ValueError as exc:
        raise ValueError(f"{what} at {path} is not valid hex") from exc
    if len(key) != 32:
        raise ValueError(f"{what} at {path} is not 32 bytes")
    return key


def _fsync_dir(path: Path) -> None:
    try:
        fd = os.open(path, os.O_RDONLY)
    except PermissionError:  # Windows cannot open a folder; nothing to flush there
        return
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def _remove_temp_keys(path: Path) -> None:
    """Remove what an interrupted :func:`_write_temp_key` for ``path`` left behind.

    Only for a rotation: while the first key is made, another process may be using one.
    """
    temp_name = re.compile(re.escape(f".{path.name}.") + r"[a-z0-9_]{8}")  # mkstemp's names
    for entry in path.parent.iterdir():
        if temp_name.fullmatch(entry.name):
            try:
                entry.unlink(missing_ok=True)
            except OSError as exc:
                logger.warning(f"Could not remove the temporary key file {entry}: {exc}")


def _write_key(fd: int, target: Path, key: bytes, owner_like: Path) -> None:
    """Write ``key`` (hex) to ``fd`` and flush it; removes ``target`` if that fails.

    Run as root (``docker exec``), the file gets the owner of ``owner_like``, so the
    server can still read it when it runs as another user.
    """
    try:
        with os.fdopen(fd, "wb", buffering=0) as handle:
            data = key.hex().encode()
            if os.write(handle.fileno(), data) != len(data):
                raise OSError(f"could not write all of {target}")
            if hasattr(os, "geteuid") and os.geteuid() == 0:  # neither exists on Windows
                owner = owner_like.stat()
                os.fchown(handle.fileno(), owner.st_uid, owner.st_gid)
            os.fsync(handle.fileno())
    except BaseException:
        target.unlink(missing_ok=True)
        raise


def _write_temp_key(path: Path, key: bytes, owner_like: Path) -> Path:
    """Write ``key`` (0600) to a temporary file beside ``path``; returns that file."""
    fd, name = tempfile.mkstemp(dir=path.parent, prefix=f".{path.name}.")
    _write_key(fd, Path(name), key, owner_like)
    return Path(name)


def _create_hex_key(
    path: Path, key: bytes | None = None, owner_like: Path | None = None
) -> bytes | None:
    """Create a 32-byte key file (random unless given). None if it already exists.

    The file appears whole or not at all: it is linked into place once written. In a
    folder without hard links it is written in place instead, and removed if that fails.
    """
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.exists():
        return None
    key = key or secrets.token_bytes(32)
    owner_like = owner_like or path.parent
    tmp = _write_temp_key(path, key, owner_like)
    # Neither way replaces a key made meanwhile, as a rename would.
    try:
        try:
            os.link(tmp, path)
        except FileExistsError:
            raise
        except OSError:
            fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            _write_key(fd, path, key, owner_like)
    except FileExistsError:
        return None
    finally:
        tmp.unlink(missing_ok=True)
    _fsync_dir(path.parent)
    return key


def load_or_create_key(path: Path) -> bytes:
    """Return the 32-byte HMAC key at ``path``, creating it (0600) if absent."""
    path = Path(path)
    created = _create_hex_key(path)
    if created is not None:
        logger.info(f"Generated kiosk manifest signing key at {path}")
        return created
    raw = path.read_text().strip()
    try:
        return bytes.fromhex(raw)
    except ValueError as exc:
        raise ValueError(f"kiosk signing key at {path} is not valid hex") from exc


def canonical(manifest: dict) -> bytes:
    """Deterministic bytes for signing: sorted keys, no whitespace."""
    return json.dumps(manifest, sort_keys=True, separators=(",", ":")).encode()


def sign(manifest: dict, key: bytes) -> str:
    return hmac.new(key, canonical(manifest), hashlib.sha256).hexdigest()


def verify(manifest_without_sig: dict, signature: str, key: bytes) -> bool:
    return hmac.compare_digest(sign(manifest_without_sig, key), signature)


# --- Ed25519 ---------------------------------------------------------------


def previous_key_path(path: Path) -> Path:
    """Where the key being rotated out is kept while screens move to the new one."""
    path = Path(path)
    return path.with_name(f"{path.stem}.previous{path.suffix}")


def load_or_create_update_key(path: Path) -> Ed25519PrivateKey:
    """The server's Ed25519 key at ``path`` (hex seed, 0600), created if absent."""
    path = Path(path)
    seed = _create_hex_key(path)
    if seed is None:
        seed = _read_hex_key(path, "kiosk update signing key")
    else:
        logger.info(f"Generated kiosk update signing key at {path}")
    return Ed25519PrivateKey.from_private_bytes(seed)


def load_update_keys(path: Path) -> list[Ed25519PrivateKey]:
    """The current key first, then the previous one while a rotation is open."""
    keys = [load_or_create_update_key(path)]
    previous = previous_key_path(path)
    if previous.is_file():
        keys.append(Ed25519PrivateKey.from_private_bytes(_read_hex_key(previous, "previous key")))
    return keys


def public_key_hex(key: Ed25519PrivateKey) -> str:
    raw = key.public_key().public_bytes(serialization.Encoding.Raw, serialization.PublicFormat.Raw)
    return raw.hex()


def fingerprint(public_hex: str) -> str:
    """What a person compares: 128 bits of SHA-256 as ``xxxx-xxxx-…`` (8 groups)."""
    digest = hashlib.sha256(bytes.fromhex(public_hex)).hexdigest()[:32]
    return "-".join(digest[i : i + 4] for i in range(0, 32, 4))


def signed_bytes(manifest: dict) -> bytes:
    """The exact bytes an Ed25519 manifest signature covers."""
    body = {k: v for k, v in manifest.items() if k not in SIGNATURE_FIELDS}
    return ED25519_CONTEXT + canonical(body)


def sign_ed25519(manifest: dict, keys: list[Ed25519PrivateKey]) -> dict:
    """``manifest`` plus ``signing_key`` (keys[0]) and one signature per key."""
    body = {k: v for k, v in manifest.items() if k not in SIGNATURE_FIELDS}
    body["signing_key"] = public_key_hex(keys[0])
    message = signed_bytes(body)
    body["ed25519_signatures"] = [
        {"key": public_key_hex(key), "sig": key.sign(message).hex()} for key in keys
    ]
    return body


def verify_ed25519(manifest: dict, public_hex: str) -> bool:
    """True when ``manifest`` carries a valid signature made by ``public_hex``."""
    try:
        public = Ed25519PublicKey.from_public_bytes(bytes.fromhex(public_hex))
    except ValueError:
        return False
    message = signed_bytes(manifest)
    for entry in manifest.get("ed25519_signatures") or []:
        if not isinstance(entry, dict) or entry.get("key") != public_hex:
            continue
        try:
            public.verify(bytes.fromhex(str(entry.get("sig"))), message)
            return True
        except (InvalidSignature, ValueError):
            continue
    return False


def rotate(path: Path) -> str:
    """Start a rotation: keep the current key as previous, create a new one.

    Returns the new public key. Refuses while an earlier rotation is still open,
    because a screen that pins the oldest key could then no longer follow.

    The current key is copied before it is replaced, so ``path`` holds a usable
    key at every moment. A run that stopped after the copy can be run again.
    """
    path = Path(path)
    previous = previous_key_path(path)
    for key_file in (path, previous):
        _remove_temp_keys(key_file)
    load_or_create_update_key(path)  # validates the current key (creates on a new server)
    current = _read_hex_key(path, "kiosk update signing key")
    if (
        _create_hex_key(previous, current, owner_like=path) is None
        and _read_hex_key(previous, "previous key") != current
    ):
        raise RuntimeError(
            f"A rotation is already open ({previous} exists). Run finish-rotation "
            "once every screen has updated, then rotate again."
        )
    seed = secrets.token_bytes(32)
    tmp = _write_temp_key(path, seed, owner_like=path)
    try:
        os.replace(tmp, path)
    except BaseException:
        tmp.unlink(missing_ok=True)
        raise
    try:
        _fsync_dir(path.parent)
    except OSError as exc:  # the new key is in place, so the rotation has started
        logger.warning(f"Could not flush {path.parent} to disk: {exc}")
    return public_key_hex(Ed25519PrivateKey.from_private_bytes(seed))


def finish_rotation(path: Path) -> bool:
    """Delete the previous key. True if there was one.

    Refuses unless the current key can be read: the previous one may then be the
    only key the screens still trust.
    """
    path = Path(path)
    previous = previous_key_path(path)
    if not previous.exists():
        return False
    try:
        _read_hex_key(path, "kiosk update signing key")
    except (OSError, ValueError) as exc:
        raise RuntimeError(
            f"The previous key was kept, because the current key cannot be used: {exc}"
        ) from exc
    previous.unlink()
    for key_file in (path, previous):
        _remove_temp_keys(key_file)
    return True


def _main(argv: list[str]) -> int:
    from app.config import settings

    path = Path(settings.kiosk_update_key_path)
    command = argv[0] if argv else "show"
    if command == "show":
        keys = load_update_keys(path)
        print(f"key file:    {path}")
        print(f"fingerprint: {fingerprint(public_key_hex(keys[0]))}")
        if len(keys) > 1:
            print(f"previous:    {fingerprint(public_key_hex(keys[1]))} (rotation open)")
        return 0
    if command == "rotate":
        try:
            new_public = rotate(path)
        except (RuntimeError, OSError, ValueError) as exc:
            print(exc, file=sys.stderr)
            return 1
        print(f"New key fingerprint: {fingerprint(new_public)}")
        print("Update every screen once (Settings > Screens), then run finish-rotation.")
        return 0
    if command == "finish-rotation":
        try:
            finished = finish_rotation(path)
        except (RuntimeError, OSError) as exc:
            print(exc, file=sys.stderr)
            return 1
        print("Previous key deleted." if finished else "No rotation is open.")
        return 0
    print("usage: python -m app.services.kiosk_signing [show|rotate|finish-rotation]")
    return 2


if __name__ == "__main__":
    raise SystemExit(_main(sys.argv[1:]))
