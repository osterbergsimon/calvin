"""Kiosk update bundle — the small file-set a kiosk needs, served from the checkout."""

import hashlib
import re
from dataclasses import dataclass
from pathlib import Path

from app.config import settings
from app.services import kiosk_signing

MIN_PYTHON = "3.9"


@dataclass(frozen=True)
class BundleFile:
    name: str
    repo_path: str
    target_path: str
    mode: str
    restart_unit: str | None
    enable: bool = False


BUNDLE_FILES: list[BundleFile] = [
    BundleFile(
        "calvin_display_agent.py",
        "deploy/kiosk-agent/calvin_display_agent.py",
        "/usr/local/bin/calvin_display_agent.py",
        "0755",
        "calvin-display-agent.service",
    ),
    BundleFile(
        "calvin-display-agent.service",
        "deploy/systemd/calvin-display-agent.service",
        "/etc/systemd/system/calvin-display-agent.service",
        "0644",
        "calvin-display-agent.service",
        enable=True,
    ),
    BundleFile(
        "calvin-kiosk-remote.service",
        "deploy/systemd/calvin-kiosk-remote.service",
        "/etc/systemd/system/calvin-kiosk-remote.service",
        "0644",
        "calvin-kiosk-remote.service",
        enable=True,
    ),
    BundleFile(
        "calvin-x.service",
        "deploy/systemd/calvin-x.service",
        "/etc/systemd/system/calvin-x.service",
        "0644",
        "calvin-x.service",
        enable=True,
    ),
    # Opt-in Wayland compositor. Never enabled by the bundle (enable=False): setup
    # enables exactly one of calvin-x/calvin-wayland, and the updater must not
    # re-enable the other behind its back. Not restarted on update either - a
    # compositor restart drops the session, so a changed unit applies at reboot.
    BundleFile(
        "calvin-wayland.service",
        "deploy/systemd/calvin-wayland.service",
        "/etc/systemd/system/calvin-wayland.service",
        "0644",
        None,
    ),
    # Opt-in cog stack (WPE WebKit on DRM/KMS). Like the Wayland unit it is never
    # enabled or restarted by a bundle update: setup enables exactly one display
    # owner, and restarting cog drops the panel (the display agent restarts it to
    # apply a rotation change).
    BundleFile(
        "calvin-cog.service",
        "deploy/systemd/calvin-cog.service",
        "/etc/systemd/system/calvin-cog.service",
        "0644",
        None,
    ),
    # Root half of the display agent on the cog stack (panel power + rotation).
    # The calvin user may run it only through the sudoers fragment setup installs.
    BundleFile(
        "calvin-cog-panel.sh",
        "deploy/kiosk-agent/calvin-cog-panel.sh",
        "/usr/local/bin/calvin-cog-panel.sh",
        "0755",
        None,
    ),
    # Started by the panel helper on screen-off: holds DRM master with the output
    # off. Never enabled; the next screen-off picks up a changed copy.
    BundleFile(
        "calvin-drm-hold.py",
        "deploy/kiosk-agent/calvin-drm-hold.py",
        "/usr/local/bin/calvin-drm-hold.py",
        "0755",
        None,
    ),
    BundleFile(
        "calvin-drm-hold.service",
        "deploy/systemd/calvin-drm-hold.service",
        "/etc/systemd/system/calvin-drm-hold.service",
        "0644",
        None,
    ),
    # labwc session config. setup-kiosk.sh writes the same bytes, so a kiosk that
    # switches stacks later gets the bundle's copy; backend tests pin them equal.
    BundleFile(
        "autostart",
        "deploy/kiosk-agent/labwc/autostart",
        "/home/calvin/.config/labwc/autostart",
        "0755",
        None,
    ),
    BundleFile(
        "rc.xml",
        "deploy/kiosk-agent/labwc/rc.xml",
        "/home/calvin/.config/labwc/rc.xml",
        "0644",
        None,
    ),
    BundleFile(
        "update-kiosk.sh",
        "deploy/kiosk-agent/update-kiosk.sh",
        "/usr/local/bin/update-kiosk.sh",
        "0755",
        None,
    ),
    BundleFile(
        "calvin-kiosk-update.service",
        "deploy/systemd/calvin-kiosk-update.service",
        "/etc/systemd/system/calvin-kiosk-update.service",
        "0644",
        None,
    ),
]

_BY_NAME = {bf.name: bf for bf in BUNDLE_FILES}

# Setup scripts the one-command installer (GET /api/kiosks/install.sh) downloads.
# They are served and hashed in the signed manifest, but are NOT bundle files:
# never installed by the updater and not part of the bundle version.
INSTALLER_FILES: dict[str, str] = {
    "setup-kiosk.sh": "scripts/setup-kiosk.sh",
    "setup-common.sh": "scripts/setup-common.sh",
}

INSTALL_SCRIPT_PATH = "deploy/kiosk-agent/install-kiosk.sh"
_SERVER_URL_PLACEHOLDER = "@CALVIN_SERVER_URL@"
# The server's public update key (64 hex characters), pinned by the installer.
_SERVER_KEY_PLACEHOLDER = "@CALVIN_SERVER_KEY@"
# Replaced only with a code that has the install-code shape, so nothing a caller
# sends can break out of the bash single-quoted assignment (calvin-0xns).
PAIR_CODE_PLACEHOLDER = "__PAIR_CODE__"
# Baked into a bash single-quoted string; the value comes from the request's Host
# header, so allow only plain URL characters (no quotes, $, backticks, spaces).
_SAFE_URL_RE = re.compile(r"https?://[A-Za-z0-9.\-\[\]:]+(/[A-Za-z0-9._~/\-]*)?")


