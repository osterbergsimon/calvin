#!/usr/bin/env bash
# Calvin — bake a first-boot bundle onto a freshly-flashed Raspberry Pi card.
#
# Writes firstrun.sh + a cmdline.txt hook onto the card's boot partition so the
# Pi self-provisions into a Calvin kiosk on first boot: no SSH, no per-Pi typing.
# The kiosk installer (deploy/kiosk-agent/install-kiosk.sh) is baked onto the card;
# on boot 2 it pulls everything else from the Calvin server — nothing from GitHub.
# Flash a CLEAN Raspberry Pi OS Bookworm image (do NOT use Imager's OS
# customization — it writes its own firstrun.sh and would collide).
set -euo pipefail

_CALVIN_SOURCE_ONLY=0
for _arg in "$@"; do
    [ "$_arg" = "--source-only" ] && _CALVIN_SOURCE_ONLY=1
done

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

BACKEND_URL=""; WIFI_SSID=""; WIFI_PSK=""; WIFI_COUNTRY=""
HOSTNAME_ARG=""; SSH_PUBKEY_FILE=""; BOOT_DIR=""; KEY_FINGERPRINT=""
PAIR_CODE=""
ADMIN_USER="calvin-admin"

usage() {
    cat <<EOF
Usage: bake-kiosk-firstrun.sh --backend-url <URL> --boot-dir <PATH> [options]

Required:
  --backend-url <URL>   Calvin backend, e.g. http://homeserver.local:8000
  --boot-dir <PATH>     Mount point of the flashed card's boot partition
                        (contains cmdline.txt), e.g. /media/\$USER/bootfs

Options:
  --hostname <NAME>     Kiosk hostname (e.g. kitchen)
  --wifi-ssid <SSID>    Wifi network name (requires --wifi-country)
  --wifi-psk <PSK>      Wifi passphrase
  --wifi-country <CC>   Wifi regulatory domain, e.g. SE (required with wifi)
  --ssh-pubkey <FILE>   Public key for SSH recovery access. Installed for the
                        admin user (passwordless sudo, key-only login), not
                        for calvin. Without it the kiosk has no admin login.
  --admin-user <NAME>   Name of that admin user (default: calvin-admin)
  --key-fingerprint <FP>
                        Fingerprint of the server's update key, as shown in
                        Settings > Screens > Add a screen. The card then
                        installs only from a server with that key.
  --pair-code <CODE>    One-time code from Settings > Screens > Add a screen,
                        baked into the installer for this card's first boot.
EOF
}

parse_args() {
    # Reset flag-driven globals so repeated calls (and tests) don't accumulate.
    BACKEND_URL=""; WIFI_SSID=""; WIFI_PSK=""; WIFI_COUNTRY=""
    HOSTNAME_ARG=""; SSH_PUBKEY_FILE=""; BOOT_DIR=""; KEY_FINGERPRINT=""
    PAIR_CODE=""
    ADMIN_USER="calvin-admin"
    while [ "$#" -gt 0 ]; do
        case "$1" in
            --backend-url) BACKEND_URL="${2:-}"; shift 2 ;;
            --backend-url=*) BACKEND_URL="${1#*=}"; shift ;;
            --boot-dir) BOOT_DIR="${2:-}"; shift 2 ;;
            --boot-dir=*) BOOT_DIR="${1#*=}"; shift ;;
            --hostname) HOSTNAME_ARG="${2:-}"; shift 2 ;;
            --hostname=*) HOSTNAME_ARG="${1#*=}"; shift ;;
            --wifi-ssid) WIFI_SSID="${2:-}"; shift 2 ;;
            --wifi-ssid=*) WIFI_SSID="${1#*=}"; shift ;;
            --wifi-psk) WIFI_PSK="${2:-}"; shift 2 ;;
            --wifi-psk=*) WIFI_PSK="${1#*=}"; shift ;;
            --wifi-country) WIFI_COUNTRY="${2:-}"; shift 2 ;;
            --wifi-country=*) WIFI_COUNTRY="${1#*=}"; shift ;;
            --ssh-pubkey) SSH_PUBKEY_FILE="${2:-}"; shift 2 ;;
            --ssh-pubkey=*) SSH_PUBKEY_FILE="${1#*=}"; shift ;;
            --admin-user) ADMIN_USER="${2:-}"; shift 2 ;;
            --admin-user=*) ADMIN_USER="${1#*=}"; shift ;;
            --key-fingerprint) KEY_FINGERPRINT="${2:-}"; shift 2 ;;
            --key-fingerprint=*) KEY_FINGERPRINT="${1#*=}"; shift ;;
            # Retired: the kiosk pins the server's public key; no shared key is baked.
            --signing-key|--signing-key-file)
                echo "Note: $1 is no longer used and was ignored; see --key-fingerprint" >&2; shift 2 ;;
            --signing-key=*|--signing-key-file=*)
                echo "Note: ${1%%=*} is no longer used and was ignored; see --key-fingerprint" >&2; shift ;;
            --pair-code) PAIR_CODE="${2:-}"; shift 2 ;;
            --pair-code=*) PAIR_CODE="${1#*=}"; shift ;;
            --source-only) shift ;;
            -h|--help) usage; exit 0 ;;
            *) echo "Unknown argument: $1" >&2; usage >&2; exit 1 ;;
        esac
    done
}

