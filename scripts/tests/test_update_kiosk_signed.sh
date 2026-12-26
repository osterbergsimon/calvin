#!/usr/bin/env bash
# update-kiosk.sh installs only from a manifest signed by the pinned server key.
# Covers: first use, strict checks once pinned, a damaged pin, key rotation, a
# screen that still holds the older shared key, --self-check, --show-key, and a
# screen installed before keys were pinned updating itself (fixtures/).
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
SCRIPT="$here/../../deploy/kiosk-agent/update-kiosk.sh"
OLD_UPDATER="$here/fixtures/update-kiosk-pre-signing.sh"
SIGN="$here/helpers/sign-manifest.py"
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/bin" "$tmp/systemd" "$tmp/local" "$tmp/run" "$tmp/srv"

SEED_A="11111111111111111111111111111111111111111111111111111111111111aa"
SEED_B="22222222222222222222222222222222222222222222222222222222222222bb"
KEY_A="$(python3 "$SIGN" --public --seed "$SEED_A")"
KEY_B="$(python3 "$SIGN" --public --seed "$SEED_B")"
HMAC_KEY="0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"

# mock curl: serves $tmp/srv/served.json verbatim, and the bundle files
cat > "$tmp/bin/curl" <<EOF
#!/usr/bin/env bash
for a in "\$@"; do case "\$a" in
  */agent/manifest) cat "$tmp/srv/served.json"; exit 0;;
  */agent/files/*) cat "$tmp/srv/\${a##*/}"; exit 0;;
esac; done
exit 22
EOF
cat > "$tmp/bin/systemctl" <<EOF
#!/usr/bin/env bash
echo "\$*" >> "$tmp/systemctl.log"
if [ "\$1" = "restart" ]; then ( sleep 1 && mkdir -p "$tmp/run" && touch "$tmp/run/agent-ready" ) & fi
exit 0
EOF
chmod +x "$tmp/bin/curl" "$tmp/bin/systemctl"

export CALVIN_BACKEND_URL="http://server.local:8000"
export CALVIN_CURL="$tmp/bin/curl" CALVIN_SYSTEMCTL="$tmp/bin/systemctl"
export CALVIN_SYSTEMD_DIR="$tmp/systemd" CALVIN_BIN_DIR="$tmp/local"
export CALVIN_KIOSK_DISPLAY_ENV_FILE="$tmp/calvin-kiosk-display"
export CALVIN_AGENT_READY_MARKER="$tmp/run/agent-ready"
export CALVIN_UPDATE_HEALTH_TIMEOUT=4
export CALVIN_KIOSK_SIGNING_ENV_FILE="$tmp/no-shared-key.env"
PIN="$tmp/etc/server-key"
export CALVIN_KIOSK_SERVER_KEY_FILE="$PIN"

n=0
# A fresh unsigned manifest (agent only) in $tmp/srv/manifest.json; resets the
# installed agent to OLD and gives the run its own state dir.
fresh() {
  n=$((n + 1))
  export CALVIN_AGENT_STATE_DIR="$tmp/state$n"
  mkdir -p "$CALVIN_AGENT_STATE_DIR"
  printf 'import sys\nsys.exit(0)\n# build %s\n' "$n" > "$tmp/srv/calvin_display_agent.py"
  echo 'print("OLD")' > "$tmp/local/calvin_display_agent.py"
  cat > "$tmp/srv/manifest.json" <<MEOF
{"version":"sigv00000000000$n","min_python":"3.9","files":[
 {"name":"calvin_display_agent.py","sha256":"$(sha256sum "$tmp/srv/calvin_display_agent.py" | cut -d' ' -f1)","mode":"0755",
  "target_path":"$tmp/local/calvin_display_agent.py","restart_unit":"calvin-display-agent.service","enable":false}]}
MEOF
}
serve_signed() { python3 "$SIGN" "$@" "$tmp/srv/manifest.json" > "$tmp/srv/served.json"; }
serve_unsigned() { cp "$tmp/srv/manifest.json" "$tmp/srv/served.json"; }
pin() { mkdir -p "$(dirname "$PIN")"; printf '%s\n' "$1" > "$PIN"; }
unpin() { rm -rf "$(dirname "$PIN")"; }
installed() { grep -q 'sys.exit(0)' "$tmp/local/calvin_display_agent.py"; }
state_has() { grep -q "$1" "$CALVIN_AGENT_STATE_DIR/agent-update-state.json"; }
fail() { echo "FAIL $*"; exit 1; }
# The run must stop, install nothing, and record why.
expect_refused() {  # $1 = case name, $2 = text expected in the update state
  if bash "$SCRIPT" >"$tmp/out.log" 2>&1; then fail "$1: update should have been refused"; fi
  installed && fail "$1: agent was installed"
  state_has '"status": "error"' || fail "$1: no error state"
  state_has "$2" || fail "$1: state does not say '$2'"
  echo "PASS $1"
}

