#!/usr/bin/env bash
# Verifies the one-command kiosk installer (deploy/kiosk-agent/install-kiosk.sh,
# served by the backend as GET /api/kiosks/install.sh): it fetches the setup
# scripts and the updater from the server, pins the server's key, verifies the
# signed manifest with it, runs setup-kiosk.sh with the server URL, and reboots.
set -euo pipefail
# No controlling terminal, whoever runs this: the installer asks a question when it
# has one, and only the pty cases below give it one.
if [ -z "${CALVIN_TEST_NO_TTY:-}" ]; then
  export CALVIN_TEST_NO_TTY=1
  exec setsid -w bash "$0" "$@"
fi
here="$(cd "$(dirname "$0")" && pwd)"
INSTALLER="$here/../../deploy/kiosk-agent/install-kiosk.sh"
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/bin" "$tmp/srv"

SIGN="$here/helpers/sign-manifest.py"
SEED_A="11111111111111111111111111111111111111111111111111111111111111aa"
SEED_B="22222222222222222222222222222222222222222222222222222222222222bb"
KEY_A="$(python3 "$SIGN" --public --seed "$SEED_A")"
KEY_B="$(python3 "$SIGN" --public --seed "$SEED_B")"
FP_A="$(python3 "$SIGN" --fingerprint --seed "$SEED_A")"
FP_B="$(python3 "$SIGN" --fingerprint --seed "$SEED_B")"

# Stub setup scripts the "server" serves. setup-kiosk.sh records how it was run and
# proves setup-common.sh was downloaded next to it.
cat > "$tmp/srv/setup-kiosk.sh" <<'EOF'
#!/bin/bash
[ -f "$(dirname "$0")/setup-common.sh" ] || { echo "no setup-common.sh beside me" >&2; exit 1; }
# Run from its own dir, so setup-kiosk.sh's ./setup-common.sh lookup finds the verified copy.
[ "$(pwd -P)" = "$(cd "$(dirname "$0")" && pwd -P)" ] || { echo "not run from its own dir" >&2; exit 1; }
# Like a dpkg/debconf prompt: anything read here would be eaten from a piped installer.
if IFS= read -r -t 2 stolen; then echo "STOLE $stolen" >> "$RUN_LOG"; fi
echo "SETUP $*" >> "$RUN_LOG"
# The installer hands over the updater it checked against the signed manifest.
[ -f "${CALVIN_BOOTSTRAP_UPDATER:-}" ] && echo "UPDATER $(cat "$CALVIN_BOOTSTRAP_UPDATER")" >> "$RUN_LOG"
exit 0
EOF
echo '# common' > "$tmp/srv/setup-common.sh"
echo '# the updater' > "$tmp/srv/update-kiosk.sh"

# $1 out file; $2 = seed to sign with (default SEED_A), "none" = unsigned;
# $3 optional bad sha for setup-kiosk.sh; $4 optional bad sha for update-kiosk.sh
write_manifest() {
  local kiosk_sha common_sha updater_sha seed="${2:-$SEED_A}"
  kiosk_sha="${3:-$(sha256sum "$tmp/srv/setup-kiosk.sh" | cut -d' ' -f1)}"
  common_sha="$(sha256sum "$tmp/srv/setup-common.sh" | cut -d' ' -f1)"
  updater_sha="${4:-$(sha256sum "$tmp/srv/update-kiosk.sh" | cut -d' ' -f1)}"
  KSHA="$kiosk_sha" CSHA="$common_sha" USHA="$updater_sha" python3 - "$1.plain" <<'PY'
import json, os, sys
m = {"version": "v1", "min_python": "3.9",
     "files": [{"name": "update-kiosk.sh", "sha256": os.environ["USHA"], "mode": "0755",
                "target_path": "/usr/local/bin/update-kiosk.sh", "restart_unit": None}],
     "installer": [{"name": "setup-kiosk.sh", "sha256": os.environ["KSHA"]},
                   {"name": "setup-common.sh", "sha256": os.environ["CSHA"]}]}
json.dump(m, open(sys.argv[1], "w"))
PY
  if [ "$seed" = none ]; then cp "$1.plain" "$1"; else python3 "$SIGN" --seed "$seed" "$1.plain" > "$1"; fi
}

