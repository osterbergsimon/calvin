#!/usr/bin/env bash
# Calvin — one-command kiosk installer for a fresh Raspberry Pi OS.
#
# The Calvin server serves this file at /api/kiosks/install.sh with its own URL
# baked in, so on the Pi:
#
#   curl -fsSL http://<server>:8000/api/kiosks/install.sh | sudo bash
#
# Kiosk updates are signed by the server. This installer pins the server's public
# key on the Pi (the key is baked in below when the server serves this file),
# prints its fingerprint and, with a terminal, waits so you can compare it with
# Settings > Screens > Add a screen, and installs only what that key signed.
# A different fingerprint is a reason to stop. In the piped form above the same
# one is no proof: that form trusts this one download. The forms that check the
# first install are in docs/setup/KIOSK_INSTALL.md.
#
# It downloads setup-kiosk.sh + setup-common.sh and the updater from the same
# server (never from GitHub, so the kiosk always matches the server's version),
# checks them against the signed bundle manifest, runs setup-kiosk.sh, and
# reboots into the kiosk.
#
# Run from a checkout (or baked onto a card by bake-kiosk-firstrun.sh) the URL is
# not baked in, so pass --backend-url.
set -euo pipefail

# Everything runs inside main(), called on the last line, so a truncated download
# runs nothing.

# Replaced by the server when it serves this file; stays a placeholder otherwise.
SERVER_URL='@CALVIN_SERVER_URL@'
case "$SERVER_URL" in @*) SERVER_URL="" ;; esac
# The server's public update key (64 hex characters). Replaced by the server
# when it serves this file; otherwise the installer asks the server for it.
SERVER_KEY='@CALVIN_SERVER_KEY@'
case "$SERVER_KEY" in @*) SERVER_KEY="" ;; esac
# Replaced by the server (or a baked card) only with a one-time install code;
# stays a placeholder otherwise.
PAIR_CODE='__PAIR_CODE__'
case "$PAIR_CODE" in __*) PAIR_CODE="" ;; esac

# Where the pinned key lives on the Pi (root-owned; the updater reads it).
SERVER_KEY_FILE="${CALVIN_KIOSK_SERVER_KEY_FILE:-/etc/calvin-kiosk/server-key}"
REBOOT_DELAY="${CALVIN_INSTALL_REBOOT_DELAY:-5}"
# Replaced by bake-kiosk-firstrun.sh --key-fingerprint; stays a placeholder otherwise.
KEY_FINGERPRINT='__KEY_FINGERPRINT__'
case "$KEY_FINGERPRINT" in __*) KEY_FINGERPRINT="" ;; esac
REPLACE_KEY=0
UNATTENDED=0
REBOOT=1
DISPLAY_STACK=""  # empty = let setup-kiosk.sh decide (env / existing config / auto)
work=""  # global: the EXIT trap runs after main() returns

log() { printf '[calvin-install] %s\n' "$*"; }
die() { printf '[calvin-install] ERROR: %s\n' "$*" >&2; exit 1; }

usage() {
    cat <<EOF
Usage: install-kiosk.sh [options]

Turns this Raspberry Pi into a Calvin kiosk for a Calvin server.

Options:
  --backend-url <URL>        Calvin server (default: the server this script came from${SERVER_URL:+, $SERVER_URL})
  --key-fingerprint <FP>     Install only if the server's key has this fingerprint
                             (Settings > Screens > Add a screen shows it)
  --replace-key              This Pi already trusts another Calvin server's key:
                             trust this server instead
  --display-stack <STACK>    auto (default; cog on every board), x11 (Chromium),
                             wayland (labwc) or cog (WPE WebKit on DRM/KMS).
                             Re-run with another value to switch an existing
                             kiosk in place; all stacks stay installed.
  --pair-code <CODE>         One-time code from Settings > Screens > Add a
                             screen. It pairs this screen once, for 30 minutes.
  --unattended               Do not wait for an answer at the key's fingerprint
  --no-reboot                Do not reboot when done
  -h, --help                 Show this help
EOF
}

need_value() { [ "$2" -ge 2 ] || die "$1 needs a value"; }

retired_key_option() {
    log "note: --signing-key is no longer used and was ignored; this Pi pins the server's public key instead"
}

