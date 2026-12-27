#!/usr/bin/env bash
# Calvin kiosk agent updater. Pulls the kiosk bundle from the local Calvin
# backend, verifies (manifest signature against the pinned server key, sha256,
# py_compile, min_python), backs up, atomic-swaps
# only changed files, restarts only affected services, auto-rolls-back if the
# agent fails to come up healthy. Pure bash + python3 (no jq).
set -euo pipefail

ENV_FILE="${CALVIN_KIOSK_ENV_FILE:-/etc/default/calvin-kiosk}"
# An exported CALVIN_CHROMIUM_GPU outranks the config file, which is sourced next
# and would otherwise replace it (same precedence as setup-common.sh).
CALVIN_CHROMIUM_GPU_ENV="${CALVIN_CHROMIUM_GPU:-}"
# shellcheck disable=SC1090
[ -f "$ENV_FILE" ] && . "$ENV_FILE"
# The Calvin server's public update key, pinned at install (or by the first run
# of this updater on a screen installed before keys were pinned). Root-owned;
# read, never sourced.
SERVER_KEY_FILE="${CALVIN_KIOSK_SERVER_KEY_FILE:-/etc/calvin-kiosk/server-key}"
# Shared key of an older install, if any: it only vouches for the first pin.
SIGNING_ENV_FILE="${CALVIN_KIOSK_SIGNING_ENV_FILE:-/etc/default/calvin-kiosk-signing}"
# shellcheck disable=SC1090
[ -f "$SIGNING_ENV_FILE" ] && . "$SIGNING_ENV_FILE"
: "${CALVIN_BACKEND_URL:?CALVIN_BACKEND_URL not set}"

CURL="${CALVIN_CURL:-curl}"
SYSTEMCTL="${CALVIN_SYSTEMCTL:-systemctl}"
PYTHON="${CALVIN_PYTHON:-python3}"
STATE_DIR="${CALVIN_AGENT_STATE_DIR:-/var/lib/calvin}"
# The agent runs as this user and keeps its run state (display-check, DDC bus) in
# ${STATE_DIR}/agent. STATE_DIR itself and the updater files in it stay root-owned.
AGENT_USER="${CALVIN_AGENT_USER:-calvin}"
AGENT_RUNTIME_DIR="${STATE_DIR}/agent"
CHOWN="${CALVIN_CHOWN:-chown}"
SYSTEMD_DIR="${CALVIN_SYSTEMD_DIR:-/etc/systemd/system}"
NM_CONF_DIR="${CALVIN_NM_CONF_DIR:-/etc/NetworkManager/conf.d}"
SYS_NET_DIR="${CALVIN_SYS_NET_DIR:-/sys/class/net}"
NMCLI="${CALVIN_NMCLI:-nmcli}"
IW="${CALVIN_IW:-iw}"
APT_GET="${CALVIN_APT_GET:-apt-get}"
WIFI_IFACE="${CALVIN_WIFI_IFACE:-wlan0}"
BIN_DIR="${CALVIN_BIN_DIR:-/usr/local/bin}"
LABWC_DIR="${CALVIN_LABWC_DIR:-/home/calvin/.config/labwc}"
DISPLAY_ENV_FILE="${CALVIN_KIOSK_DISPLAY_ENV_FILE:-/etc/default/calvin-kiosk-display}"
READY_MARKER="${CALVIN_AGENT_READY_MARKER:-/run/calvin/agent-ready}"
HEALTH_TIMEOUT="${CALVIN_UPDATE_HEALTH_TIMEOUT:-30}"
BACKUP_DIR="${STATE_DIR}/agent-backup"
VERSION_FILE="${STATE_DIR}/agent-version.json"
STATE_FILE="${STATE_DIR}/agent-update-state.json"
RECEIPT_FILE="${STATE_DIR}/agent-manifest.json"
KEY_SEEN_FILE="${STATE_DIR}/server-key-saved"
BASE="${CALVIN_BACKEND_URL%/}"

log() { printf '[update-kiosk] %s\n' "$*"; }

# --- signed manifest, pinned server key ---
# Nothing is downloaded or installed from a manifest that is not signed by the
# pinned key. A screen without a pin saves the key of the first manifest it
# verifies (once), and is strict from then on.

key_fingerprint() {  # $1 = public key (64 hex) -> xxxx-xxxx-... (8 groups)
  "$PYTHON" -c 'import hashlib, sys
h = hashlib.sha256(bytes.fromhex(sys.argv[1])).hexdigest()[:32]
print("-".join(h[i:i + 4] for i in range(0, 32, 4)))' "$1" 2>/dev/null || echo "unreadable"
}

# The pinned key, or nothing when there is no pin file. A pin file that is
# empty or unreadable yields "damaged", which never verifies; so does a missing
# one on a screen that has saved or used one before (KEY_SEEN_FILE).
read_pinned_key() {
  if [ ! -e "$SERVER_KEY_FILE" ]; then
    if [ -e "$KEY_SEEN_FILE" ]; then printf damaged; fi
    return 0
  fi
  local key
  key="$(tr -d '[:space:]' < "$SERVER_KEY_FILE" 2>/dev/null || true)"
  printf '%s' "${key:-damaged}"
}

