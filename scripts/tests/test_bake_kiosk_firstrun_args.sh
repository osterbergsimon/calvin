#!/usr/bin/env bash
# Verifies bake-kiosk-firstrun.sh argument validation.
set -euo pipefail

# shellcheck source=../bake-kiosk-firstrun.sh
source "$(dirname "$0")/../bake-kiosk-firstrun.sh" --source-only 2>/dev/null || true

tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
touch "$tmp/cmdline.txt"   # make it look like a boot partition

# Valid: backend url + boot dir.
( parse_args --backend-url http://h.local:8000 --boot-dir "$tmp"; validate_args ) \
    || { echo "FAIL: valid args rejected"; exit 1; }

# Missing backend url => reject.
if ( parse_args --boot-dir "$tmp"; validate_args ) 2>/dev/null; then
    echo "FAIL: missing backend-url accepted"; exit 1; fi

# Malformed backend url => reject.
if ( parse_args --backend-url ftp://x --boot-dir "$tmp"; validate_args ) 2>/dev/null; then
    echo "FAIL: bad scheme accepted"; exit 1; fi

# Boot dir without cmdline.txt => reject.
if ( parse_args --backend-url http://h:8000 --boot-dir "$tmp/nope"; validate_args ) 2>/dev/null; then
    echo "FAIL: non-boot dir accepted"; exit 1; fi

# Wifi ssid without country => reject.
if ( parse_args --backend-url http://h:8000 --boot-dir "$tmp" --wifi-ssid Net; validate_args ) 2>/dev/null; then
    echo "FAIL: wifi without country accepted"; exit 1; fi

# --flag=value form is accepted too.
( parse_args --backend-url=http://h:8000 --boot-dir="$tmp"; validate_args ) \
    || { echo "FAIL: --flag=value form rejected"; exit 1; }

# Malformed key fingerprint => reject at bake time, not on the Pi.
if ( parse_args --backend-url http://h:8000 --boot-dir "$tmp" --key-fingerprint nothex; validate_args ) 2>/dev/null; then
    echo "FAIL: malformed key fingerprint accepted"; exit 1; fi
( parse_args --backend-url http://h:8000 --boot-dir "$tmp" --key-fingerprint 0123-4567-89ab-cdef-0123-4567-89AB-CDEF; validate_args ) \
    || { echo "FAIL: well-formed key fingerprint rejected"; exit 1; }
# The retired shared-key flags are ignored with a note, not an error.
( parse_args --backend-url http://h:8000 --boot-dir "$tmp" --signing-key abc --signing-key-file=/nonexistent; validate_args ) 2>/dev/null \
    || { echo "FAIL: retired --signing-key flags rejected"; exit 1; }

# The GitHub source flags are gone: everything now comes from the Calvin server.
if ( parse_args --backend-url http://h:8000 --boot-dir "$tmp" --git-branch develop ) 2>/dev/null; then
    echo "FAIL: retired --git-branch still accepted"; exit 1; fi

# A one-time pair code is accepted in either form and refused when malformed.
PAIR_CODE="clv_pair_$(printf 'c%.0s' {1..22})"
( parse_args --backend-url http://h:8000 --boot-dir "$tmp" --pair-code "$PAIR_CODE"; validate_args ) \
    || { echo "FAIL: valid --pair-code rejected"; exit 1; }
( parse_args --backend-url=http://h:8000 --boot-dir="$tmp" --pair-code="$PAIR_CODE"; validate_args ) \
    || { echo "FAIL: --pair-code=value form rejected"; exit 1; }
if ( parse_args --backend-url http://h:8000 --boot-dir "$tmp" --pair-code 'clv_pair_short'; validate_args ) 2>/dev/null; then
    echo "FAIL: malformed --pair-code accepted"; exit 1; fi

# The whole string is checked: a multi-line value is refused, never embedded in
# PAIR_CODE='...' of the generated installer (review m5).
MULTILINE=$'x\n'"clv_pair_$(printf 'c%.0s' {1..22})"
if ( parse_args --backend-url http://h:8000 --boot-dir "$tmp" --pair-code "$MULTILINE"; validate_args ) 2>/dev/null; then
    echo "FAIL: multi-line --pair-code accepted"; exit 1; fi

echo "PASS"