key_fingerprint() {  # $1 = public key (64 hex) -> xxxx-xxxx-... (8 groups)
    python3 -c 'import hashlib, sys
h = hashlib.sha256(bytes.fromhex(sys.argv[1])).hexdigest()[:32]
print("-".join(h[i:i + 4] for i in range(0, 32, 4)))' "$1" 2>/dev/null || echo "unreadable"
}

# The key this Pi already trusts, or nothing. A damaged file yields "damaged".
read_pinned_key() {
    [ -e "$SERVER_KEY_FILE" ] || return 0
    local key
    key="$(tr -d '[:space:]' < "$SERVER_KEY_FILE" 2>/dev/null || true)"
    printf '%s' "${key:-damaged}"
}

save_pinned_key() {  # $1 = public key (64 hex)
    local dir tmp
    dir="$(dirname "$SERVER_KEY_FILE")"
    mkdir -p "$dir" || return 1
    tmp="$(mktemp "$dir/.server-key.XXXXXX")" || return 1
    if printf '%s\n' "$1" > "$tmp" && chmod 0644 "$tmp" && sync "$tmp" \
        && mv -f "$tmp" "$SERVER_KEY_FILE"; then
        sync "$dir" || true  # a power cut must not leave an empty or missing key
        return 0
    fi
    rm -f "$tmp"
    return 1
}

# Let a person compare the fingerprint before anything is installed. Asks on the
# terminal itself, because under `curl | bash` stdin is this script. Without a
# terminal (first-boot card, unattended install) there is nobody to ask: go on.
confirm_fingerprint() {
    [ "$UNATTENDED" = 0 ] || return 0
    { exec 3<>/dev/tty; } 2>/dev/null || return 0
    printf '%s\n%s' \
        "[calvin-install] Does Settings > Screens > Add a screen show the same fingerprint?" \
        "[calvin-install] Press Enter to go on, or Ctrl+C to stop if it is different: " >&3
    local _answer
    read -r _answer <&3 || { exec 3>&-; die "no answer; nothing was installed"; }
    exec 3>&-
}