# From here on a missing pin file is damage, not first use.
mark_key_saved() {
  { mkdir -p "$STATE_DIR" && : > "$KEY_SEEN_FILE"; } 2>/dev/null \
    || log "could not write ${KEY_SEEN_FILE}"
}

save_pinned_key() {  # $1 = public key (64 hex)
  local dir tmp
  [[ "$1" =~ ^[0-9a-f]{64}$ ]] || return 1
  dir="$(dirname "$SERVER_KEY_FILE")"
  mkdir -p "$dir" || return 1
  tmp="$(mktemp "$dir/.server-key.XXXXXX")" || return 1
  if printf '%s\n' "$1" > "$tmp" && chmod 0644 "$tmp" && sync "$tmp" \
    && mv -f "$tmp" "$SERVER_KEY_FILE"; then
    sync "$dir" || true  # a power cut must not leave an empty or missing key
    mark_key_saved
    return 0
  fi
  rm -f "$tmp"
  return 1
}

manifest_verdict() {  # $1 = manifest JSON, $2 = pinned key or empty
  MANIFEST_JSON="$1" CALVIN_PINNED_KEY="$2" \
    CALVIN_LEGACY_HMAC_KEY="${CALVIN_KIOSK_SIGNING_KEY:-}" "$PYTHON" - <<'PY'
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

# $1 = manifest JSON. Returns 0 when the manifest may be used (saving the pin
# first when this is the first use or the server moved to a new key). Otherwise
# returns non-zero with the reason in SIG_REASON.
SIG_REASON=""
check_manifest_signature() {
  local pinned verdict key
  SIG_REASON=""
  pinned="$(read_pinned_key)"
  if ! verdict="$(manifest_verdict "$1" "$pinned")"; then
    SIG_REASON="${verdict:-Update refused: the signature check could not run on this screen.}"
    return 1
  fi
  case "$verdict" in
    "ok "*) return 0 ;;
    "pin "*)
      key="${verdict#pin }"
      if ! save_pinned_key "$key"; then
        SIG_REASON="Update stopped: could not save the server's key on this screen (${SERVER_KEY_FILE})."
        return 1
      fi
      if [ -n "$pinned" ]; then
        log "the server moved to a new update key; this screen now trusts $(key_fingerprint "$key")"
      else
        log "this screen now trusts the server's update key $(key_fingerprint "$key")"
      fi
      return 0
      ;;
  esac
  SIG_REASON="Update refused: the signature check gave no answer."
  return 1
}

if [ "${1:-}" = "--show-key" ]; then
  _pinned="$(read_pinned_key)"
  if [ -z "$_pinned" ]; then
    log "no server key is saved on this screen yet"
  else
    log "server key fingerprint: $(key_fingerprint "$_pinned")"
  fi
  exit 0
fi

# Display stack of THIS kiosk (x11|wayland|cog). setup-kiosk records the resolved
# stack (cog by default on every board), so auto/missing only appears on an
# older or hand-edited config; X11 is the safe owner there, and it matches legacy
# kiosks installed before the stack setting existed.
display_stack() {
  local stack="${CALVIN_DISPLAY_STACK:-}"
  case "$stack" in
    wayland) echo wayland ;;
    cog) echo cog ;;
    *) echo x11 ;;
  esac
}

# The display owners of the OTHER stacks must never be re-enabled by an update:
# exactly one of calvin-x/calvin-wayland/calvin-cog owns tty1, and Chromium only
# runs on the X11/Wayland stacks.
unit_suppressed() {  # $1 = unit name
  local stack
  stack="$(display_stack)"
  case "$1" in
    calvin-x.service) [ "$stack" != x11 ] ;;
    calvin-wayland.service) [ "$stack" != wayland ] ;;
    calvin-cog.service) [ "$stack" != cog ] ;;
    calvin-kiosk-remote.service) [ "$stack" = cog ] ;;
    *) return 1 ;;
  esac
}

# Session env file the kiosk/display-agent units read (DISPLAY/XAUTHORITY on X11,
# XDG_SESSION_TYPE/WAYLAND_DISPLAY/XDG_RUNTIME_DIR on Wayland, and just an empty
# Chromium flag on cog). Older kiosks do not have it yet and these units require
# it, so create the current stack's file before anything is swapped. setup owns
# the content: an existing file is only touched for the Chromium flags line
# (sync_chromium_display_flags below).
#
# Chromium's GPU path (calvin-scuh): VC4-class boards (Pi 3 family, Zero 2 W, CM3)
# crash the renderer under Chromium's GPU process ("Aw, Snap! error 11"), so they
# get --disable-gpu. CALVIN_CHROMIUM_GPU=auto|on|off (environment, then
# /etc/default/calvin-kiosk) overrides the board detection.
calvin_board_model() {
  local file="${CALVIN_DEVICE_TREE_MODEL:-/proc/device-tree/model}"
  [ -r "$file" ] || return 0
  tr -d '\000' < "$file" | sed -e 's/[[:space:]]*$//'
}