# Mock curl: serves $MOCK_MANIFEST and the installer files; logs every URL.
cat > "$tmp/bin/curl" <<EOF
#!/usr/bin/env bash
out=""; url=""
while [ "\$#" -gt 0 ]; do
  case "\$1" in -o) out="\$2"; shift ;; http*) url="\$1" ;; esac; shift
done
echo "\$url" >> "$tmp/curl.log"
case "\$url" in
  */api/kiosks/agent/manifest) src="\$MOCK_MANIFEST" ;;
  */api/kiosks/installer/setup-kiosk.sh) src="$tmp/srv/setup-kiosk.sh" ;;
  */api/kiosks/installer/setup-common.sh) src="$tmp/srv/setup-common.sh" ;;
  */api/kiosks/agent/files/update-kiosk.sh) src="$tmp/srv/update-kiosk.sh" ;;
  */api/kiosks/agent/signing-key) src="\${MOCK_KEY_INFO:-/nonexistent}"; [ -f "\$src" ] || exit 22 ;;
  *) exit 22 ;;
esac
if [ -n "\$out" ]; then cat "\$src" > "\$out"; else cat "\$src"; fi
EOF
cat > "$tmp/bin/systemctl" <<EOF
#!/usr/bin/env bash
echo "systemctl \$*" >> "$tmp/systemctl.log"
EOF
cat > "$tmp/bin/id" <<'EOF'
#!/usr/bin/env bash
[ "${1:-}" = "-u" ] && { echo "${MOCK_UID:-0}"; exit 0; }
exit 1
EOF
chmod +x "$tmp/bin/"*
export PATH="$tmp/bin:$PATH"
export RUN_LOG="$tmp/run.log"
PIN="$tmp/etc/server-key"
export CALVIN_KIOSK_SERVER_KEY_FILE="$PIN"
export CALVIN_INSTALL_REBOOT_DELAY=0

# A copy of the installer with the server URL and public key baked in, as the
# backend serves it.
sed -e "s|@CALVIN_SERVER_URL@|http://tower.local:8000|" -e "s|@CALVIN_SERVER_KEY@|$KEY_A|" \
    "$INSTALLER" > "$tmp/served.sh"

# What GET /api/kiosks/agent/signing-key answers (used when no key is baked in).
printf '{"alg":"ed25519","publicKey":"%s","fingerprint":"%s"}' "$KEY_A" "$FP_A" > "$tmp/key-info.json"
reset() { rm -rf "$tmp/run.log" "$tmp/systemctl.log" "$tmp/curl.log" "${tmp:?}/etc"; }

# --- 1. Happy path: the key is pinned, setup runs against the baked URL, reboot. ---
write_manifest "$tmp/manifest.json"
export MOCK_MANIFEST="$tmp/manifest.json"
reset
bash "$tmp/served.sh" > "$tmp/out.log"
[ "$(cat "$PIN")" = "$KEY_A" ] || { echo "FAIL: server key not pinned"; exit 1; }
[ "$(stat -c '%a' "$PIN")" = "644" ] || { echo "FAIL: pin file mode"; exit 1; }
grep -q "server key fingerprint: $FP_A" "$tmp/out.log" || { echo "FAIL: fingerprint not shown"; exit 1; }
grep -qx 'UPDATER # the updater' "$RUN_LOG" \
    || { echo "FAIL: the verified updater was not handed to setup-kiosk.sh"; exit 1; }
grep -qx 'SETUP --backend-url http://tower.local:8000' "$RUN_LOG" \
    || { echo "FAIL: setup-kiosk.sh not run with baked url"; cat "$RUN_LOG"; exit 1; }
grep -q '^http://tower.local:8000/api/kiosks/installer/setup-common.sh$' "$tmp/curl.log" \
    || { echo "FAIL: setup-common.sh not fetched from the server"; exit 1; }
grep -qw 'reboot' "$tmp/systemctl.log" || { echo "FAIL: no reboot"; exit 1; }
echo "PASS install-pins-key-runs-setup-and-reboots"

# The fingerprint is repeated at the end, after the package output.
tail -n 3 "$tmp/out.log" | grep -q "$FP_A" || { echo "FAIL: fingerprint not among the last lines"; exit 1; }
echo "PASS install-repeats-fingerprint"