manifest_verdict() {  # $1 = manifest JSON, $2 = trusted key
    MANIFEST_JSON="$1" CALVIN_PINNED_KEY="$2" CALVIN_LEGACY_HMAC_KEY="" python3 - <<'PY'
# >>> calvin-manifest-verify (identical in install-kiosk.sh and update-kiosk.sh)
# Checks the Ed25519 signature on a kiosk bundle manifest; standard library only.
#   MANIFEST_JSON           the manifest as fetched
#   CALVIN_PINNED_KEY       the trusted public key (64 hex), or empty: first use
#   CALVIN_LEGACY_HMAC_KEY  shared key of an older install; checked on first use
# Prints "ok <key>" (the pin stands) or "pin <key>" (save this key) and exits 0;
# prints why not and exits 1.
import hashlib, hmac, json, os, sys

P = 2**255 - 19
L = 2**252 + 27742317777372353535851937790883648493
D = -121665 * pow(121666, P - 2, P) % P
SQRT_M1 = pow(2, (P - 1) // 4, P)

def recover_x(y, sign):
    if y >= P:
        return None
    x2 = (y * y - 1) * pow(D * y * y + 1, P - 2, P) % P
    if x2 == 0:
        return None if sign else 0
    x = pow(x2, (P + 3) // 8, P)
    if (x * x - x2) % P:
        x = x * SQRT_M1 % P
    if (x * x - x2) % P:
        return None
    return P - x if (x & 1) != sign else x

def decode_point(raw):
    y = int.from_bytes(raw, "little")
    sign = y >> 255
    y &= (1 << 255) - 1
    x = recover_x(y, sign)
    return None if x is None else (x, y, 1, x * y % P)

def add(a, b):
    A = (a[1] - a[0]) * (b[1] - b[0]) % P
    B = (a[1] + a[0]) * (b[1] + b[0]) % P
    C = 2 * a[3] * b[3] * D % P
    Z = 2 * a[2] * b[2] % P
    E, F, G, H = B - A, Z - C, Z + C, B + A
    return (E * F % P, G * H % P, F * G % P, E * H % P)

def mul(s, p):
    q = (0, 1, 1, 0)
    while s:
        if s & 1:
            q = add(q, p)
        p = add(p, p)
        s >>= 1
    return q

def same_point(a, b):
    return (a[0] * b[2] - b[0] * a[2]) % P == 0 and (a[1] * b[2] - b[1] * a[2]) % P == 0

BASE_Y = 4 * pow(5, P - 2, P) % P
BASE = (recover_x(BASE_Y, 0), BASE_Y, 1, recover_x(BASE_Y, 0) * BASE_Y % P)

def ed25519_verify(public, message, signature):
    if len(public) != 32 or len(signature) != 64:
        return False
    A = decode_point(public)
    R = decode_point(signature[:32])
    s = int.from_bytes(signature[32:], "little")
    if A is None or R is None or s >= L:
        return False
    h = int.from_bytes(hashlib.sha512(signature[:32] + public + message).digest(), "little") % L
    return same_point(mul(s, BASE), add(R, mul(h, A)))

def fail(message):
    sys.stdout.write(message + "\n")
    sys.exit(1)

def is_key(value):
    return isinstance(value, str) and len(value) == 64 and all(c in "0123456789abcdef" for c in value)

def canonical(obj):
    return json.dumps(obj, sort_keys=True, separators=(",", ":")).encode()

def check_manifest():
    try:
        m = json.loads(os.environ["MANIFEST_JSON"])
    except Exception:
        m = None
    if not isinstance(m, dict):
        fail("Update refused: the server's answer could not be read.")
    pinned = os.environ.get("CALVIN_PINNED_KEY", "")
    legacy = os.environ.get("CALVIN_LEGACY_HMAC_KEY", "")
    if pinned and not is_key(pinned):
        fail("Update refused: the server key saved on this screen is damaged or missing. "
             "Run the install command on this screen again.")
    legacy_sig = m.pop("signature", None)
    legacy_alg = m.pop("sig_alg", None)
    if legacy and not pinned:
        # A screen installed with the shared key: that key vouches for the manifest
        # (and so for the public key in it) before the public key is saved.
        try:
            tag = hmac.new(bytes.fromhex(legacy), canonical(m), hashlib.sha256).hexdigest()
        except ValueError:
            tag = ""
        if legacy_alg != "hmac-sha256" or not tag or not hmac.compare_digest(tag, str(legacy_sig)):
            fail("Update refused: it is not signed by the Calvin server this screen trusts. "
                 "Nothing was changed. If the server was reinstalled or moved, run the "
                 "install command here again, ending with: sudo bash -s -- --replace-key")
    signatures = m.pop("ed25519_signatures", None)
    current = m.get("signing_key")
    if not is_key(current) or not isinstance(signatures, list):
        fail("Update refused: this Calvin server does not sign its updates. "
             "Update the server, then try again.")
    message = b"calvin-kiosk-manifest-v1\n" + canonical(m)

    def signed_by(key):
        for entry in signatures:
            if not isinstance(entry, dict) or entry.get("key") != key:
                continue
            try:
                sig = bytes.fromhex(str(entry.get("sig")))
            except ValueError:
                continue
            if ed25519_verify(bytes.fromhex(key), message, sig):
                return True
        return False

    if pinned and not signed_by(pinned):
        fail("Update refused: it is not signed by the Calvin server this screen trusts. "
             "Nothing was changed. If the server was reinstalled or moved, run the "
             "install command here again, ending with: sudo bash -s -- --replace-key")
    if current != pinned and not signed_by(current):
        fail("Update refused: its signature does not match the key the server names. "
             "Nothing was changed.")
    sys.stdout.write(("ok " if current == pinned else "pin ") + current + "\n")

if __name__ == "__main__":
    check_manifest()
# <<< calvin-manifest-verify
PY
}

main() {
while [ "$#" -gt 0 ]; do
    case "$1" in
        --backend-url) need_value "$1" "$#"; SERVER_URL="$2"; shift 2 ;;
        --backend-url=*) SERVER_URL="${1#*=}"; shift ;;
        --key-fingerprint) need_value "$1" "$#"; KEY_FINGERPRINT="$2"; shift 2 ;;
        --key-fingerprint=*) KEY_FINGERPRINT="${1#*=}"; shift ;;
        --replace-key) REPLACE_KEY=1; shift ;;
        # Retired: this Pi pins the server's public key; no shared key is used.
        --signing-key|--signing-key-file) need_value "$1" "$#"; retired_key_option; shift 2 ;;
        --signing-key=*|--signing-key-file=*) retired_key_option; shift ;;
        --display-stack) need_value "$1" "$#"; DISPLAY_STACK="$2"; shift 2 ;;
        --display-stack=*) DISPLAY_STACK="${1#*=}"; shift ;;
        --pair-code) need_value "$1" "$#"; PAIR_CODE="$2"; shift 2 ;;
        --pair-code=*) PAIR_CODE="${1#*=}"; shift ;;
        --unattended) UNATTENDED=1; shift ;;
        --no-reboot) REBOOT=0; shift ;;
        -h|--help) usage; exit 0 ;;
        *) usage >&2; die "unknown argument: $1" ;;
    esac