# --- first use: no pin yet -> the key of the verified manifest is saved, update installed ---
unpin; fresh; serve_signed --seed "$SEED_A"
bash "$SCRIPT" >"$tmp/out.log" 2>&1 || fail "first-use: exited non-zero"
installed || fail "first-use: agent not installed"
[ "$(cat "$PIN")" = "$KEY_A" ] || fail "first-use: server key not saved"
[ "$(stat -c '%a' "$PIN")" = "644" ] || fail "first-use: pin file mode"
grep -q "now trusts the server's update key $(python3 "$SIGN" --fingerprint --seed "$SEED_A")" "$tmp/out.log" \
  || fail "first-use: fingerprint not logged"
echo "PASS first-use-saves-key"

# --- first use never accepts an unsigned manifest ---
unpin; fresh; serve_unsigned
expect_refused first-use-unsigned "does not sign its updates"
[ ! -e "$PIN" ] || fail "first-use-unsigned: a key was saved"

# --- pinned + signed by the pinned key -> installed, pin untouched ---
pin "$KEY_A"; fresh; serve_signed --seed "$SEED_A"
bash "$SCRIPT" >"$tmp/out.log" 2>&1 || fail "pinned-valid: exited non-zero"
installed || fail "pinned-valid: agent not installed"
[ "$(cat "$PIN")" = "$KEY_A" ] || fail "pinned-valid: pin changed"
echo "PASS pinned-valid"

# --- pinned + a file that is not the one the signed list names -> refused ---
fresh; serve_signed --seed "$SEED_A"
echo '# not what was signed' >> "$tmp/srv/calvin_display_agent.py"
expect_refused pinned-changed-file "checksum mismatch: calvin_display_agent.py"

# --- pinned + unsigned manifest -> refused ---
fresh; serve_unsigned
expect_refused pinned-unsigned "does not sign its updates"

# --- pinned + manifest changed after signing -> refused ---
fresh; serve_signed --seed "$SEED_A"
sed -i 's/sigv0000/SIGV0000/' "$tmp/srv/served.json"
expect_refused pinned-changed-after-signing "not signed by the Calvin server this screen trusts"

# --- pinned + damaged signature value -> refused ---
fresh; serve_signed --seed "$SEED_A"
python3 - "$tmp/srv/served.json" <<'PY'
import json, sys
p = sys.argv[1]; m = json.load(open(p))
m["ed25519_signatures"][0]["sig"] = "00" * 64
json.dump(m, open(p, "w"))
PY
expect_refused pinned-bad-signature "not signed by the Calvin server this screen trusts"

# --- pinned + validly signed by ANOTHER key -> refused, pin untouched ---
fresh; serve_signed --seed "$SEED_B"
expect_refused pinned-other-key "not signed by the Calvin server this screen trusts"
[ "$(cat "$PIN")" = "$KEY_A" ] || fail "pinned-other-key: pin changed"

# --- pinned + the other key only CLAIMS the pinned key's name -> refused ---
fresh; serve_signed --seed "$SEED_B"
python3 - "$tmp/srv/served.json" "$KEY_A" <<'PY'
import json, sys
p, key = sys.argv[1:3]; m = json.load(open(p))
m["ed25519_signatures"][0]["key"] = key
json.dump(m, open(p, "w"))
PY
expect_refused pinned-relabelled-signature "not signed by the Calvin server this screen trusts"