# --- 1a. With a terminal the installer waits at the fingerprint, also when piped. ---
# with-terminal.py KEY COMMAND: runs COMMAND with a terminal, sends KEY at the question
# (enter, ctrl-c, none) and prints the output; exits 97 if it hangs.
cat > "$tmp/with-terminal.py" <<'PY'
import os, pty, select, sys, time
key = {"enter": b"\n", "ctrl-c": b"\x03", "none": None}[sys.argv[1]]
pid, fd = pty.fork()
if pid == 0:
    os.execvp("bash", ["bash", "-c", sys.argv[2]])
out, sent, end = b"", False, time.time() + 20
while True:
    if time.time() > end:
        os.kill(pid, 9)
        sys.stdout.write(out.decode())
        sys.exit(97)
    if select.select([fd], [], [], 0.2)[0]:
        try:
            data = os.read(fd, 4096)
        except OSError:
            data = b""
        if not data:
            break
        out += data
    if key and not sent and b"Press Enter" in out:
        sent = True
        time.sleep(0.5)
        assert not os.path.exists(os.environ["RUN_LOG"]), "went on before the answer"
        os.write(fd, key)
sys.stdout.write(out.decode())
sys.exit(0 if os.waitpid(pid, 0)[1] == 0 else 1)
PY
PIPED="cat '$tmp/served.sh' | bash -s -- --no-reboot"
reset
python3 "$tmp/with-terminal.py" enter "$PIPED" > "$tmp/out.log" || { cat "$tmp/out.log"; echo "FAIL: Enter did not go on"; exit 1; }
grep -q "Press Enter to go on, or Ctrl+C to stop" "$tmp/out.log" || { echo "FAIL: the installer did not ask"; exit 1; }
grep -q SETUP "$RUN_LOG" || { echo "FAIL: setup did not run after Enter"; exit 1; }
echo "PASS install-terminal-waits-for-enter"
reset
if python3 "$tmp/with-terminal.py" ctrl-c "$PIPED" > "$tmp/out.log"; then echo "FAIL: Ctrl+C did not stop the install"; exit 1; fi
grep -q "Press Enter to go on" "$tmp/out.log" || { echo "FAIL: the installer did not ask"; exit 1; }
{ [ ! -f "$RUN_LOG" ] && [ ! -e "$PIN" ]; } || { echo "FAIL: something was installed after Ctrl+C"; exit 1; }
grep -q 'agent/manifest' "$tmp/curl.log" 2>/dev/null && { echo "FAIL: went on after Ctrl+C"; exit 1; }
echo "PASS install-terminal-ctrl-c-stops"
# Nothing to compare by hand: the fingerprint was given, or nobody is there.
for args in "--key-fingerprint $FP_A" --unattended; do
  reset
  python3 "$tmp/with-terminal.py" none "$PIPED $args" > "$tmp/out.log" || { cat "$tmp/out.log"; echo "FAIL: waited despite $args"; exit 1; }
  grep -q SETUP "$RUN_LOG" || { echo "FAIL: setup did not run with $args"; exit 1; }
done
echo "PASS install-terminal-no-question-when-checked-or-unattended"

# --- 1b. Piped like `curl | sudo bash`: children cannot eat the script from stdin
#     (guarded twice: the main() wrapper and setup-kiosk.sh </dev/null). ---
reset
cat "$tmp/served.sh" | bash -s >/dev/null  # a real pipe, like curl | bash
if grep -q STOLE "$RUN_LOG"; then echo "FAIL: setup read the piped installer from stdin"; exit 1; fi
grep -qw 'reboot' "$tmp/systemctl.log" || { echo "FAIL: piped install did not reach the reboot"; exit 1; }
echo "PASS install-piped-stdin-isolated"

# --- 1c. A truncated download runs nothing (the body is one function called last). ---
reset
head -c "$(( $(wc -c < "$tmp/served.sh") * 2 / 3 ))" "$tmp/served.sh" | bash -s >/dev/null 2>&1 || true
[ ! -f "$RUN_LOG" ] && [ ! -f "$tmp/systemctl.log" ] || { echo "FAIL: a truncated installer ran"; exit 1; }
echo "PASS install-truncated-runs-nothing"

