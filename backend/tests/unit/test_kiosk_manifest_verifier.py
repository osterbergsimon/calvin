"""The manifest check that runs on a screen, against the server's signer.

install-kiosk.sh and update-kiosk.sh each embed the same standard-library
Python program (between ``calvin-manifest-verify`` markers): Ed25519
verification plus the rules for which key vouches for a manifest. These tests

* keep the two copies identical,
* check the Ed25519 code against RFC 8032 vectors and ``cryptography``,
* run the embedded program on manifests signed by ``kiosk_signing``, so the
  server and the screen cannot drift apart on what exactly is signed,
* keep the test signer the shell tests use (scripts/tests/helpers) in step with
  the server's.
"""

import hashlib
import hmac
import json
import os
import re
import subprocess
import sys
import types
from pathlib import Path

import pytest
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

from app.services import kiosk_signing

REPO = Path(__file__).resolve().parents[3]
UPDATER = REPO / "deploy" / "kiosk-agent" / "update-kiosk.sh"
INSTALLER = REPO / "deploy" / "kiosk-agent" / "install-kiosk.sh"
TEST_SIGNER = REPO / "scripts" / "tests" / "helpers" / "sign-manifest.py"

_BLOCK = re.compile(
    r"^# >>> calvin-manifest-verify.*?^# <<< calvin-manifest-verify\n", re.DOTALL | re.MULTILINE
)


def _block(path: Path) -> str:
    found = _BLOCK.findall(path.read_text())
    assert len(found) == 1, f"expected one verifier block in {path.name}"
    return found[0]


@pytest.fixture(scope="module")
def verifier() -> types.ModuleType:
    module = types.ModuleType("calvin_manifest_verify")
    exec(compile(_block(UPDATER), "calvin_manifest_verify", "exec"), module.__dict__)  # noqa: S102
    return module


def _key(seed_byte: int) -> Ed25519PrivateKey:
    return Ed25519PrivateKey.from_private_bytes(bytes([seed_byte]) * 32)


KEY_A, KEY_B = _key(1), _key(2)
PUB_A, PUB_B = kiosk_signing.public_key_hex(KEY_A), kiosk_signing.public_key_hex(KEY_B)
MANIFEST = {
    "version": "0123456789abcdef",
    "min_python": "3.9",
    "files": [
        {
            "name": "update-kiosk.sh",
            "sha256": "ab" * 32,
            "mode": "0755",
            "target_path": "/usr/local/bin/update-kiosk.sh",
            "restart_unit": None,
            "enable": False,
        }
    ],
    "installer": [{"name": "setup-kiosk.sh", "sha256": "cd" * 32}],
}
HMAC_KEY = "ef" * 32


def _with_hmac(manifest: dict, key: str = HMAC_KEY) -> dict:
    tag = kiosk_signing.sign(manifest, bytes.fromhex(key))
    return {**manifest, "signature": tag, "sig_alg": "hmac-sha256"}


def _run(manifest, pinned: str = "", legacy: str = "") -> tuple[int, str]:
    """Run the embedded program the way the scripts do (python3 - <<block)."""
    body = manifest if isinstance(manifest, str) else json.dumps(manifest)
    env = {
        **os.environ,
        "MANIFEST_JSON": body,
        "CALVIN_PINNED_KEY": pinned,
        "CALVIN_LEGACY_HMAC_KEY": legacy,
    }
    done = subprocess.run(  # noqa: S603
        [sys.executable, "-"],
        input=_block(UPDATER),
        env=env,
        capture_output=True,
        text=True,
        timeout=60,
    )
    assert done.stderr == "", done.stderr
    return done.returncode, done.stdout.strip()


def test_installer_and_updater_embed_the_same_verifier():
    assert _block(INSTALLER) == _block(UPDATER)


def test_verifier_uses_only_the_standard_library(verifier):
    imports = re.findall(r"^(?:import|from) (.+)$", _block(UPDATER), re.MULTILINE)
    assert imports == ["hashlib, hmac, json, os, sys"]