validate_args() {
    if [ -z "${BACKEND_URL}" ]; then
        echo "Error: --backend-url is required" >&2; return 1; fi
    if ! echo "${BACKEND_URL}" | grep -qE '^https?://'; then
        echo "Error: --backend-url must start with http:// or https:// (got: ${BACKEND_URL})" >&2; return 1; fi
    if [ -z "${BOOT_DIR}" ]; then
        echo "Error: --boot-dir is required" >&2; return 1; fi
    if [ ! -f "${BOOT_DIR}/cmdline.txt" ]; then
        echo "Error: --boot-dir does not look like a boot partition (no cmdline.txt): ${BOOT_DIR}" >&2; return 1; fi
    if [ -n "${WIFI_SSID}" ] && [ -z "${WIFI_COUNTRY}" ]; then
        echo "Error: --wifi-country is required when --wifi-ssid is set" >&2; return 1; fi
    if [ -n "${SSH_PUBKEY_FILE}" ] && grep -q "'" "${SSH_PUBKEY_FILE}"; then
        echo "Error: --ssh-pubkey file must not contain a single quote (edit its comment)" >&2; return 1; fi
    if ! printf '%s' "${ADMIN_USER}" | grep -qE '^[a-z_][a-z0-9_-]{0,31}$' \
        || [ "${ADMIN_USER}" = calvin ] || [ "${ADMIN_USER}" = root ]; then
        echo "Error: --admin-user must be a lowercase user name other than calvin or root (got: ${ADMIN_USER})" >&2; return 1; fi
    if [ -n "${KEY_FINGERPRINT}" ] && ! [[ "${KEY_FINGERPRINT}" =~ ^[0-9a-fA-F]{4}(-[0-9a-fA-F]{4}){7}$ ]]; then
        echo "Error: --key-fingerprint must look like xxxx-xxxx-xxxx-xxxx-xxxx-xxxx-xxxx-xxxx (copy it from Settings > Screens > Add a screen)" >&2; return 1; fi
    if [ -n "${PAIR_CODE}" ] && ! [[ "${PAIR_CODE}" =~ ^clv_pair_[A-Za-z0-9_-]{22,64}$ ]]; then
        echo "Error: --pair-code is not a Calvin one-time install code" >&2; return 1; fi
    return 0
}