# --- 1d. A flag missing its value fails with a message. ---
if err="$(bash "$tmp/served.sh" --backend-url 2>&1)"; then echo "FAIL: missing value accepted"; exit 1; fi
echo "$err" | grep -q 'needs a value' || { echo "FAIL: unclear error: $err"; exit 1; }
echo "PASS install-missing-value"

# --- 1e. The saved key is flushed to disk before it takes its place. ---
cat > "$tmp/bin/sync" <<EOF
#!/usr/bin/env bash
[ -e "$PIN" ] && placed=yes || placed=no
echo "\$1 placed=\$placed" >> "$tmp/sync.log"
EOF
chmod +x "$tmp/bin/sync"
reset
bash "$tmp/served.sh" --no-reboot >/dev/null
grep -q "^$tmp/etc/\.server-key\..* placed=no$" "$tmp/sync.log" || { echo "FAIL: key file not flushed before the rename"; exit 1; }
grep -q "^$tmp/etc placed=yes$" "$tmp/sync.log" || { echo "FAIL: key folder not flushed"; exit 1; }
rm -f "$tmp/bin/sync"
echo "PASS install-flushes-key"

# --- 2. --no-reboot skips the reboot. ---
reset
bash "$tmp/served.sh" --no-reboot >/dev/null
[ ! -f "$tmp/systemctl.log" ] || { echo "FAIL: rebooted despite --no-reboot"; exit 1; }
echo "PASS install-no-reboot"

# --- 3. Not root => refuse before doing anything. ---
reset
if MOCK_UID=1000 bash "$tmp/served.sh" 2>/dev/null; then echo "FAIL: ran as non-root"; exit 1; fi
[ ! -f "$RUN_LOG" ] || { echo "FAIL: setup ran as non-root"; exit 1; }
echo "PASS install-requires-root"

# --- 4. Unbaked template (run from a checkout / baked card) needs --backend-url. ---
reset
if bash "$INSTALLER" --no-reboot 2>/dev/null; then echo "FAIL: ran without a server url"; exit 1; fi
MOCK_KEY_INFO="$tmp/key-info.json" bash "$INSTALLER" --no-reboot --backend-url http://10.0.0.5:8000/ >/dev/null
grep -qx 'SETUP --backend-url http://10.0.0.5:8000' "$RUN_LOG" \
    || { echo "FAIL: --backend-url not honored"; cat "$RUN_LOG"; exit 1; }
echo "PASS install-template-needs-backend-url"

# --- 4b. On a served copy, an explicit --backend-url overrides the baked default. ---
reset
bash "$tmp/served.sh" --no-reboot --backend-url https://calvin.example.org/ >/dev/null
grep -qx 'SETUP --backend-url https://calvin.example.org' "$RUN_LOG" \
    || { echo "FAIL: baked default beat an explicit --backend-url"; cat "$RUN_LOG"; exit 1; }
grep -q '^https://calvin.example.org/api/kiosks/agent/manifest$' "$tmp/curl.log" \
    || { echo "FAIL: downloads did not follow the explicit --backend-url"; exit 1; }
echo "PASS install-explicit-backend-url-overrides-baked"

# --- 5. Installer file hash mismatch => abort, setup never runs. ---
write_manifest "$tmp/manifest-badsha.json" "$SEED_A" "$(printf '0%.0s' {1..64})"
reset
if MOCK_MANIFEST="$tmp/manifest-badsha.json" bash "$tmp/served.sh" --no-reboot 2>/dev/null; then
    echo "FAIL: accepted a setup script with the wrong hash"; exit 1; fi
[ ! -f "$RUN_LOG" ] || { echo "FAIL: setup ran despite hash mismatch"; exit 1; }
echo "PASS install-rejects-bad-hash"

# --- 5b. Updater hash mismatch => abort, setup never runs. ---
write_manifest "$tmp/manifest-badupd.json" "$SEED_A" "" "$(printf '0%.0s' {1..64})"
reset
if MOCK_MANIFEST="$tmp/manifest-badupd.json" bash "$tmp/served.sh" --no-reboot 2>/dev/null; then
    echo "FAIL: accepted an updater with the wrong hash"; exit 1; fi
[ ! -f "$RUN_LOG" ] || { echo "FAIL: setup ran despite updater hash mismatch"; exit 1; }
echo "PASS install-rejects-bad-updater-hash"

