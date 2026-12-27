#!/usr/bin/env bash
# bootstrap_kiosk (setup-common.sh) runs a trusted copy of the updater in
# --bootstrap mode. It never fetches an updater itself: the copy comes from
# install-kiosk.sh (checked against the signed manifest) or from the checkout.
# shellcheck disable=SC2031  # the (subshell) blocks only read $tmp
# shellcheck disable=SC2016  # the bash -c bodies take $1 from their own arguments
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/bin"
export MARKER="$tmp/bootstrapped"

# A curl that records every call: bootstrap_kiosk must not download anything.
cat > "$tmp/bin/curl" <<CEOF
#!/usr/bin/env bash
echo "\$*" >> "$tmp/curl.log"
exit 22
CEOF
chmod +x "$tmp/bin/curl"; export PATH="$tmp/bin:$PATH"

# Stub updater. On --bootstrap it records the backend url.
cat > "$tmp/updater.sh" <<'UEOF'
#!/usr/bin/env bash
[ "${1:-}" = "--bootstrap" ] && { echo "BOOTSTRAPPED $CALVIN_BACKEND_URL" > "$MARKER"; exit 0; }
exit 1
UEOF

# shellcheck disable=SC1090
. "$here/../setup-common.sh"

# --- the copy handed over by the installer is the one that runs ---
CALVIN_BOOTSTRAP_UPDATER="$tmp/updater.sh" bootstrap_kiosk "http://server.local:8000/"
grep -q 'BOOTSTRAPPED http://server.local:8000$' "$MARKER" || { echo "FAIL: --bootstrap not invoked with backend url"; exit 1; }
[ ! -e "$tmp/curl.log" ] || { echo "FAIL: bootstrap_kiosk downloaded something"; exit 1; }
echo "PASS bootstrap-runs-handed-over-updater"

# --- without one, the checkout's own updater is used (never a download) ---
rm -f "$MARKER"
mkdir -p "$tmp/checkout/scripts" "$tmp/checkout/deploy/kiosk-agent"
cp "$here/../setup-common.sh" "$tmp/checkout/scripts/"
cp "$tmp/updater.sh" "$tmp/checkout/deploy/kiosk-agent/update-kiosk.sh"
# A fresh shell: setup-common.sh cannot be sourced twice (readonly variables).
env -u CALVIN_BOOTSTRAP_UPDATER bash -c '. "$1"; bootstrap_kiosk "http://server.local:8000"' _ \
  "$tmp/checkout/scripts/setup-common.sh"
grep -q 'BOOTSTRAPPED http://server.local:8000$' "$MARKER" || { echo "FAIL: checkout updater not used"; exit 1; }
[ ! -e "$tmp/curl.log" ] || { echo "FAIL: bootstrap_kiosk downloaded something"; exit 1; }
echo "PASS bootstrap-uses-checkout-updater"

# --- no trusted updater at all => stop with a pointer to the installer ---
rm -f "$MARKER"
mkdir -p "$tmp/alone"; cp "$here/../setup-common.sh" "$tmp/alone/"
if err="$(env -u CALVIN_BOOTSTRAP_UPDATER bash -c '. "$1"; bootstrap_kiosk "http://server.local:8000"' _ \
     "$tmp/alone/setup-common.sh" 2>&1)"; then
  echo "FAIL: bootstrap_kiosk should stop without an updater"; exit 1
fi
echo "$err" | grep -q 'api/kiosks/install.sh' || { echo "FAIL: no pointer to the installer: $err"; exit 1; }
[ ! -f "$MARKER" ] || { echo "FAIL: something was bootstrapped"; exit 1; }
[ ! -e "$tmp/curl.log" ] || { echo "FAIL: bootstrap_kiosk downloaded something"; exit 1; }
echo "PASS bootstrap-needs-trusted-updater"

# --- a failing updater fails the bootstrap ---
printf '#!/usr/bin/env bash\nexit 1\n' > "$tmp/bad-updater.sh"
if ( CALVIN_BOOTSTRAP_UPDATER="$tmp/bad-updater.sh" bootstrap_kiosk "http://server.local:8000" ) 2>/dev/null; then
  echo "FAIL: a failing updater should fail the bootstrap"; exit 1
fi
echo "PASS bootstrap-fails-with-updater"