# RFC 8032 section 7.1, TEST 1-3: (public key, message, signature).
RFC8032 = [
    (
        "d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a",
        "",
        "e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e06522490155"
        "5fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b",
    ),
    (
        "3d4017c3e843895a92b70aa74d1b7ebc9c982ccf2ec4968cc0cd55f12af4660c",
        "72",
        "92a009a9f0d4cab8720e820b5f642540a2b27b5416503f8fb3762223ebdb69da"
        "085ac1e43e15996e458f3613d0f11d8c387b2eaeb4302aeeb00d291612bb0c00",
    ),
    (
        "fc51cd8e6218a1a38da47ed00230f0580816ed13ba3303ac5deb911548908025",
        "af82",
        "6291d657deec24024827e69c3abe01a30ce548a284743a445e3680d7db5ac3ac"
        "18ff9b538d16f290ae67f760984dc6594a7c15e9716ed28dc027beceea1ec40a",
    ),
]


@pytest.mark.parametrize("public,message,signature", RFC8032)
def test_ed25519_rfc8032_vectors(verifier, public, message, signature):
    pub, msg, sig = bytes.fromhex(public), bytes.fromhex(message), bytes.fromhex(signature)
    assert verifier.ed25519_verify(pub, msg, sig) is True
    assert verifier.ed25519_verify(pub, msg + b"\x00", sig) is False
    for i in (0, 31, 32, 63):
        bad = bytearray(sig)
        bad[i] ^= 0x01
        assert verifier.ed25519_verify(pub, msg, bytes(bad)) is False
    bad_pub = bytearray(pub)
    bad_pub[0] ^= 0x01
    assert verifier.ed25519_verify(bytes(bad_pub), msg, sig) is False


def test_ed25519_agrees_with_cryptography(verifier):
    for i in range(25):
        key = _key(i + 10)
        public = bytes.fromhex(kiosk_signing.public_key_hex(key))
        message = hashlib.sha256(bytes([i])).digest() * (i % 5)
        signature = key.sign(message)
        assert verifier.ed25519_verify(public, message, signature) is True
        assert verifier.ed25519_verify(public, message + b"x", signature) is False
        other = bytes.fromhex(kiosk_signing.public_key_hex(_key(i + 100)))
        assert verifier.ed25519_verify(other, message, signature) is False


def test_ed25519_rejects_malformed_input(verifier):
    public = bytes.fromhex(PUB_A)
    signature = KEY_A.sign(b"m")
    assert verifier.ed25519_verify(public[:31], b"m", signature) is False
    assert verifier.ed25519_verify(public, b"m", signature[:63]) is False
    assert verifier.ed25519_verify(public, b"m", signature + b"\x00") is False
    # S must be below the group order (no second encoding of a valid signature).
    s = int.from_bytes(signature[32:], "little") + verifier.L
    assert verifier.ed25519_verify(public, b"m", signature[:32] + s.to_bytes(32, "little")) is False
    # Not a point on the curve.
    assert verifier.ed25519_verify(b"\xff" * 32, b"m", signature) is False
    assert verifier.ed25519_verify(public, b"m", b"\xff" * 32 + signature[32:]) is False


# --- the whole check, on manifests the server's signer produced --------------


def test_first_use_pins_the_key_that_signed():
    signed = kiosk_signing.sign_ed25519(MANIFEST, [KEY_A])
    assert _run(signed) == (0, f"pin {PUB_A}")


def test_pinned_key_accepts_its_own_signature():
    signed = kiosk_signing.sign_ed25519(MANIFEST, [KEY_A])
    assert _run(signed, pinned=PUB_A) == (0, f"ok {PUB_A}")


def test_signature_from_the_real_server_path_is_accepted(tmp_path, monkeypatch):
    """build_signed_manifest() on the real bundle, checked by the screen's program."""
    from app.services import kiosk_bundle

    monkeypatch.setattr(kiosk_bundle.settings, "kiosk_update_key_path", tmp_path / "u.key")
    legacy = tmp_path / "kiosk-signing.key"
    legacy.write_text(HMAC_KEY)
    monkeypatch.setattr(kiosk_bundle.settings, "kiosk_signing_key_path", legacy)
    signed = kiosk_bundle.build_signed_manifest(REPO)
    public = kiosk_bundle.signing_public_key()
    assert _run(signed, pinned=public) == (0, f"ok {public}")
    assert _run(signed, legacy=HMAC_KEY) == (0, f"pin {public}")
    assert _run(signed, pinned=PUB_B)[0] == 1


