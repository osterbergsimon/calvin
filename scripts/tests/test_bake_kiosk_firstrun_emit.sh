#!/usr/bin/env bash
# Verifies emit_firstrun produces a firstrun.sh with the baked values embedded.
set -euo pipefail

# shellcheck source=../bake-kiosk-firstrun.sh
source "$(dirname "$0")/../bake-kiosk-firstrun.sh" --source-only 2>/dev/null || true

parse_args \
  --backend-url http://homeserver.local:8000 \
  --boot-dir /tmp --hostname kitchen \
  --wifi-ssid HomeNet --wifi-psk s3cret --wifi-country SE

out="$(emit_firstrun)"

# Baked values are emitted via printf '%q' — clean values (no shell metacharacters)
# are emitted without quotes.  Verify each value is present in its %q form.
echo "$out" | grep -qF "BACKEND_URL=http://homeserver.local:8000" \
    || { echo "FAIL: backend url not baked"; exit 1; }
# No GitHub fetch at all: the installer is baked onto the card and pulls the rest
# from the Calvin server.
if echo "$out" | grep -q 'githubusercontent\|SETUP_KIOSK_URL'; then
    echo "FAIL: firstrun still fetches from GitHub"; exit 1; fi
echo "$out" | grep -q '/usr/local/bin/calvin-kiosk-install.sh' \
    || { echo "FAIL: installer not baked"; exit 1; }
echo "$out" | grep -qF "SERVER_URL='@CALVIN_SERVER_URL@'" \
    || { echo "FAIL: installer body not embedded verbatim"; exit 1; }
echo "$out" | grep -q '/etc/hostname' || { echo "FAIL: hostname not set"; exit 1; }
echo "$out" | grep -qF "CALVIN_HOSTNAME=kitchen" || { echo "FAIL: hostname value missing"; exit 1; }
echo "$out" | grep -qF "WIFI_SSID=HomeNet" || { echo "FAIL: wifi ssid not baked"; exit 1; }
echo "$out" | grep -q 'calvin-kiosk-firstboot.service' || { echo "FAIL: firstboot unit not embedded"; exit 1; }
echo "$out" | grep -q 'calvin-kiosk-firstboot.sh' || { echo "FAIL: firstboot wrapper not embedded"; exit 1; }
echo "$out" | grep -q 'systemd.run' || { echo "FAIL: does not strip its own cmdline hook"; exit 1; }
# The baked secret (wifi PSK) must not stay on the FAT boot partition.
echo "$out" | grep -qF 'rm -f /boot/firmware/firstrun.sh' \
    || { echo "FAIL: firstrun.sh does not delete itself"; exit 1; }
# The embedded installer round-trips byte-for-byte through the quoted heredoc.
here_dir="$(cd "$(dirname "$0")" && pwd)"
diff <(echo "$out" | sed -n "/<<'INSTALLER_EOF'\$/,/^INSTALLER_EOF\$/p" | sed '1d;$d') \
     "$here_dir/../../deploy/kiosk-agent/install-kiosk.sh" >/dev/null \
    || { echo "FAIL: embedded installer differs from deploy/kiosk-agent/install-kiosk.sh"; exit 1; }

# Wifi is runtime-guarded, so the block is always present but baked empty when
# no SSID is given.  printf '%q' of an empty string produces ''.
parse_args --backend-url http://h:8000 --boot-dir /tmp
out2="$(emit_firstrun)"
echo "$out2" | grep -qF "WIFI_SSID=''" || { echo "FAIL: empty wifi not baked"; exit 1; }

# --- the server key's fingerprint is baked into the installer, nothing secret ---
FP_BAKED="0123-4567-89ab-cdef-0123-4567-89ab-cdef"
parse_args --backend-url http://h:8000 --boot-dir /tmp --key-fingerprint "$FP_BAKED"
out3="$(emit_firstrun)"
echo "$out3" | grep -qxF "KEY_FINGERPRINT='$FP_BAKED'" || { echo "FAIL: key fingerprint not baked into the installer"; exit 1; }
# Without one the placeholder stays, so the installer does not insist on a fingerprint.
parse_args --backend-url http://h:8000 --boot-dir /tmp
out4="$(emit_firstrun)"
echo "$out4" | grep -qxF "KEY_FINGERPRINT='__KEY_FINGERPRINT__'" || { echo "FAIL: placeholder fingerprint changed"; exit 1; }
# The retired shared key is never written to the card.
SIG_KEY_HEX="0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
parse_args --backend-url http://h:8000 --boot-dir /tmp --signing-key "$SIG_KEY_HEX" 2>/dev/null
out5="$(emit_firstrun)"
if echo "$out5" | grep -qF "$SIG_KEY_HEX"; then echo "FAIL: the retired shared key was baked"; exit 1; fi

# --- a one-time pair code is baked into the installer (calvin-0xns) ---------
PAIR_CODE="clv_pair_$(printf 'c%.0s' {1..22})"
parse_args --backend-url http://h:8000 --boot-dir /tmp --pair-code "$PAIR_CODE"
out5="$(emit_firstrun)"
echo "$out5" | grep -qF "PAIR_CODE='$PAIR_CODE'" \
    || { echo "FAIL: pair code not baked into the installer"; exit 1; }
if echo "$out5" | grep -qF '__PAIR_CODE__'; then
    echo "FAIL: the pair placeholder survived a baked code"; exit 1; fi
# The code lives on the world-readable FAT partition only until boot 1 removes
# the script it is embedded in (review m6).
echo "$out5" | grep -qF 'rm -f /boot/firmware/firstrun.sh' \
    || { echo "FAIL: firstrun.sh with a pair code does not delete itself"; exit 1; }

echo "PASS"