board_is_vc4_class() {
  case "${1:-}" in
    *"Raspberry Pi 3"*|*"Raspberry Pi Zero 2"*|*"Compute Module 3"*) return 0 ;;
    *) return 1 ;;
  esac
}

# auto|on|off. A bad value must not brick the update path, so warn and keep the
# default (auto) instead of failing the update.
chromium_gpu_setting() {
  local requested="${CALVIN_CHROMIUM_GPU_ENV:-${CALVIN_CHROMIUM_GPU:-auto}}"
  case "$requested" in
    auto|on|off) printf '%s\n' "$requested" ;;
    *)
      log "ignoring invalid CALVIN_CHROMIUM_GPU=${requested} (expected auto, on or off); using auto" >&2
      printf 'auto\n'
      ;;
  esac
}

chromium_display_flags() {  # $1 = stack
  local stack="$1" disable_gpu=0
  local -a flags=()
  case "$(chromium_gpu_setting)" in
    off) disable_gpu=1 ;;
    auto) board_is_vc4_class "$(calvin_board_model)" && disable_gpu=1 ;;
  esac
  [ "$stack" = "wayland" ] && flags+=(--ozone-platform=wayland)
  [ "$disable_gpu" = 1 ] && flags+=(--disable-gpu)
  local IFS=' '
  printf '%s\n' "${flags[*]:-}"
}

ensure_display_env() {
  [ -f "$DISPLAY_ENV_FILE" ] && return 0
  local uid flags
  uid="$(id -u calvin 2>/dev/null || echo 1000)"
  flags="$(chromium_display_flags "$(display_stack)")"
  mkdir -p "$(dirname "$DISPLAY_ENV_FILE")"
  if [ "$(display_stack)" = cog ]; then
    cat > "$DISPLAY_ENV_FILE" <<EOF
# Calvin kiosk display session (stack: cog). Created by update-kiosk.sh;
# re-run the kiosk installer to change stacks. cog owns DRM/KMS directly, so
# there is no X or Wayland session to publish; Chromium does not run here.
CALVIN_CHROMIUM_DISPLAY_FLAGS=${flags}
EOF
  elif [ "$(display_stack)" = wayland ]; then
    cat > "$DISPLAY_ENV_FILE" <<EOF
# Calvin kiosk display session (stack: wayland). Created by update-kiosk.sh;
# re-run the kiosk installer to change stacks.
XDG_SESSION_TYPE=wayland
WAYLAND_DISPLAY=wayland-0
XDG_RUNTIME_DIR=/run/user/${uid}
CALVIN_CHROMIUM_DISPLAY_FLAGS=${flags}
EOF
  else
    cat > "$DISPLAY_ENV_FILE" <<EOF
# Calvin kiosk display session (stack: x11). Created by update-kiosk.sh;
# re-run the kiosk installer to change stacks.
DISPLAY=:0
XAUTHORITY=/home/calvin/.Xauthority
CALVIN_CHROMIUM_DISPLAY_FLAGS=${flags}
EOF
  fi
  chmod 0644 "$DISPLAY_ENV_FILE"
  log "created ${DISPLAY_ENV_FILE} for the $(display_stack) stack"
}

ensure_display_env

# Set KEY=VALUE in a .env-style file in place, adding the line when missing and
# leaving every other line (operator settings, comments) alone.
set_env_line() {  # $1 = file, $2 = key, $3 = value
  local file="$1" tmp
  tmp="$(mktemp)"
  UPSERT_KEY="$2" UPSERT_VALUE="$3" awk '
    BEGIN { k = ENVIRON["UPSERT_KEY"]; v = ENVIRON["UPSERT_VALUE"]; done = 0 }
    index($0, k "=") == 1 { if (!done) print k "=" v; done = 1; next }
    { print }
    END { if (!done) print k "=" v }
  ' "$file" > "$tmp"
  cat "$tmp" > "$file"   # rewrite in place: keeps owner and mode
  rm -f "$tmp"
}

current_display_flags() {
  local line
  line="$(grep -m1 '^CALVIN_CHROMIUM_DISPLAY_FLAGS=' "$DISPLAY_ENV_FILE" 2>/dev/null || true)"
  printf '%s' "${line#CALVIN_CHROMIUM_DISPLAY_FLAGS=}"
}

# The flag depends on the board and the setting, not on the bundle: recompute it
# on every run, including one that changes nothing else. Returns 0 when the line
# changed, so the caller restarts the kiosk unit to apply it now.
sync_chromium_display_flags() {
  local want
  [ -f "$DISPLAY_ENV_FILE" ] || return 1
  want="$(chromium_display_flags "$(display_stack)")"
  [ "$(current_display_flags)" = "$want" ] && return 1
  set_env_line "$DISPLAY_ENV_FILE" CALVIN_CHROMIUM_DISPLAY_FLAGS "$want"
  log "set CALVIN_CHROMIUM_DISPLAY_FLAGS='${want}' in ${DISPLAY_ENV_FILE}"
  return 0
}