# --- the refusal names the command that works, and fits what a screen can report (255) ---
fresh; serve_signed --seed "$SEED_B"
expect_refused refusal-names-command 'If the server was reinstalled or moved, run the install command here again, ending with: sudo bash -s -- --replace-key'
python3 - "$CALVIN_AGENT_STATE_DIR/agent-update-state.json" <<'PY' || fail "refusal-names-command: too long"
import json, sys
sys.exit(len(json.load(open(sys.argv[1]))["message"]) > 255)
PY

# --- the saved key is flushed to disk before it takes its place, and its folder after ---
cat > "$tmp/bin/sync" <<EOF
#!/usr/bin/env bash
[ -e "$PIN" ] && placed=yes || placed=no
echo "\$1 placed=\$placed" >> "$tmp/sync.log"
EOF
chmod +x "$tmp/bin/sync"
unpin; fresh; serve_signed --seed "$SEED_A"
PATH="$tmp/bin:$PATH" bash "$SCRIPT" >"$tmp/out.log" 2>&1 || fail "pin-flushed: exited non-zero"
grep -q "^$tmp/etc/\.server-key\..* placed=no$" "$tmp/sync.log" || fail "pin-flushed: file not flushed before the rename"
grep -q "^$tmp/etc placed=yes$" "$tmp/sync.log" || fail "pin-flushed: folder not flushed after the rename"
rm -f "$tmp/bin/sync"
echo "PASS pin-flushed"

# --- a pin file that has gone missing is not first use again ---
unpin   # same state dir: this screen has updated with a saved key before
serve_signed --seed "$SEED_B"; echo 'print("OLD")' > "$tmp/local/calvin_display_agent.py"
expect_refused pin-missing "damaged or missing"
[ ! -e "$PIN" ] || fail "pin-missing: a key was saved"
pin "$KEY_A"

# --- a damaged pin never falls back to first use ---
fresh; serve_signed --seed "$SEED_A"
pin "not-a-key"
expect_refused pin-damaged "saved on this screen is damaged or missing"
: > "$PIN"
expect_refused pin-empty "saved on this screen is damaged or missing"

# --- the pin cannot be saved -> the run stops before installing ---
unpin; fresh; serve_signed --seed "$SEED_A"
: > "$tmp/etc"   # a file where the pin directory should be
expect_refused pin-not-writable "could not save the server's key"
[ ! -e "$CALVIN_AGENT_STATE_DIR/server-key-saved" ] || fail "pin-not-writable: marked as saved"
rm -f "$tmp/etc"

# --- rotation: signed by the new key and the pinned one -> installed, pin moves ---
pin "$KEY_A"; fresh; serve_signed --seed "$SEED_B" --previous-seed "$SEED_A"
bash "$SCRIPT" >"$tmp/out.log" 2>&1 || fail "rotation: exited non-zero"
installed || fail "rotation: agent not installed"
[ "$(cat "$PIN")" = "$KEY_B" ] || fail "rotation: pin did not move to the new key"
echo "PASS rotation-moves-pin"
# ...and the key that was rotated out no longer works on its own.
fresh; serve_signed --seed "$SEED_A"
expect_refused rotation-old-key-retired "not signed by the Calvin server this screen trusts"

# --- rotation needs the new key's own signature too ---
pin "$KEY_A"; fresh; serve_signed --seed "$SEED_B" --previous-seed "$SEED_A"
python3 - "$tmp/srv/served.json" <<'PY'
import json, sys
p = sys.argv[1]; m = json.load(open(p))
m["ed25519_signatures"] = m["ed25519_signatures"][1:]   # keep only the old key's
json.dump(m, open(p, "w"))
PY
expect_refused rotation-new-key-unsigned "does not match the key the server names"
[ "$(cat "$PIN")" = "$KEY_A" ] || fail "rotation-new-key-unsigned: pin changed"