emit_firstrun() {
    local installer_src wrapper_src unit_src
    installer_src="$(cat "${REPO_ROOT}/deploy/kiosk-agent/install-kiosk.sh")"
    if [ -n "${PAIR_CODE}" ]; then
        # Validated above, so a plain substitution cannot break the embedded
        # single-quoted assignment. The card falls back to a code when it is stale.
        installer_src="${installer_src//__PAIR_CODE__/$PAIR_CODE}"
    fi
    if [ -n "${KEY_FINGERPRINT}" ]; then
        # Validated above (hex and dashes only), so the same holds here.
        installer_src="${installer_src//__KEY_FINGERPRINT__/$KEY_FINGERPRINT}"
    fi
    wrapper_src="$(cat "${REPO_ROOT}/deploy/kiosk-agent/calvin-kiosk-firstboot.sh")"
    unit_src="$(cat "${REPO_ROOT}/deploy/systemd/calvin-kiosk-firstboot.service")"

    local pubkey=""
    [ -n "${SSH_PUBKEY_FILE}" ] && pubkey="$(cat "${SSH_PUBKEY_FILE}")"

    cat <<'FIRSTRUN_EOF'
#!/bin/bash
# Calvin kiosk first-boot (boot 1, offline). Generated by bake-kiosk-firstrun.sh.
# Stages host/wifi/ssh + seeds config, enables the boot-2 provisioning service,
# then removes its own cmdline hook and reboots.
set -euo pipefail
BOOT_CMDLINE=/boot/firmware/cmdline.txt
ENV_FILE=/etc/default/calvin-kiosk
HOME_ROOT=/home
SUDOERS_DIR=/etc/sudoers.d
SSHD_CONF_DIR=/etc/ssh/sshd_config.d
FIRSTRUN_EOF

    # --- baked values: printf '%q' produces bash-safe assignments that survive
    #     single-quotes, double-quotes, $, \, spaces, and other shell metacharacters
    #     in WPA passphrases, SSIDs, etc.  The generated firstrun starts with
    #     #!/bin/bash so %q output is always safe to source there.
    emit_var() { printf '%s=%q\n' "$1" "$2"; }
    emit_var CALVIN_HOSTNAME "${HOSTNAME_ARG}"
    emit_var WIFI_SSID       "${WIFI_SSID}"
    emit_var WIFI_PSK        "${WIFI_PSK}"
    emit_var WIFI_COUNTRY    "${WIFI_COUNTRY}"
    emit_var BACKEND_URL     "${BACKEND_URL}"
    emit_var SSH_PUBKEY      "${pubkey}"
    emit_var ADMIN_USER      "${ADMIN_USER}"

    cat <<'FIRSTRUN_EOF'

# 1. Hostname.
if [ -n "${CALVIN_HOSTNAME}" ]; then
    echo "${CALVIN_HOSTNAME}" > /etc/hostname
    sed -i "s/^127.0.1.1.*/127.0.1.1\t${CALVIN_HOSTNAME}/" /etc/hosts || true
fi

# 2. Wifi (NetworkManager keyfile), only if an SSID was baked.
if [ -n "${WIFI_SSID}" ]; then
    command -v raspi-config >/dev/null 2>&1 && raspi-config nonint do_wifi_country "${WIFI_COUNTRY}" || true
    conn=/etc/NetworkManager/system-connections/CalvinKiosk.nmconnection
    mkdir -p /etc/NetworkManager/system-connections
    cat > "${conn}" <<NMEOF
[connection]
id=CalvinKiosk
type=wifi
autoconnect=true
[wifi]
mode=infrastructure
ssid=${WIFI_SSID}
[wifi-security]
key-mgmt=wpa-psk
psk=${WIFI_PSK}
[ipv4]
method=auto
[ipv6]
method=auto
NMEOF
    chmod 600 "${conn}"
fi

# 3. SSH on for recovery.
systemctl enable ssh >/dev/null 2>&1 || true

# 3b. Recovery admin: the baked key gets a sudo-capable user (key-only login,
#     passwordless sudo, as RPi OS's own default user had). calvin runs Chromium
#     and gets neither. Without a key nobody could log in, so no user then.
if [ -n "${SSH_PUBKEY}" ]; then
    id "${ADMIN_USER}" >/dev/null 2>&1 || useradd -m -s /bin/bash -G sudo "${ADMIN_USER}"
    usermod -aG sudo "${ADMIN_USER}" || true
    passwd -l "${ADMIN_USER}" >/dev/null 2>&1 || true
    install -d -m 700 "${HOME_ROOT}/${ADMIN_USER}/.ssh"
    printf '%s\n' "${SSH_PUBKEY}" > "${HOME_ROOT}/${ADMIN_USER}/.ssh/authorized_keys"
    chmod 600 "${HOME_ROOT}/${ADMIN_USER}/.ssh/authorized_keys"
    chown -R "${ADMIN_USER}:${ADMIN_USER}" "${HOME_ROOT}/${ADMIN_USER}/.ssh"
    # Name without a dot: sudo's #includedir skips such files, so the .tmp is inert.
    printf '%s ALL=(ALL) NOPASSWD: ALL\n' "${ADMIN_USER}" > "${SUDOERS_DIR}/010_calvin-admin.tmp"
    chmod 0440 "${SUDOERS_DIR}/010_calvin-admin.tmp"
    if visudo -c -q -f "${SUDOERS_DIR}/010_calvin-admin.tmp" >/dev/null 2>&1; then
        mv "${SUDOERS_DIR}/010_calvin-admin.tmp" "${SUDOERS_DIR}/010_calvin-admin"
    else
        rm -f "${SUDOERS_DIR}/010_calvin-admin.tmp"
    fi
fi
# 3c. No interactive first-user wizard on boot 2 (Imager customization is not
#     used, so userconfig would grab tty1 and wait for a keyboard).
systemctl disable userconfig.service >/dev/null 2>&1 || true
rm -f "${SSHD_CONF_DIR}/rename_user.conf"

# 4. Seed /etc/default/calvin-kiosk for the boot-2 provisioning service.
touch "${ENV_FILE}"; chmod 644 "${ENV_FILE}"
echo "CALVIN_BACKEND_URL=${BACKEND_URL}" > "${ENV_FILE}"

# 5. Install the kiosk installer, the boot-2 wrapper and its oneshot service.
cat > /usr/local/bin/calvin-kiosk-install.sh <<'INSTALLER_EOF'
FIRSTRUN_EOF

    printf '%s\n' "${installer_src}"
    cat <<'FIRSTRUN_EOF'
INSTALLER_EOF
chmod 755 /usr/local/bin/calvin-kiosk-install.sh

cat > /usr/local/bin/calvin-kiosk-firstboot.sh <<'WRAPPER_EOF'
FIRSTRUN_EOF

    printf '%s\n' "${wrapper_src}"
    cat <<'FIRSTRUN_EOF'
WRAPPER_EOF
chmod 755 /usr/local/bin/calvin-kiosk-firstboot.sh

cat > /etc/systemd/system/calvin-kiosk-firstboot.service <<'UNIT_EOF'
FIRSTRUN_EOF

    printf '%s\n' "${unit_src}"
    cat <<'FIRSTRUN_EOF'
UNIT_EOF
systemctl enable calvin-kiosk-firstboot.service >/dev/null 2>&1 || true

# 6. Remove our own first-boot hook so this never runs again, delete this file
#    (it holds the wifi PSK on the world-readable FAT partition;
#    bash keeps the open file readable), then reboot.
sed -i 's| systemd.run=[^ ]*||g; s| systemd.run_success_action=[^ ]*||g; s| systemd.unit=[^ ]*||g' "${BOOT_CMDLINE}" || true
rm -f /boot/firmware/firstrun.sh
reboot
FIRSTRUN_EOF
}