# --- 6. Signed manifest without installer hashes => clear failure. ---
echo '{"version":"v0","min_python":"3.9","files":[]}' > "$tmp/manifest-old.plain"
python3 "$SIGN" --seed "$SEED_A" "$tmp/manifest-old.plain" > "$tmp/manifest-old.json"
reset
if err="$(MOCK_MANIFEST="$tmp/manifest-old.json" bash "$tmp/served.sh" --no-reboot 2>&1)"; then
    echo "FAIL: accepted a manifest without installer hashes"; exit 1; fi
echo "$err" | grep -qi 'installer' || { echo "FAIL: unclear error: $err"; exit 1; }
echo "PASS install-old-server-clear-error"

# --- 7. Unsigned manifest => refused; nothing pinned, setup never runs. ---
write_manifest "$tmp/manifest-unsigned.json" none
reset
if err="$(MOCK_MANIFEST="$tmp/manifest-unsigned.json" bash "$tmp/served.sh" --no-reboot 2>&1)"; then
    echo "FAIL: unsigned manifest accepted"; exit 1; fi
echo "$err" | grep -q 'does not sign its updates' || { echo "FAIL: unclear error: $err"; exit 1; }
[ ! -f "$RUN_LOG" ] || { echo "FAIL: setup ran with an unsigned manifest"; exit 1; }
[ ! -e "$PIN" ] || { echo "FAIL: a key was pinned for an unsigned manifest"; exit 1; }
grep -q 'installer/' "$tmp/curl.log" && { echo "FAIL: downloaded files before the check"; exit 1; }
echo "PASS install-rejects-unsigned"

# --- 8. Manifest signed by another key than the installer carries => refused. ---
write_manifest "$tmp/manifest-otherkey.json" "$SEED_B"
reset
if err="$(MOCK_MANIFEST="$tmp/manifest-otherkey.json" bash "$tmp/served.sh" --no-reboot 2>&1)"; then
    echo "FAIL: manifest signed by another key accepted"; exit 1; fi
echo "$err" | grep -q "not signed by the key above" || { echo "FAIL: unclear error: $err"; exit 1; }
# --replace-key would not help here, so the message must not name it.
echo "$err" | grep -q -- '--replace-key' && { echo "FAIL: names a command that does not work: $err"; exit 1; }
[ ! -f "$RUN_LOG" ] || { echo "FAIL: setup ran"; exit 1; }
[ ! -e "$PIN" ] || { echo "FAIL: a key was pinned"; exit 1; }
echo "PASS install-rejects-other-key"

# --- 8b. Manifest changed after signing => refused. ---
sed 's/"version": "v1"/"version": "v2"/' "$tmp/manifest.json" > "$tmp/manifest-changed.json"
cmp -s "$tmp/manifest.json" "$tmp/manifest-changed.json" && { echo "FAIL: test did not change the manifest"; exit 1; }
reset
if MOCK_MANIFEST="$tmp/manifest-changed.json" bash "$tmp/served.sh" --no-reboot 2>/dev/null; then
    echo "FAIL: changed manifest accepted"; exit 1; fi
[ ! -f "$RUN_LOG" ] || { echo "FAIL: setup ran"; exit 1; }
echo "PASS install-rejects-changed-manifest"

# --- 9. From a checkout (no baked key) the installer asks the server for the key. ---
reset
MOCK_KEY_INFO="$tmp/key-info.json" bash "$INSTALLER" --no-reboot --backend-url http://10.0.0.5:8000 >/dev/null
[ "$(cat "$PIN")" = "$KEY_A" ] || { echo "FAIL: fetched key not pinned"; exit 1; }
grep -q '^http://10.0.0.5:8000/api/kiosks/agent/signing-key$' "$tmp/curl.log" \
    || { echo "FAIL: key not requested from the server"; exit 1; }
echo "PASS install-checkout-fetches-key"
# A server that has no key to give => clear failure, nothing runs.
reset
if err="$(bash "$INSTALLER" --no-reboot --backend-url http://10.0.0.5:8000 2>&1)"; then
    echo "FAIL: installed without a server key"; exit 1; fi
echo "$err" | grep -q 'update key' || { echo "FAIL: unclear error: $err"; exit 1; }
[ ! -f "$RUN_LOG" ] || { echo "FAIL: setup ran without a server key"; exit 1; }
echo "PASS install-checkout-needs-server-key"