# --- a screen that holds the older shared key: that key vouches for the first pin ---
printf 'CALVIN_KIOSK_SIGNING_KEY=%s\n' "$HMAC_KEY" > "$tmp/shared-key.env"
unpin; fresh; serve_signed --seed "$SEED_A" --hmac-key "$HMAC_KEY"
CALVIN_KIOSK_SIGNING_ENV_FILE="$tmp/shared-key.env" bash "$SCRIPT" >"$tmp/out.log" 2>&1 \
  || fail "shared-key: exited non-zero"
installed || fail "shared-key: agent not installed"
[ "$(cat "$PIN")" = "$KEY_A" ] || fail "shared-key: server key not saved"
echo "PASS shared-key-vouches-for-first-pin"

unpin; fresh; serve_signed --seed "$SEED_A"   # no HMAC fields at all
export CALVIN_KIOSK_SIGNING_ENV_FILE="$tmp/shared-key.env"
expect_refused shared-key-missing-hmac "not signed by the Calvin server this screen trusts"
[ ! -e "$PIN" ] || fail "shared-key-missing-hmac: a key was saved"
fresh; serve_signed --seed "$SEED_A" --hmac-key "${HMAC_KEY/0123/9999}"
expect_refused shared-key-wrong-hmac "not signed by the Calvin server this screen trusts"
[ ! -e "$PIN" ] || fail "shared-key-wrong-hmac: a key was saved"
# Once pinned, the shared key plays no part: no HMAC fields needed.
pin "$KEY_A"; fresh; serve_signed --seed "$SEED_A"
bash "$SCRIPT" >"$tmp/out.log" 2>&1 || fail "shared-key-after-pin: exited non-zero"
installed || fail "shared-key-after-pin: agent not installed"
echo "PASS shared-key-unused-once-pinned"
export CALVIN_KIOSK_SIGNING_ENV_FILE="$tmp/no-shared-key.env"

# --- --self-check: saves the pin on a screen without one, and nothing else ---
unpin; fresh; serve_signed --seed "$SEED_A"; rm -f "$tmp/systemctl.log"
bash "$SCRIPT" --self-check >"$tmp/out.log" 2>&1 || fail "self-check-first-use: exited non-zero"
[ "$(cat "$PIN")" = "$KEY_A" ] || fail "self-check-first-use: server key not saved"
[ "$(ls -A "$CALVIN_AGENT_STATE_DIR")" = "server-key-saved" ] || fail "self-check-first-use: state is not just the mark that a key is saved"
[ ! -e "$tmp/systemctl.log" ] || fail "self-check-first-use: called systemctl"
installed && fail "self-check-first-use: installed something"
echo "PASS self-check-saves-pin-only"

# --- --self-check fails for a manifest the pinned key did not sign ---
fresh; serve_signed --seed "$SEED_B"
if bash "$SCRIPT" --self-check >"$tmp/out.log" 2>&1; then fail "self-check-other-key: should fail"; fi
grep -q "not signed by the Calvin server this screen trusts" "$tmp/out.log" || fail "self-check-other-key: no reason"
[ "$(cat "$PIN")" = "$KEY_A" ] || fail "self-check-other-key: pin changed"
echo "PASS self-check-refuses-other-key"

# --- --show-key ---
bash "$SCRIPT" --show-key | grep -q "server key fingerprint: $(python3 "$SIGN" --fingerprint --seed "$SEED_A")" \
  || fail "show-key: fingerprint not shown"
unpin
bash "$SCRIPT" --show-key | grep -q "no server key is saved" || fail "show-key: unpinned not reported"
echo "PASS show-key"

# ===== A screen installed before keys were pinned updates itself =====
# The updater it runs is the one shipped before this change (fixtures/). The
# server now serves a signed manifest whose bundle carries the new updater.
migrate_setup() {  # $@ = extra sign-manifest args
  fresh
  cp "$OLD_UPDATER" "$tmp/local/update-kiosk.sh"
  cp "$SCRIPT" "$tmp/srv/update-kiosk.sh"
  python3 - "$tmp/srv/manifest.json" "$(sha256sum "$tmp/srv/update-kiosk.sh" | cut -d' ' -f1)" "$tmp/local/update-kiosk.sh" <<'PY'
import json, sys
p, sha, target = sys.argv[1:4]; m = json.load(open(p))
m["files"].append({"name": "update-kiosk.sh", "sha256": sha, "mode": "0755",
                   "target_path": target, "restart_unit": None, "enable": False})
json.dump(m, open(p, "w"))
PY
  serve_signed --seed "$SEED_A" "$@"
}