CMDLINE_HOOK='systemd.run=/boot/firmware/firstrun.sh systemd.run_success_action=reboot systemd.unit=kernel-command-line.target'

append_cmdline_hook() {
    local cmdline="$1"
    if grep -q 'systemd.run=/boot/firmware/firstrun.sh' "${cmdline}"; then
        return 0
    fi
    # cmdline.txt must remain a single line: strip the trailing newline,
    # append the hook, restore one newline.
    local content
    content="$(tr -d '\n' < "${cmdline}")"
    printf '%s %s\n' "${content}" "${CMDLINE_HOOK}" > "${cmdline}"
}

main() {
    parse_args "$@"
    validate_args
    emit_firstrun > "${BOOT_DIR}/firstrun.sh"
    chmod 755 "${BOOT_DIR}/firstrun.sh"
    append_cmdline_hook "${BOOT_DIR}/cmdline.txt"
    echo "Baked kiosk firstrun into ${BOOT_DIR}."
    echo "Backend: ${BACKEND_URL}"
    [ -n "${HOSTNAME_ARG}" ] && echo "Hostname: ${HOSTNAME_ARG}"
    if [ -n "${SSH_PUBKEY_FILE}" ]; then
        echo "Recovery: ssh ${ADMIN_USER}@<kiosk> (passwordless sudo)"
    else
        echo "Note: no --ssh-pubkey, so the kiosk has no admin login for recovery."
    fi
    echo "Eject the card, boot the Pi, and wait — it self-provisions (2 reboots)."
}

# Sourced for testing: stop before running main.
[ "${_CALVIN_SOURCE_ONLY}" = "1" ] && return 0 2>/dev/null || true

main "$@"