# --- 10. --key-fingerprint: the right one installs, another one stops. ---
reset
bash "$tmp/served.sh" --no-reboot --key-fingerprint "$(printf '%s' "$FP_A" | tr 'a-f' 'A-F')" >/dev/null
grep -q 'SETUP' "$RUN_LOG" || { echo "FAIL: matching fingerprint did not install"; exit 1; }
reset
if err="$(bash "$tmp/served.sh" --no-reboot --key-fingerprint "$FP_B" 2>&1)"; then
    echo "FAIL: installed despite another fingerprint"; exit 1; fi
echo "$err" | grep -q "is not the one you gave" || { echo "FAIL: unclear error: $err"; exit 1; }
[ ! -f "$RUN_LOG" ] || { echo "FAIL: setup ran"; exit 1; }
[ ! -e "$PIN" ] || { echo "FAIL: a key was pinned"; exit 1; }
grep -q 'agent/manifest' "$tmp/curl.log" 2>/dev/null && { echo "FAIL: went on after the mismatch"; exit 1; }
# Baked onto a card (bake-kiosk-firstrun.sh --key-fingerprint).
sed "s|__KEY_FINGERPRINT__|$FP_B|" "$tmp/served.sh" > "$tmp/served-fp.sh"
reset
if bash "$tmp/served-fp.sh" --no-reboot 2>/dev/null; then
    echo "FAIL: baked fingerprint not enforced"; exit 1; fi
echo "PASS install-key-fingerprint"

# --- 11. A Pi that already trusts a key. ---
pin() { mkdir -p "$(dirname "$PIN")"; printf '%s\n' "$1" > "$PIN"; }
# Same key: installs again, no flag needed.
reset; pin "$KEY_A"
bash "$tmp/served.sh" --no-reboot >/dev/null
grep -q 'SETUP' "$RUN_LOG" || { echo "FAIL: re-install on the same server did not run"; exit 1; }
echo "PASS install-same-key-reinstalls"
# Another server's key: refused, pin untouched, until --replace-key.
reset; pin "$KEY_B"
if err="$(bash "$tmp/served.sh" --no-reboot 2>&1)"; then
    echo "FAIL: replaced a pinned key without --replace-key"; exit 1; fi
echo "$err" | grep -q -- '--replace-key' || { echo "FAIL: unclear error: $err"; exit 1; }
echo "$err" | grep -q "$FP_B" || { echo "FAIL: pinned fingerprint not shown: $err"; exit 1; }
[ "$(cat "$PIN")" = "$KEY_B" ] || { echo "FAIL: pin changed without --replace-key"; exit 1; }
[ ! -f "$RUN_LOG" ] || { echo "FAIL: setup ran"; exit 1; }
bash "$tmp/served.sh" --no-reboot --replace-key >/dev/null
[ "$(cat "$PIN")" = "$KEY_A" ] || { echo "FAIL: --replace-key did not pin the new key"; exit 1; }
grep -q 'SETUP' "$RUN_LOG" || { echo "FAIL: --replace-key did not install"; exit 1; }
echo "PASS install-replace-key"
# The server moved to a new key and still signs with the pinned one: no flag needed.
python3 "$SIGN" --seed "$SEED_A" --previous-seed "$SEED_B" "$tmp/manifest.json.plain" > "$tmp/manifest-rotated.json"
reset; pin "$KEY_B"
MOCK_MANIFEST="$tmp/manifest-rotated.json" bash "$tmp/served.sh" --no-reboot >/dev/null
[ "$(cat "$PIN")" = "$KEY_A" ] || { echo "FAIL: pin did not follow the rotation"; exit 1; }
grep -q 'SETUP' "$RUN_LOG" || { echo "FAIL: rotated install did not run"; exit 1; }
echo "PASS install-follows-rotation"
# A damaged pin file is replaced by a deliberate install.
reset; pin "garbage"
bash "$tmp/served.sh" --no-reboot >/dev/null
[ "$(cat "$PIN")" = "$KEY_A" ] || { echo "FAIL: damaged pin not replaced"; exit 1; }
echo "PASS install-repairs-damaged-pin"