# --- no key of any kind on the screen (the common case) ---
unpin; migrate_setup
bash "$tmp/local/update-kiosk.sh" >"$tmp/out.log" 2>&1 || { cat "$tmp/out.log"; fail "migrate: old updater failed"; }
installed || fail "migrate: agent not installed"
cmp -s "$SCRIPT" "$tmp/local/update-kiosk.sh" || fail "migrate: new updater not adopted"
[ "$(cat "$PIN")" = "$KEY_A" ] || fail "migrate: server key not saved during the update"
state_has '"status": "success"' || fail "migrate: update not recorded as a success"
echo "PASS migrate-unkeyed-screen-pins-during-update"
# From here the screen is strict: the next unsigned manifest is refused.
fresh; serve_unsigned
expect_refused migrate-then-strict "does not sign its updates"

# --- the switch itself marks the key as saved: a missing pin is not first use again ---
unpin; migrate_setup
bash "$tmp/local/update-kiosk.sh" >"$tmp/out.log" 2>&1 || { cat "$tmp/out.log"; fail "migrate-pin-missing: old updater failed"; }
unpin
serve_signed --seed "$SEED_B"; echo 'print("OLD")' > "$tmp/local/calvin_display_agent.py"
expect_refused migrate-pin-missing "damaged or missing"
[ ! -e "$PIN" ] || fail "migrate-pin-missing: a key was saved"

# --- a rotation is open when the old screen updates: it goes straight to the new key ---
unpin; migrate_setup --seed "$SEED_B" --previous-seed "$SEED_A"
bash "$tmp/local/update-kiosk.sh" >"$tmp/out.log" 2>&1 || { cat "$tmp/out.log"; fail "migrate-rotation: old updater failed"; }
[ "$(cat "$PIN")" = "$KEY_B" ] || fail "migrate-rotation: did not save the new key"
echo "PASS migrate-during-rotation-pins-new-key"

# --- the screen holds the older shared key ---
unpin; migrate_setup --hmac-key "$HMAC_KEY"
CALVIN_KIOSK_SIGNING_ENV_FILE="$tmp/shared-key.env" bash "$tmp/local/update-kiosk.sh" >"$tmp/out.log" 2>&1 \
  || { cat "$tmp/out.log"; fail "migrate-shared-key: old updater failed"; }
cmp -s "$SCRIPT" "$tmp/local/update-kiosk.sh" || fail "migrate-shared-key: new updater not adopted"
[ "$(cat "$PIN")" = "$KEY_A" ] || fail "migrate-shared-key: server key not saved"
echo "PASS migrate-shared-key-screen-pins-during-update"

# --- the new updater cannot save the key: the old one stays, nothing changes ---
unpin; migrate_setup
: > "$tmp/etc"
if bash "$tmp/local/update-kiosk.sh" >"$tmp/out.log" 2>&1; then fail "migrate-blocked: should have stopped"; fi
cmp -s "$OLD_UPDATER" "$tmp/local/update-kiosk.sh" || fail "migrate-blocked: old updater was replaced"
installed && fail "migrate-blocked: agent was installed"
state_has "updater self-check failed" || fail "migrate-blocked: reason not recorded"
rm -f "$tmp/etc"
echo "PASS migrate-keeps-old-updater-when-pin-fails"
# ...and the same screen updates fine once the cause is gone.
serve_signed --seed "$SEED_A"
bash "$tmp/local/update-kiosk.sh" >"$tmp/out.log" 2>&1 || fail "migrate-retry: old updater failed"
cmp -s "$SCRIPT" "$tmp/local/update-kiosk.sh" || fail "migrate-retry: new updater not adopted"
[ "$(cat "$PIN")" = "$KEY_A" ] || fail "migrate-retry: server key not saved"
echo "PASS migrate-retry-succeeds"

echo "ALL PASS test_update_kiosk_signed"