@pytest.mark.parametrize("pinned", ["", PUB_A])
@pytest.mark.parametrize(
    "manifest",
    [
        MANIFEST,  # no signature fields at all
        {**MANIFEST, "signing_key": PUB_A},
        {**MANIFEST, "signing_key": PUB_A, "ed25519_signatures": "x"},
        {**MANIFEST, "signing_key": "nope", "ed25519_signatures": []},
        _with_hmac(MANIFEST),  # the older shared-key signature alone is not enough
    ],
)
def test_unsigned_manifest_is_refused(manifest, pinned):
    code, out = _run(manifest, pinned=pinned)
    assert code == 1
    assert "does not sign its updates" in out


@pytest.mark.parametrize("pinned", ["", PUB_A])
@pytest.mark.parametrize("body", ["", "not json", "[]", '"text"', "null"])
def test_unreadable_manifest_is_refused(body, pinned):
    code, out = _run(body, pinned=pinned)
    assert code == 1
    assert "could not be read" in out


def _changed(signed: dict, path, value) -> dict:
    out = json.loads(json.dumps(signed))
    target = out
    for part in path[:-1]:
        target = target[part]
    target[path[-1]] = value
    return out


@pytest.mark.parametrize(
    "path,value",
    [
        (("version",), "ffffffffffffffff"),
        (("min_python",), "3.0"),
        (("files", 0, "sha256"), "00" * 32),
        (("files", 0, "target_path"), "/usr/local/bin/x"),
        (("files", 0, "mode"), "4755"),
        (("files", 0, "name"), "calvin_display_agent.py"),
        (("installer", 0, "sha256"), "00" * 32),
        (("added",), 1),
    ],
)
def test_any_change_after_signing_is_refused(path, value):
    signed = _changed(kiosk_signing.sign_ed25519(MANIFEST, [KEY_A]), path, value)
    assert _run(signed, pinned=PUB_A)[0] == 1
    assert _run(signed)[0] == 1  # first use checks the signature too


def test_other_key_is_refused_once_pinned():
    signed = kiosk_signing.sign_ed25519(MANIFEST, [KEY_B])
    code, out = _run(signed, pinned=PUB_A)
    assert code == 1
    assert "not signed by the Calvin server this screen trusts" in out


def test_relabelled_or_replayed_signatures_are_refused():
    by_b = kiosk_signing.sign_ed25519(MANIFEST, [KEY_B])
    # B's signature under A's name.
    relabelled = _changed(by_b, ("ed25519_signatures", 0, "key"), PUB_A)
    assert _run(relabelled, pinned=PUB_A)[0] == 1
    # A's signature over another manifest, attached to this one.
    other = kiosk_signing.sign_ed25519({**MANIFEST, "version": "1" * 16}, [KEY_A])
    replayed = {
        **kiosk_signing.sign_ed25519(MANIFEST, [KEY_A]),
        "ed25519_signatures": other["ed25519_signatures"],
    }
    assert _run(replayed, pinned=PUB_A)[0] == 1
    # Junk in the list is skipped, not fatal, and does not count.
    junk = {
        **kiosk_signing.sign_ed25519(MANIFEST, [KEY_A]),
        "ed25519_signatures": [None, {"key": PUB_A}, {"key": PUB_A, "sig": "zz"}],
    }
    assert _run(junk, pinned=PUB_A)[0] == 1


def test_signature_without_the_context_prefix_is_refused():
    """A signature over the bare canonical JSON is not a manifest signature."""
    body = {**MANIFEST, "signing_key": PUB_A}
    bare = KEY_A.sign(kiosk_signing.canonical(body)).hex()
    manifest = {**body, "ed25519_signatures": [{"key": PUB_A, "sig": bare}]}
    assert _run(manifest, pinned=PUB_A)[0] == 1


@pytest.mark.parametrize("pinned", ["damaged", "ab" * 31, "AB" * 32, PUB_A + "0", "zz" * 32])
def test_damaged_pin_is_refused_and_never_first_use(pinned):
    signed = kiosk_signing.sign_ed25519(MANIFEST, [KEY_A])
    code, out = _run(signed, pinned=pinned)
    assert code == 1
    assert "saved on this screen is damaged" in out