# --- 11b. The retired shared-key flags are ignored with a note, not an error. ---
reset
out="$(bash "$tmp/served.sh" --no-reboot --signing-key abc --signing-key-file=/nonexistent 2>&1)"
echo "$out" | grep -q 'no longer used' || { echo "FAIL: no note for the retired flag"; exit 1; }
grep -q 'SETUP' "$RUN_LOG" || { echo "FAIL: retired flag stopped the install"; exit 1; }
echo "PASS install-retired-signing-key-flag"

# --- 12. --display-stack is forwarded verbatim; a bad value is refused. ---
reset
bash "$tmp/served.sh" --no-reboot --display-stack wayland >/dev/null
grep -qx 'SETUP --backend-url http://tower.local:8000 --display-stack wayland' "$RUN_LOG" \
    || { echo "FAIL: --display-stack not forwarded to setup-kiosk.sh"; cat "$RUN_LOG"; exit 1; }
echo "PASS install-forwards-display-stack"

reset
bash "$tmp/served.sh" --no-reboot --display-stack cog >/dev/null
grep -qx 'SETUP --backend-url http://tower.local:8000 --display-stack cog' "$RUN_LOG" \
    || { echo "FAIL: --display-stack cog not forwarded to setup-kiosk.sh"; cat "$RUN_LOG"; exit 1; }
echo "PASS install-forwards-cog-display-stack"

reset
bash "$tmp/served.sh" --no-reboot --display-stack auto >/dev/null
grep -qx 'SETUP --backend-url http://tower.local:8000 --display-stack auto' "$RUN_LOG" \
    || { echo "FAIL: --display-stack auto not forwarded to setup-kiosk.sh"; cat "$RUN_LOG"; exit 1; }
echo "PASS install-forwards-auto-display-stack"

reset
if bash "$tmp/served.sh" --no-reboot --display-stack cage 2>/dev/null; then
    echo "FAIL: invalid --display-stack accepted"; exit 1; fi
[ ! -f "$RUN_LOG" ] || { echo "FAIL: setup ran with an invalid display stack"; exit 1; }
echo "PASS install-rejects-invalid-display-stack"

# --- 13. The one-time pair code reaches setup-kiosk.sh (calvin-0xns) ---------
PAIR_CODE="clv_pair_$(printf 'a%.0s' {1..22})"
sed -e "s|__PAIR_CODE__|$PAIR_CODE|" "$tmp/served.sh" > "$tmp/served-pair.sh"
reset
bash "$tmp/served-pair.sh" --no-reboot >/dev/null
grep -qx "SETUP --backend-url http://tower.local:8000 --pair-code $PAIR_CODE" "$RUN_LOG" \
    || { echo "FAIL: baked pair code not passed to setup-kiosk.sh"; cat "$RUN_LOG"; exit 1; }
echo "PASS install-forwards-baked-pair-code"

reset
bash "$tmp/served.sh" --no-reboot --pair-code "$PAIR_CODE" >/dev/null
grep -qx "SETUP --backend-url http://tower.local:8000 --pair-code $PAIR_CODE" "$RUN_LOG" \
    || { echo "FAIL: --pair-code not passed to setup-kiosk.sh"; cat "$RUN_LOG"; exit 1; }
echo "PASS install-forwards-pair-code-flag"

reset
if bash "$tmp/served.sh" --no-reboot --pair-code 'clv_pair_short' 2>/dev/null; then
    echo "FAIL: malformed --pair-code accepted"; exit 1; fi
[ ! -f "$RUN_LOG" ] || { echo "FAIL: setup ran with a malformed pair code"; exit 1; }
echo "PASS install-rejects-malformed-pair-code"

# The value is checked as a whole string: grep is line-wise, so a multi-line
# value used to pass and then be embedded in the generated installer (review m5).
MULTILINE=$'x; echo pwned\n'"clv_pair_$(printf 'a%.0s' {1..22})"
reset
if bash "$tmp/served.sh" --no-reboot --pair-code "$MULTILINE" 2>/dev/null; then
    echo "FAIL: multi-line --pair-code accepted"; exit 1; fi
[ ! -f "$RUN_LOG" ] || { echo "FAIL: setup ran with a multi-line pair code"; exit 1; }
echo "PASS install-rejects-multiline-pair-code"

echo "PASS"