done

SERVER_URL="${SERVER_URL%/}"
[ -n "$SERVER_URL" ] || die "no server URL; pass --backend-url http://<server>:8000"
case "$SERVER_URL" in http://*|https://*) ;; *) die "--backend-url must start with http:// or https://" ;; esac
case "$DISPLAY_STACK" in
    ""|auto|x11|wayland|cog) ;;
    *) die "--display-stack must be auto, x11, wayland or cog (got: $DISPLAY_STACK)" ;;
esac
if [ -n "$PAIR_CODE" ]; then
    # Whole-string match: grep is line-wise, so a multi-line value would pass it
    # and then be embedded in the generated installer (review m5).
    [[ "$PAIR_CODE" =~ ^clv_pair_[A-Za-z0-9_-]{22,64}$ ]] \
        || die "--pair-code is not a Calvin one-time install code"
fi
[ "$(id -u)" -eq 0 ] || die "run as root: curl -fsSL $SERVER_URL/api/kiosks/install.sh | sudo bash"
for cmd in curl python3 sha256sum; do
    command -v "$cmd" >/dev/null 2>&1 || die "$cmd is required but not installed"
done

local manifest file_list name sha got url key_info pinned trusted verdict fingerprint
log "server: $SERVER_URL"

# --- the server's key ---
if [ -z "$SERVER_KEY" ]; then
    key_info="$(curl -fsSL "$SERVER_URL/api/kiosks/agent/signing-key")" \
        || die "cannot get the update key from $SERVER_URL (is the server running, reachable and up to date?)"
    SERVER_KEY="$(KEY_INFO="$key_info" python3 -c 'import json, os
try:
    print(json.loads(os.environ["KEY_INFO"]).get("publicKey", ""))
except Exception:
    pass')"
fi
[[ "$SERVER_KEY" =~ ^[0-9a-f]{64}$ ]] \
    || die "this Calvin server did not give a valid update key; update the server first"
fingerprint="$(key_fingerprint "$SERVER_KEY")"
log "server key fingerprint: $fingerprint"
if [ -n "$KEY_FINGERPRINT" ]; then
    [ "$(printf '%s' "$KEY_FINGERPRINT" | tr 'A-F' 'a-f')" = "$fingerprint" ] \
        || die "The server's key ($fingerprint) is not the one you gave ($KEY_FINGERPRINT). Nothing was installed."
else
    log "  if Settings > Screens > Add a screen on the server shows another one, stop here"
    confirm_fingerprint
fi

manifest="$(curl -fsSL "$SERVER_URL/api/kiosks/agent/manifest")" \
    || die "cannot reach $SERVER_URL/api/kiosks/agent/manifest (is the server running and reachable?)"

# --- which key vouches for the manifest ---
# A Pi that already trusts a key keeps it when that key signed this manifest (the
# same server, also after it moved to a new key). Any other server needs --replace-key.
pinned="$(read_pinned_key)"
trusted="$SERVER_KEY"
if [ -n "$pinned" ] && ! [[ "$pinned" =~ ^[0-9a-f]{64}$ ]]; then
    log "the server key saved on this Pi was damaged; saving it again"