FLAGS_CHANGED=0
if sync_chromium_display_flags; then FLAGS_CHANGED=1; fi

restart_kiosk_for_flags() {
  [ "$FLAGS_CHANGED" = 1 ] || return 0
  [ "$(display_stack)" = cog ] && return 0   # no Chromium on the cog stack
  [ -f "$SYSTEMD_DIR/calvin-kiosk-remote.service" ] || return 0
  # restart_all() already covers a changed unit file.
  [ -z "${RESTART_UNITS[calvin-kiosk-remote.service]:-}" ] || return 0
  "$SYSTEMCTL" restart calvin-kiosk-remote.service \
    || log "restart failed: calvin-kiosk-remote.service"
}

path_allowed() {  # $1 = absolute target path
  case "$1" in
    *..*) return 1 ;;                         # no traversal
    "$BIN_DIR"/*|"$SYSTEMD_DIR"/*|"$LABWC_DIR"/*) return 0 ;;
    *) return 1 ;;
  esac
}

# The bundle's files, pinned (K7): each may only go to its own path with its own
# mode, and only these units may be restarted or enabled. Keep in sync with
# BUNDLE_FILES in backend/app/services/kiosk_bundle.py (a backend test checks).
# A manifest naming a file not listed here is refused, unless it also ships a
# newer update-kiosk.sh, which is then re-run to install the rest.
pinned_entry() {  # $1 = name -> "<dir> <mode>"
  case "$1" in
    calvin_display_agent.py|update-kiosk.sh|calvin-drm-hold.py|calvin-cog-panel.sh) echo "$BIN_DIR 0755" ;;
    calvin-display-agent.service|calvin-kiosk-remote.service|calvin-x.service|calvin-kiosk-update.service|calvin-wayland.service|calvin-cog.service|calvin-drm-hold.service) echo "$SYSTEMD_DIR 0644" ;;
    autostart) echo "$LABWC_DIR 0755" ;;
    rc.xml) echo "$LABWC_DIR 0644" ;;
    *) return 1 ;;
  esac
}
KNOWN_UNITS=" calvin-display-agent.service calvin-kiosk-remote.service calvin-x.service calvin-wayland.service calvin-cog.service calvin-kiosk-update.service "

name_allowed() {  # $1 = manifest file name; must be a bare filename (calvin-10n)
  case "$1" in
    ''|.|..|*/*|*..*) return 1 ;;             # no empty, dot-dirs, slashes, traversal
    *) return 0 ;;
  esac
}

# --self-check: validation of THIS updater's startup + fetch/verify path.
# A running updater invokes this on a STAGED new updater before adopting it, so a
# dead-on-arrival updater is never installed. It writes no update state (no
# swap/restart/state/version/backup/ready-marker writes) and triggers no update,
# so it cannot recurse. The one thing it may save is the server key (and the mark
# that one is saved), on a screen that has none: that is how a screen installed before
# keys were pinned gets its pin, and why an updater that cannot verify this
# server's manifest on this device is never adopted.
if [ "${1:-}" = "--self-check" ]; then
  _m="$("$CURL" -fsSL "$BASE/api/kiosks/agent/manifest")" || { log "self-check: manifest fetch failed"; exit 1; }
  printf '%s' "$_m" | "$PYTHON" -c 'import sys,json; d=json.load(sys.stdin); sys.exit(0 if d.get("version") and isinstance(d.get("files"), list) else 1)' || {
    log "self-check: manifest invalid"; exit 1; }
  check_manifest_signature "$_m" || { log "self-check: ${SIG_REASON}"; exit 1; }
  log "self-check: ok"; exit 0
fi

BOOTSTRAP=0
if [ "${1:-}" = "--bootstrap" ]; then BOOTSTRAP=1; fi

mkdir -p "$STATE_DIR"

# calvin-r3wt: create/repair the agent's runtime dir. Runs on every update, so
# kiosks installed with a root-owned state dir are fixed by their next self-update.
# Idempotent; a failure must not block the update (the agent warns at startup).
ensure_agent_runtime_dir() {
  # Never chown through a symlink: where the state dir is user-writable the agent
  # user could point "agent" at a root file. Refuse anything that is not a plain dir.
  if [ -L "$AGENT_RUNTIME_DIR" ] || { [ -e "$AGENT_RUNTIME_DIR" ] && [ ! -d "$AGENT_RUNTIME_DIR" ]; }; then
    log "refusing to prepare ${AGENT_RUNTIME_DIR}: it is a symlink or not a directory; agent run state will not persist"
    return 0
  fi
  if mkdir -p "$AGENT_RUNTIME_DIR" && chmod 0755 "$AGENT_RUNTIME_DIR" \
    && "$CHOWN" -h "${AGENT_USER}:${AGENT_USER}" "$AGENT_RUNTIME_DIR"; then
    return 0
  fi
  log "could not prepare ${AGENT_RUNTIME_DIR} for user ${AGENT_USER}; agent run state will not persist"
}
ensure_agent_runtime_dir