def _root(root: Path | None) -> Path:
    if root is not None:
        return root
    return settings.kiosk_bundle_dir or settings.repo_dir


def _sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def read_bundle_file(name: str, root: Path | None = None) -> bytes:
    """Raw bytes for a bundle file. KeyError for any name not in the allowlist."""
    bf = _BY_NAME[name]  # KeyError => unknown/hostile name; never touches the filesystem
    return (_root(root) / bf.repo_path).read_bytes()


def read_installer_file(name: str, root: Path | None = None) -> bytes:
    """Raw bytes for an installer script. KeyError for any name not in the allowlist."""
    rel = INSTALLER_FILES[name]
    return (_root(root) / rel).read_bytes()


def render_install_script(
    server_url: str, root: Path | None = None, pair_code: str | None = None
) -> str:
    """The kiosk installer with this server's URL, public update key (and optional
    pair code) baked in.

    Empty URL if it is unsafe. The pair code is embedded only when it has the
    install-code shape; anything else (quotes, ``$``, spaces, a newline) is
    ignored, so the output equals the no-code render.
    """
    from app.services.kiosk_pairing import is_install_code

    url = server_url.rstrip("/")
    if not _SAFE_URL_RE.fullmatch(url):
        url = ""  # installer then insists on --backend-url
    template = (_root(root) / INSTALL_SCRIPT_PATH).read_text()
    script = template.replace(_SERVER_URL_PLACEHOLDER, url)
    script = script.replace(_SERVER_KEY_PLACEHOLDER, signing_public_key())
    if pair_code is not None and is_install_code(pair_code):
        script = script.replace(PAIR_CODE_PLACEHOLDER, pair_code)
    return script


def ensure_signing_key() -> Path:
    """Create the update signing key up front, before any screen asks for it."""
    kiosk_signing.load_or_create_update_key(settings.kiosk_update_key_path)
    return settings.kiosk_update_key_path


def signing_public_key() -> str:
    """This server's public update key (64 hex characters)."""
    key = kiosk_signing.load_or_create_update_key(settings.kiosk_update_key_path)
    return kiosk_signing.public_key_hex(key)


def signing_public_keys() -> list[str]:
    """The keys updates are signed with, current first; empty when they cannot be read."""
    try:
        keys = kiosk_signing.load_update_keys(settings.kiosk_update_key_path)
    except (OSError, ValueError):
        return []
    return [kiosk_signing.public_key_hex(key) for key in keys]


def signing_key_info() -> dict[str, str]:
    """What a screen pins and what a person compares."""
    public = signing_public_key()
    return {
        "alg": kiosk_signing.ED25519_ALG,
        "publicKey": public,
        "fingerprint": kiosk_signing.fingerprint(public),
    }


def build_manifest(root: Path | None = None) -> dict:
    r = _root(root)
    files = []
    for bf in BUNDLE_FILES:
        files.append(
            {
                "name": bf.name,
                "sha256": _sha256(r / bf.repo_path),
                "mode": bf.mode,
                "target_path": bf.target_path,
                "restart_unit": bf.restart_unit,
                "enable": bf.enable,
            }
        )
    installer = [
        {"name": name, "sha256": _sha256(r / rel)} for name, rel in INSTALLER_FILES.items()
    ]
    return {
        "version": _version_from(files),
        "min_python": MIN_PYTHON,
        "files": files,
        "installer": installer,
    }


def build_signed_manifest(root: Path | None = None) -> dict:
    """build_manifest() plus the signatures screens check.

    Ed25519: ``signing_key`` and ``ed25519_signatures`` (one per key; two while a
    rotation is open). The HMAC fields are added only when a shared key from an
    earlier version exists, for screens that still verify with it; that signature
    covers the Ed25519 fields too.
    """
    keys = kiosk_signing.load_update_keys(settings.kiosk_update_key_path)
    m = kiosk_signing.sign_ed25519(build_manifest(root), keys)
    legacy_path = Path(settings.kiosk_signing_key_path)
    if legacy_path.is_file():
        legacy = kiosk_signing.load_or_create_key(legacy_path)
        m = {**m, "signature": kiosk_signing.sign(m, legacy), "sig_alg": kiosk_signing.ALG}
    return m


def _version_from(files: list[dict]) -> str:
    blob = "\n".join(f"{f['name']}:{f['sha256']}" for f in sorted(files, key=lambda f: f["name"]))
    return hashlib.sha256(blob.encode("utf-8")).hexdigest()[:16]


# Every kiosk asks for the bundle version on each config poll (once a minute).
# Hashing the files each time is blocking I/O on the event loop, so the version
# is memoised per root and keyed on each file's (path, inode, mtime_ns, size): a
# stat is cheap, and any edit to a file changes its key and forces a re-hash. The
# inode catches an atomic replace (temp file renamed over) that keeps mtime and size.
_VERSION_CACHE: dict[Path, tuple[tuple[tuple[str, int, int, int], ...], str]] = {}


def _stat_key(r: Path) -> tuple[tuple[str, int, int, int], ...]:
    key = []
    for bf in BUNDLE_FILES:
        st = (r / bf.repo_path).stat()
        key.append((bf.repo_path, st.st_ino, st.st_mtime_ns, st.st_size))
    return tuple(key)


def bundle_version(root: Path | None = None) -> str:
    r = _root(root)
    key = _stat_key(r)
    cached = _VERSION_CACHE.get(r)
    if cached is not None and cached[0] == key:
        return cached[1]
    files = [{"name": bf.name, "sha256": _sha256(r / bf.repo_path)} for bf in BUNDLE_FILES]
    version = _version_from(files)
    _VERSION_CACHE[r] = (key, version)
    return version