elif [ -n "$pinned" ] && [ "$pinned" != "$SERVER_KEY" ]; then
    if manifest_verdict "$manifest" "$pinned" >/dev/null; then
        trusted="$pinned"
    elif [ "$REPLACE_KEY" = 1 ]; then
        log "replacing the server key this Pi trusted before"
    else
        die "This screen already trusts another Calvin server key ($(key_fingerprint "$pinned")). To move it to this server, run the command again with --replace-key (piped: ... | sudo bash -s -- --replace-key). Nothing was installed."
    fi
fi
if ! verdict="$(manifest_verdict "$manifest" "$trusted")"; then
    case "$verdict" in
        # The updater's advice (--replace-key) is for a saved key; here the key came
        # with this command, so only a fresh command helps.
        *"not signed by the Calvin server this screen trusts"*)
            verdict="The server's update list is not signed by the key above. Copy the command from Settings > Screens > Add a screen again and run that." ;;
    esac
    die "${verdict:-The signature check could not run.} Nothing was installed."
fi
case "$verdict" in
    "ok "*|"pin "*) ;;
    *) die "the signature check gave no answer; nothing was installed" ;;
esac
save_pinned_key "${verdict#* }" \
    || die "could not save the server's key in $SERVER_KEY_FILE; nothing was installed"
log "this Pi now installs only updates signed by that key"

# "<name> <sha256>" for the setup scripts and the updater, from the verified manifest.
file_list="$(MANIFEST_JSON="$manifest" python3 - <<'PY'
import json, os, sys
m = json.loads(os.environ["MANIFEST_JSON"])
installer = m.get("installer")
if not installer:
    sys.stderr.write("server manifest lists no installer files; update the Calvin server first\n")
    sys.exit(1)
for f in installer:
    print(f["name"], f["sha256"])
for f in m.get("files", []):
    if f["name"] == "update-kiosk.sh":
        print(f["name"], f["sha256"])
PY
)" || die "manifest check failed (see above)"

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
while read -r name sha; do
    case "$name" in
        setup-kiosk.sh|setup-common.sh) url="$SERVER_URL/api/kiosks/installer/$name" ;;
        update-kiosk.sh) url="$SERVER_URL/api/kiosks/agent/files/$name" ;;
        *) continue ;;
    esac
    curl -fsSL "$url" -o "$work/$name" || die "download failed: $name"
    got="$(sha256sum "$work/$name" | cut -d' ' -f1)"
    [ "$got" = "$sha" ] || die "checksum mismatch for $name; refusing to run it"
done <<< "$file_list"
[ -f "$work/setup-kiosk.sh" ] && [ -f "$work/setup-common.sh" ] \
    || die "server manifest is missing setup-kiosk.sh or setup-common.sh"
[ -f "$work/update-kiosk.sh" ] || die "server manifest is missing update-kiosk.sh"
# setup-kiosk.sh bootstraps with this verified copy of the updater.
export CALVIN_BOOTSTRAP_UPDATER="$work/update-kiosk.sh"
export CALVIN_KIOSK_SERVER_KEY_FILE="$SERVER_KEY_FILE"

log "running setup-kiosk.sh (installs the display stack, Chromium and the Calvin kiosk services)..."
# From $work, so its ./setup-common.sh lookup finds the verified copy. stdin from
# /dev/null: under `curl | bash` the rest of this script IS stdin, and a package
# prompt reading it would swallow it.
local setup_args=(--backend-url "$SERVER_URL")
[ -n "$DISPLAY_STACK" ] && setup_args+=(--display-stack "$DISPLAY_STACK")
[ -n "$PAIR_CODE" ] && setup_args+=(--pair-code "$PAIR_CODE")
(cd "$work" && bash ./setup-kiosk.sh "${setup_args[@]}") </dev/null

log "this Pi trusts the server key with fingerprint $(key_fingerprint "${verdict#* }")"
if [ "$REBOOT" = 1 ]; then
    log "done; rebooting into the kiosk in ${REBOOT_DELAY}s (Ctrl-C to cancel)"
    sleep "$REBOOT_DELAY"
    systemctl reboot
else
    log "done; reboot to start the kiosk: sudo reboot"
fi
}

main "$@"