# --- the real installer and updater together: one install, end to end ---
# install-kiosk.sh pins the key and checks the files; the real update-kiosk.sh it
# hands over then bootstraps against the same signed manifest.
SIGN="$here/helpers/sign-manifest.py"
REPO="$here/../.."
mkdir -p "$tmp/e2e/srv" "$tmp/e2e/bin" "$tmp/e2e/local" "$tmp/e2e/systemd" "$tmp/e2e/state"
cat > "$tmp/e2e/srv/setup-kiosk.sh" <<'SEOF'
#!/bin/bash
set -euo pipefail
. ./setup-common.sh
bootstrap_kiosk "$2"
SEOF
cp "$REPO/scripts/setup-common.sh" "$tmp/e2e/srv/setup-common.sh"
cp "$REPO/deploy/kiosk-agent/update-kiosk.sh" "$tmp/e2e/srv/update-kiosk.sh"
printf 'import sys\nsys.exit(0)\n' > "$tmp/e2e/srv/calvin_display_agent.py"
E="$tmp/e2e" python3 - <<'PY'
import hashlib, json, os
e = os.environ["E"]
sha = lambda n: hashlib.sha256(open(f"{e}/srv/{n}", "rb").read()).hexdigest()
m = {"version": "e2e0000000000000", "min_python": "3.9",
     "files": [{"name": n, "sha256": sha(n), "mode": "0755", "target_path": f"{e}/local/{n}",
                "restart_unit": None, "enable": False}
               for n in ("calvin_display_agent.py", "update-kiosk.sh")],
     "installer": [{"name": n, "sha256": sha(n)} for n in ("setup-kiosk.sh", "setup-common.sh")]}
json.dump(m, open(f"{e}/srv/manifest.plain", "w"))
PY
python3 "$SIGN" "$tmp/e2e/srv/manifest.plain" > "$tmp/e2e/srv/manifest.json"
cat > "$tmp/e2e/bin/curl" <<CEOF
#!/usr/bin/env bash
out=""; url=""
while [ "\$#" -gt 0 ]; do
  case "\$1" in -o) out="\$2"; shift ;; http*) url="\$1" ;; esac; shift
done
case "\$url" in
  */agent/manifest) src="$tmp/e2e/srv/manifest.json" ;;
  */installer/*|*/agent/files/*) src="$tmp/e2e/srv/\${url##*/}" ;;
  *) exit 22 ;;
esac
if [ -n "\$out" ]; then cat "\$src" > "\$out"; else cat "\$src"; fi
CEOF
printf '#!/usr/bin/env bash\nexit 0\n' > "$tmp/e2e/bin/systemctl"
# shellcheck disable=SC2016  # literal text of the mock script
printf '#!/usr/bin/env bash\n[ "${1:-}" = "-u" ] && { echo 0; exit 0; }\nexec /usr/bin/env -u PATH id "$@"\n' > "$tmp/e2e/bin/id"
chmod +x "$tmp/e2e/bin/"*
sed -e "s|@CALVIN_SERVER_URL@|http://server.local:8000|" \
    -e "s|@CALVIN_SERVER_KEY@|$(python3 "$SIGN" --public)|" \
    "$REPO/deploy/kiosk-agent/install-kiosk.sh" > "$tmp/e2e/install.sh"
( export PATH="$tmp/e2e/bin:$PATH"
  export CALVIN_KIOSK_SERVER_KEY_FILE="$tmp/e2e/etc/server-key"
  export CALVIN_CURL="$tmp/e2e/bin/curl" CALVIN_SYSTEMCTL="$tmp/e2e/bin/systemctl"
  export CALVIN_BIN_DIR="$tmp/e2e/local" CALVIN_SYSTEMD_DIR="$tmp/e2e/systemd"
  export CALVIN_AGENT_STATE_DIR="$tmp/e2e/state" CALVIN_KIOSK_ENV_FILE="$tmp/e2e/none.env"
  export CALVIN_KIOSK_SIGNING_ENV_FILE="$tmp/e2e/none-signing.env"
  export CALVIN_KIOSK_DISPLAY_ENV_FILE="$tmp/e2e/display.env"
  bash "$tmp/e2e/install.sh" --no-reboot ) > "$tmp/e2e/out.log" 2>&1 \
  || { cat "$tmp/e2e/out.log"; echo "FAIL: end-to-end install failed"; exit 1; }
[ "$(cat "$tmp/e2e/etc/server-key")" = "$(python3 "$SIGN" --public)" ] || { echo "FAIL e2e: key not pinned"; exit 1; }
cmp -s "$REPO/deploy/kiosk-agent/update-kiosk.sh" "$tmp/e2e/local/update-kiosk.sh" || { echo "FAIL e2e: updater not installed"; exit 1; }
[ -f "$tmp/e2e/local/calvin_display_agent.py" ] || { echo "FAIL e2e: agent not installed"; exit 1; }
grep -q 'e2e0000000000000' "$tmp/e2e/state/agent-version.json" || { echo "FAIL e2e: version not recorded"; exit 1; }
echo "PASS install-and-bootstrap-end-to-end"