def test_rotation_moves_the_pin_only_when_both_keys_signed():
    # Server moved from A to B and still signs with A: a screen on A follows.
    rotated = kiosk_signing.sign_ed25519(MANIFEST, [KEY_B, KEY_A])
    assert rotated["signing_key"] == PUB_B
    assert _run(rotated, pinned=PUB_A) == (0, f"pin {PUB_B}")
    assert _run(rotated, pinned=PUB_B) == (0, f"ok {PUB_B}")
    # Named new key without its own signature: no move.
    only_old = {**rotated, "ed25519_signatures": rotated["ed25519_signatures"][1:]}
    code, out = _run(only_old, pinned=PUB_A)
    assert code == 1
    assert "does not match the key the server names" in out
    # Signed by the new key only: a screen on the old key refuses.
    only_new = {**rotated, "ed25519_signatures": rotated["ed25519_signatures"][:1]}
    assert _run(only_new, pinned=PUB_A)[0] == 1


def test_shared_key_must_vouch_for_the_first_pin():
    signed = kiosk_signing.sign_ed25519(MANIFEST, [KEY_A])
    assert _run(_with_hmac(signed), legacy=HMAC_KEY) == (0, f"pin {PUB_A}")
    # No HMAC fields, a wrong tag, a wrong algorithm name, a malformed key.
    assert _run(signed, legacy=HMAC_KEY)[0] == 1
    assert _run(_with_hmac(signed, "00" * 32), legacy=HMAC_KEY)[0] == 1
    assert _run({**_with_hmac(signed), "sig_alg": "hmac-sha512"}, legacy=HMAC_KEY)[0] == 1
    assert _run(_with_hmac(signed), legacy="not-hex")[0] == 1
    # The HMAC covers the Ed25519 fields: swapping the key in after the fact fails.
    swapped = {**_with_hmac(signed), **kiosk_signing.sign_ed25519(MANIFEST, [KEY_B])}
    swapped["signature"] = _with_hmac(signed)["signature"]
    assert _run(swapped, legacy=HMAC_KEY)[0] == 1
    # Once pinned, the shared key is not consulted at all.
    assert _run(signed, pinned=PUB_A, legacy=HMAC_KEY) == (0, f"ok {PUB_A}")
    assert _run(_with_hmac(kiosk_signing.sign_ed25519(MANIFEST, [KEY_B])), pinned=PUB_A)[0] == 1


def test_shell_test_signer_matches_the_server():
    """scripts/tests/helpers/sign-manifest.py signs exactly as kiosk_signing does."""
    seed = "01" * 32
    done = subprocess.run(  # noqa: S603
        [sys.executable, str(TEST_SIGNER), "--seed", seed, "--hmac-key", HMAC_KEY],
        input=json.dumps(MANIFEST),
        capture_output=True,
        text=True,
        timeout=60,
        check=True,
    )
    from_helper = json.loads(done.stdout)
    want = kiosk_signing.sign_ed25519(MANIFEST, [KEY_A])
    tag = hmac.new(bytes.fromhex(HMAC_KEY), kiosk_signing.canonical(want), hashlib.sha256)
    assert from_helper == {**want, "signature": tag.hexdigest(), "sig_alg": "hmac-sha256"}
    fp = subprocess.run(  # noqa: S603
        [sys.executable, str(TEST_SIGNER), "--seed", seed, "--fingerprint"],
        capture_output=True,
        text=True,
        timeout=60,
        check=True,
    )
    assert fp.stdout.strip() == kiosk_signing.fingerprint(PUB_A)


def test_scripts_compute_the_fingerprint_like_the_server():
    """The one-liner in both scripts is the server's fingerprint()."""
    pattern = re.compile(
        r"python3?\S* -c '(import hashlib, sys\nh = hashlib\.sha256.*?)' \"\$1\"", re.DOTALL
    )
    for path in (INSTALLER, UPDATER):
        text = path.read_text().replace('"$PYTHON"', "python3")
        found = pattern.findall(text)
        assert len(found) == 1, path.name
        done = subprocess.run(  # noqa: S603
            [sys.executable, "-c", found[0], PUB_A],
            capture_output=True,
            text=True,
            timeout=60,
            check=True,
        )
        assert done.stdout.strip() == kiosk_signing.fingerprint(PUB_A)