# calvin-grwq: Wi-Fi power saving off, persistently. A power-saving brcmfmac radio
# (Pi 3B+) drops broadcast ARP: the kiosk still polls out, but nothing on the LAN
# can reach it. NetworkManager kiosks (Bookworm/Trixie) get wifi.powersave=2 in a
# conf.d drop-in; others get a oneshot unit running iw. Runs on every update and
# at bootstrap; unchanged config is left alone, and a failure never blocks the
# update. Kiosks without a wireless interface are untouched.
# The 3B+ (and any image without it) has no iw: the agent could not read the radio's
# state and the oneshot fallback would fail. Install it once, best effort and
# bounded; offline or locked apt just leaves the status honest ("configured").
ensure_iw() {
  command -v "$IW" >/dev/null 2>&1 && return 0
  command -v "$APT_GET" >/dev/null 2>&1 || return 0
  log "iw is not installed; trying to install it"
  DEBIAN_FRONTEND=noninteractive timeout 120 "$APT_GET" install -y -qq iw >/dev/null 2>&1 \
    || log "could not install iw; the Wi-Fi power-save state will read as configured, not verified"
}
wifi_powersave_off_now() {
  if command -v "$IW" >/dev/null 2>&1; then
    "$IW" dev "$WIFI_IFACE" set power_save off 2>/dev/null \
      || log "could not switch ${WIFI_IFACE} power save off right now (the config applies on the next connect)"
  else
    log "iw is not installed; ${WIFI_IFACE} power save is switched off on the next connect"
  fi
}
ensure_wifi_powersave_off() {
  [ -d "${SYS_NET_DIR}/${WIFI_IFACE}/wireless" ] || return 0
  ensure_iw
  local want have unit
  if command -v "$NMCLI" >/dev/null 2>&1 && "$SYSTEMCTL" is-active --quiet NetworkManager.service 2>/dev/null; then
    want=$'[connection]\nwifi.powersave = 2\n'
    unit="${NM_CONF_DIR}/calvin-wifi-powersave.conf"
    have="$(cat "$unit" 2>/dev/null || true)"
    if [ "$have" != "${want%$'\n'}" ]; then
      if ! { mkdir -p "$NM_CONF_DIR" && printf '%s' "$want" > "$unit"; }; then
        log "could not write ${unit}; Wi-Fi power save stays as it is"; return 0
      fi
      "$NMCLI" general reload conf >/dev/null 2>&1 || log "NetworkManager did not reload its config"
      log "Wi-Fi power save disabled for NetworkManager (${unit})"
    fi
    wifi_powersave_off_now
    return 0
  fi
  unit="${SYSTEMD_DIR}/calvin-wifi-powersave.service"
  want="[Unit]
Description=Calvin: Wi-Fi power saving off
After=network-pre.target sys-subsystem-net-devices-${WIFI_IFACE}.device
Wants=sys-subsystem-net-devices-${WIFI_IFACE}.device

[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=/bin/sh -c 'iw dev ${WIFI_IFACE} set power_save off || iwconfig ${WIFI_IFACE} power off'

[Install]
WantedBy=multi-user.target"
  have="$(cat "$unit" 2>/dev/null || true)"
  if [ "$have" != "$want" ]; then
    if ! { mkdir -p "$SYSTEMD_DIR" && printf '%s\n' "$want" > "$unit"; }; then
      log "could not write ${unit}; Wi-Fi power save stays as it is"; return 0
    fi
    "$SYSTEMCTL" daemon-reload || true
    log "Wi-Fi power save disabled by ${unit}"
  fi
  # Whether or not the file changed: a oneshot that failed last time (no iw yet)
  # must be tried again, and an enabled-but-stopped one started.
  "$SYSTEMCTL" is-enabled --quiet calvin-wifi-powersave.service 2>/dev/null \
    || "$SYSTEMCTL" enable calvin-wifi-powersave.service || log "enable failed: calvin-wifi-powersave.service"
  "$SYSTEMCTL" is-active --quiet calvin-wifi-powersave.service 2>/dev/null \
    || "$SYSTEMCTL" start calvin-wifi-powersave.service \
    || log "Wi-Fi power save could not be switched off now (no iw?); it will be retried on the next update"
}
ensure_wifi_powersave_off || true

write_state() {  # status phase message [version]
  mkdir -p "$STATE_DIR"
  "$PYTHON" - "$1" "$2" "$3" "${4:-}" "$STATE_FILE" <<'PY'
import json, os, sys
status, phase, message, version, path = sys.argv[1:6]
d = {"status": status, "phase": phase, "message": message}
if version:
    d["version"] = version
tmp = path + ".tmp"
with open(tmp, "w") as fh:
    json.dump(d, fh)
os.replace(tmp, path)
PY
}

write_version() {  # version
  "$PYTHON" - "$1" "$VERSION_FILE" <<'PY'
import json, os, sys
version, path = sys.argv[1:3]
tmp = path + ".tmp"
with open(tmp, "w") as fh:
    json.dump({"version": version}, fh)
os.replace(tmp, path)
PY
}

write_receipt() {  # reads $manifest from the environment
  MANIFEST_JSON="$manifest" "$PYTHON" - "$RECEIPT_FILE" <<'PY'
import json, os, sys
path = sys.argv[1]
m = json.loads(os.environ["MANIFEST_JSON"])
files = [{"name": f["name"], "target_path": f["target_path"], "enable": bool(f.get("enable"))}
         for f in m["files"]]
out = {"version": m["version"], "files": files}
tmp = path + ".tmp"
with open(tmp, "w") as fh:
    json.dump(out, fh)
os.replace(tmp, path)
PY
}

read_receipt_tsv() {
  [ -f "$RECEIPT_FILE" ] || return 0
  "$PYTHON" - "$RECEIPT_FILE" <<'PY' 2>/dev/null || true
import json, sys
try:
    m = json.load(open(sys.argv[1]))
    for f in m.get("files", []):
        print("\t".join([f.get("name", ""), f.get("target_path", ""),
                         "1" if f.get("enable") else "0"]))
except Exception:
    pass
PY
}

manifest="$("$CURL" -fsSL "$BASE/api/kiosks/agent/manifest")" || {
  write_state error fetch "manifest fetch failed"; log "manifest fetch failed"; exit 1; }

check_manifest_signature "$manifest" || {
  write_state error verify "$SIG_REASON"
  log "$SIG_REASON"; exit 1; }
mark_key_saved   # also for a key the installer saved

version="$(printf '%s' "$manifest" | "$PYTHON" -c 'import sys,json;print(json.load(sys.stdin)["version"])')"
ALL_NAMES=" $(printf '%s' "$manifest" | "$PYTHON" -c 'import sys,json;print(" ".join(f["name"] for f in json.load(sys.stdin)["files"]))') "

# --- min_python precheck ---
min_py="$(printf '%s' "$manifest" | "$PYTHON" -c 'import sys,json;print(json.load(sys.stdin).get("min_python",""))')"
if [ -n "$min_py" ]; then
  if ! "$PYTHON" -c 'import sys;a=tuple(int(x) for x in sys.argv[1].split("."));sys.exit(0 if sys.version_info[:2]>=a else 1)' "$min_py"; then
    write_state error python-too-old "device python < ${min_py}; keeping current agent" "$version"
    log "python-too-old (need ${min_py}); aborting"; exit 1
  fi
fi
# Emit one TAB-separated line per file: name sha256 mode target_path restart_unit enable
# "-" stands in for an empty field: TAB is IFS whitespace, so a bare empty field
# would collapse and shift the following ones under `read` (calvin-g4w6).
files_tsv="$(printf '%s' "$manifest" | "$PYTHON" -c '
import sys, json
for f in json.load(sys.stdin)["files"]:
    print("\t".join([f["name"], f["sha256"], f["mode"], f["target_path"],
                     f.get("restart_unit") or "-", "1" if f.get("enable") else "-"]))')"

write_state running fetch "checking bundle ${version}"
STAGE="$(mktemp -d)"; trap 'rm -rf "$STAGE"' EXIT
mkdir -p "$BACKUP_DIR"
declare -a CHANGED_TARGET=() CHANGED_MODE=() CHANGED_NAME=()
declare -A RESTART_UNITS=()
declare -a NEW_ENABLE_UNITS=()
declare -a DROPPED_TARGETS=()
declare -a ENABLE_WANTED=() UNKNOWN_NAMES=()
unit_changed=0

installed_sha() { [ -f "$1" ] && sha256sum "$1" | cut -d' ' -f1 || echo ""; }

while IFS=$'\t' read -r name sha mode target unit enable; do
  [ -n "$name" ] || continue
  [ "$unit" = "-" ] && unit=""   # placeholder for an empty manifest field
  if ! name_allowed "$name"; then
    write_state error verify "file name not allowed: $name" "$version"
    log "file name not allowed: $name"; exit 1
  fi
  if ! path_allowed "$target"; then
    write_state error verify "target path not allowed: $target" "$version"
    log "target path not allowed: $target"; exit 1
  fi
  if ! pinned="$(pinned_entry "$name")"; then
    UNKNOWN_NAMES+=("$name"); continue   # decided after the loop
  fi
  if [ "$target" != "${pinned% *}/$name" ]; then
    write_state error verify "target path not allowed: $target" "$version"
    log "target path not allowed for $name: $target"; exit 1
  fi
  if [ "$mode" != "${pinned#* }" ]; then
    write_state error verify "mode $mode not allowed for $name" "$version"
    log "mode $mode not allowed for $name"; exit 1
  fi
  if [ -n "$unit" ] && [ "${KNOWN_UNITS#* "$unit" }" = "$KNOWN_UNITS" ]; then
    write_state error verify "restart unit not allowed: $unit" "$version"
    log "restart unit not allowed: $unit"; exit 1
  fi
  if [ "$enable" = "1" ]; then
    case "$target" in "$SYSTEMD_DIR"/*.service) ENABLE_WANTED+=("$name");; esac
  fi
  old="$(installed_sha "$target")"
  if [ "$old" = "$sha" ]; then continue; fi   # unchanged
  # fetch + verify
  "$CURL" -fsSL "$BASE/api/kiosks/agent/files/$name" > "$STAGE/$name" || {
    write_state error fetch "download failed: $name" "$version"; exit 1; }
  got="$(sha256sum "$STAGE/$name" | cut -d' ' -f1)"
  [ "$got" = "$sha" ] || { write_state error verify "checksum mismatch: $name" "$version"; exit 1; }
  if [ "$name" = "calvin_display_agent.py" ] || [ "$name" = "calvin-drm-hold.py" ]; then
    "$PYTHON" -m py_compile "$STAGE/$name" || { write_state error verify "py_compile failed" "$version"; exit 1; }
  fi
  case "$name" in
    *.sh) bash -n "$STAGE/$name" || { write_state error verify "syntax check failed: $name" "$version"; exit 1; } ;;
  esac
  if [ "$name" = "update-kiosk.sh" ]; then
    bash "$STAGE/update-kiosk.sh" --self-check || { write_state error verify "updater self-check failed" "$version"; exit 1; }
  fi
  CHANGED_NAME+=("$name"); CHANGED_TARGET+=("$target"); CHANGED_MODE+=("$mode")
  [ -n "$unit" ] && RESTART_UNITS["$unit"]=1
  case "$target" in "$SYSTEMD_DIR"/*) unit_changed=1;; esac
  if [ -z "$old" ] && [ "$enable" = "1" ]; then
    case "$target" in "$SYSTEMD_DIR"/*.service) NEW_ENABLE_UNITS+=("$(basename "$target")");; esac
  fi
done <<< "$files_tsv"

for u in "${NEW_ENABLE_UNITS[@]:-}"; do [ -n "$u" ] && unset 'RESTART_UNITS[$u]'; done

# Files this updater does not know: fine only when the manifest also brings a
# newer updater (which may know them); it is re-run at the end. Otherwise refuse
# before anything is touched.
REEXEC=0
if [ "${#UNKNOWN_NAMES[@]}" -gt 0 ]; then
  if [ -z "${CALVIN_UPDATE_REEXEC:-}" ] && [[ " ${CHANGED_NAME[*]:-} " == *" update-kiosk.sh "* ]]; then
    REEXEC=1
    log "manifest has files this updater does not know (${UNKNOWN_NAMES[*]}); the new updater will install them"
  else
    write_state error verify "not a bundle file: ${UNKNOWN_NAMES[*]}" "$version"
    log "not a bundle file: ${UNKNOWN_NAMES[*]}"; exit 1
  fi
fi

# Units that should be enabled but are not (e.g. an enable that failed on an
# earlier run). Units installed fresh by this run are handled separately.
reenable_units() {
  local u
  for u in "${ENABLE_WANTED[@]:-}"; do
    [ -n "$u" ] || continue
    if unit_suppressed "$u"; then continue; fi   # the other display stack's compositor
    [[ " ${NEW_ENABLE_UNITS[*]:-} " == *" $u "* ]] && continue
    "$SYSTEMCTL" is-enabled --quiet "$u" 2>/dev/null && continue
    "$SYSTEMCTL" enable "$u" || { log "enable failed: $u"; continue; }
    if [ "$BOOTSTRAP" != 1 ]; then "$SYSTEMCTL" start "$u" || log "start failed: $u"; fi
  done
}

# Hand over to the newly installed updater for the files only it knows.
reexec_new_updater() {
  rm -rf "$STAGE"; trap - EXIT
  local args=()
  [ "$BOOTSTRAP" = 1 ] && args=(--bootstrap)
  log "re-running the new updater"
  CALVIN_UPDATE_REEXEC=1 exec bash "$BIN_DIR/update-kiosk.sh" "${args[@]}"
}

while IFS=$'\t' read -r rname rtarget _renable; do
  [ -n "$rname" ] || continue
  case "$ALL_NAMES" in *" $rname "*) : ;; *) DROPPED_TARGETS+=("$rtarget") ;; esac
done < <(read_receipt_tsv)

if [ "${#CHANGED_NAME[@]}" -eq 0 ] && [ "${#DROPPED_TARGETS[@]}" -eq 0 ]; then
  reenable_units
  restart_kiosk_for_flags
  write_state success noop "already at ${version}" "$version"
  write_version "$version"
  write_receipt
  log "no changes; already ${version}"; exit 0
fi

# --- backup then atomic swap ---
rm -rf "$BACKUP_DIR"; mkdir -p "$BACKUP_DIR"
for i in "${!CHANGED_NAME[@]}"; do
  t="${CHANGED_TARGET[$i]}"
  [ -f "$t" ] && cp -p "$t" "$BACKUP_DIR/${CHANGED_NAME[$i]}"
done
write_state running swap "applying ${version}"
for i in "${!CHANGED_NAME[@]}"; do
  t="${CHANGED_TARGET[$i]}"; s="$STAGE/${CHANGED_NAME[$i]}"
  mkdir -p "$(dirname "$t")"   # e.g. /home/calvin/.config/labwc on an X11 kiosk
  install -m "${CHANGED_MODE[$i]}" "$s" "$t"    # replace via new inode (safe over a running script) + mode
done
[ "$unit_changed" = 1 ] && "$SYSTEMCTL" daemon-reload || true

# Restart changed units, except the other display stack's compositor: restarting
# calvin-x.service on a Wayland kiosk would stop labwc (they Conflict), and the
# converse would drop the X session.
restart_all() {
  local u
  for u in "${!RESTART_UNITS[@]}"; do
    if unit_suppressed "$u"; then log "not restarting $u (other display stack)"; continue; fi
    "$SYSTEMCTL" restart "$u"
  done
}
enable_units() { for u in "$@"; do unit_suppressed "$u" && continue; "$SYSTEMCTL" enable "$u" || log "enable failed: $u"; done; }
start_units()  { for u in "$@"; do unit_suppressed "$u" && continue; "$SYSTEMCTL" start  "$u" || log "start failed: $u";  done; }

if [ "$BOOTSTRAP" = 1 ]; then
  # First-boot install: enable boot units; no restart, health, rollback, or decommission.
  if [ "${#NEW_ENABLE_UNITS[@]}" -gt 0 ]; then
    enable_units "${NEW_ENABLE_UNITS[@]}"
  fi
  reenable_units
  [ "$REEXEC" = 1 ] && reexec_new_updater
  write_version "$version"
  write_receipt
  write_state success bootstrap "installed ${version}" "$version"
  log "bootstrap: installed ${version}"
  exit 0
fi

decommission_drops() {
  local removed_unit=0 t base
  for t in "${DROPPED_TARGETS[@]:-}"; do
    [ -n "$t" ] || continue
    if ! path_allowed "$t"; then
      log "refusing to decommission out-of-allowlist path: $t"; continue
    fi
    case "$t" in
      "$SYSTEMD_DIR"/*.service)
        base="$(basename "$t")"
        "$SYSTEMCTL" stop "$base" 2>/dev/null || true
        "$SYSTEMCTL" disable "$base" 2>/dev/null || true
        removed_unit=1
        ;;
    esac
    rm -f "$t"
    log "decommissioned ${t}"
  done
  [ "$removed_unit" = 1 ] && "$SYSTEMCTL" daemon-reload || true
}
restart_all
# A recomputed Chromium flag only takes effect when the kiosk unit restarts.
restart_kiosk_for_flags

# --- health check (only meaningful when the agent was among the restarts) ---
agent_restarted=0; [ -n "${RESTART_UNITS[calvin-display-agent.service]:-}" ] && agent_restarted=1
if [ "$agent_restarted" = 1 ]; then
  rm -f "$READY_MARKER"   # clear stale marker; only a fresh one created by the new agent counts
  deadline=$((SECONDS + HEALTH_TIMEOUT)); healthy=0
  while [ "$SECONDS" -lt "$deadline" ]; do
    if "$SYSTEMCTL" is-active --quiet calvin-display-agent.service && [ -f "$READY_MARKER" ]; then
      healthy=1; break
    fi
    sleep 1
  done
  if [ "$healthy" != 1 ]; then
    write_state running rollback "agent unhealthy; rolling back"
    log "unhealthy; rolling back"
    for i in "${!CHANGED_NAME[@]}"; do
      b="$BACKUP_DIR/${CHANGED_NAME[$i]}"
      if [ -f "$b" ]; then
        install -m "${CHANGED_MODE[$i]}" "$b" "${CHANGED_TARGET[$i]}"
      else
        rm -f "${CHANGED_TARGET[$i]}"   # file was newly introduced by this update; undo it
      fi
    done
    [ "$unit_changed" = 1 ] && "$SYSTEMCTL" daemon-reload || true
    restart_all
    write_state error rollback "rolled back to previous version" "$version"
    exit 1
  fi
fi

if [ "${#NEW_ENABLE_UNITS[@]}" -gt 0 ]; then
  enable_units "${NEW_ENABLE_UNITS[@]}"
  start_units "${NEW_ENABLE_UNITS[@]}"
fi

reenable_units

if [ "${#DROPPED_TARGETS[@]}" -gt 0 ]; then
  decommission_drops
fi

[ "$REEXEC" = 1 ] && reexec_new_updater

write_version "$version"
write_receipt
write_state success complete "updated to ${version}" "$version"
log "updated to ${version}"
