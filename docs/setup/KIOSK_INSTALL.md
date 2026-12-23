# Install a kiosk Pi: fresh SD card to Calvin on screen

This is the short path for **Mode B**: the Calvin server runs elsewhere (Unraid, or any
Docker host), and the Raspberry Pi is only a display. See
[DEPLOYMENT_TOPOLOGIES.md](DEPLOYMENT_TOPOLOGIES.md) for the background.

Your Calvin server hands out everything the Pi needs. You don't need a repo checkout on
the Pi, and nothing comes from GitHub, so the kiosk always matches the server's version.

## Supported hardware and OS

| | Supported | Notes |
|---|---|---|
| **Pi model** | Raspberry Pi 5, Pi 4 (2 GB+), Pi 400 | Recommended. cog (WPE WebKit) by default. |
| | Pi 3B / 3B+ | Supported. cog by default; verified end to end on a 3B+ (2026-10-31). |
| | Pi Zero 2 W | Uses cog (WPE WebKit) by default; still unmeasured on 512 MB, so not recommended yet. |
| | Older Pis (Pi 1/2, Zero) | Not supported (too little RAM for the dashboard). |
| **OS** | **Raspberry Pi OS Lite (64-bit), Trixie** (Debian 13) | Verified with cog on a Pi 3B+ and a Pi 400 (boot/reboot, rotation, screen off/on, real sites, 60 min soak; 2026-10-31). |
| | Raspberry Pi OS Lite (64-bit), Bookworm (Debian 12) | Should work; 64-bit is preferred. |
| | Raspberry Pi OS Lite 32-bit, Bookworm | Should work; 64-bit is preferred. |
| | Raspberry Pi OS **Desktop** | Not supported: Calvin starts its own X session on tty1, which conflicts with the desktop. |

You need a reachable Calvin server. Check from any machine on the LAN with
`curl http://<server>:8000/api/health`. Use a stable hostname or IP for the server,
such as a DHCP reservation or `tower.local`.

## Step 0: note the server key's fingerprint

The server signs the kiosk software it serves with a key of its own, and every kiosk
keeps the server's **public** key and installs nothing that key did not sign. That
covers the setup scripts, the kiosk agent, and every later update. There is no secret
to copy to the Pi, and no unsigned mode.

The key has a fingerprint, eight groups of four characters such as
`a1b2-c3d4-e5f6-0718-293a-4b5c-6d7e-8f90`. You find it:

- in **Settings → Screens → Add a screen**, under the install command;
- on the server: `python -m app.services.kiosk_signing show`. In a container:
  `docker exec <container> python -m app.services.kiosk_signing show`, where the
  container is `calvin` with Docker compose and `Calvin` (capital C) with the Unraid
  template.

The installer prints the fingerprint of the key it is about to trust. With a terminal it
then waits: press Enter to go on, or Ctrl+C to stop. **A different fingerprint is a
reason to stop**: check the address in the command. **The same fingerprint is a proof
only if you got the installer itself in a way you trust.** The quick piped form below
trusts the network for that one download, so there a match proves nothing. The two forms
that do check the first install are the SSH form with `--key-fingerprint` (Option A) and
a card baked with `--key-fingerprint` (Option B).

## Option A: install over SSH on a running Pi

1. **Flash.** In Raspberry Pi Imager, pick **Raspberry Pi OS Lite (64-bit)**. Using
   Imager's OS customisation is fine here: set a hostname (e.g. `kitchen`), a user,
   Wi-Fi, and **enable SSH**. Boot the Pi.
2. **Install**, using one of these two ways:

   **Quick.** On the Pi, run the command from **Settings → Screens → Add a screen**.
   It carries a one-time code, so the screen is paired the moment it first reaches
   Calvin (see [Pairing a screen](#pairing-a-screen)). Without the code it is:

   ```bash
   curl -fsSL http://tower:8000/api/kiosks/install.sh | sudo bash
   ```

   The installer starts by printing `server key fingerprint: …` and waits. If Settings
   (Step 0) shows another one, press Ctrl+C. From this first install on, the Pi only
   accepts what that key signed. The first install itself trusts the network for this
   one download, and a matching fingerprint does not change that. Use the next form if
   you want it checked.

   Without a terminal (a script, a first-boot card) the installer does not wait. Add
   `-s -- --unattended` to skip the question on purpose.

   **Checked before anything runs.** Copy the installer from the server over SSH and
   give it the fingerprint from Settings. It then refuses any server whose key is not
   that one, before it downloads or runs anything else, and asks nothing:

   ```bash
   SERVER=tower PI=<user>@kitchen.local
   ssh root@$SERVER docker exec Calvin cat /app/kiosk-bundle/deploy/kiosk-agent/install-kiosk.sh \
     | ssh $PI 'cat > install-kiosk.sh'
   ssh -t $PI "sudo bash install-kiosk.sh --backend-url http://$SERVER:8000 \
     --key-fingerprint a1b2-c3d4-e5f6-0718-293a-4b5c-6d7e-8f90"
   ```

   `Calvin` is the Unraid template's container name; with Docker compose it is
   `calvin`. You can also copy `deploy/kiosk-agent/install-kiosk.sh` from a Calvin
   checkout. The key is saved in `/etc/calvin-kiosk/server-key` (it is public; the
   file is root-owned so only root can change which server the Pi trusts).

   Either way, the install takes a few minutes, mostly package installs, and the Pi
   then reboots.
3. **Done.** After the reboot the Pi starts the kiosk browser (cog by default) on the dashboard.
   Within a minute it appears in **Settings → Screens** on the server.

The quick form bakes in the URL the server saw the request on. Behind a reverse proxy
that can be an internal or `http://` address. If the Pi should use a different URL, add
`-s -- --backend-url http://<server>:8000`.

## Option B: bake the SD card (no SSH, no typing on the Pi)

Use this for several Pis, or for a Pi you hand to someone else. You need a Calvin
checkout on your workstation (Linux/macOS) at the release you run on the server
(a `vX.Y.Z` tag; `develop` is fine for testing).

1. Flash **Raspberry Pi OS Lite (64-bit)** with Imager and **do not** use Imager's OS
   customisation (it writes a competing first-boot hook).
2. Re-insert the card and bake, with the fingerprint from Settings (Step 0):

   ```bash
   sudo bash scripts/bake-kiosk-firstrun.sh \
     --backend-url http://tower:8000 \
     --boot-dir /media/$USER/bootfs \
     --hostname kitchen \
     --wifi-ssid HomeNet --wifi-psk 's3cret' --wifi-country SE \
     --ssh-pubkey ~/.ssh/id_ed25519.pub \
     --key-fingerprint a1b2-c3d4-e5f6-0718-293a-4b5c-6d7e-8f90
   ```

   With `--key-fingerprint` the card installs only from a server with that key, so
   the whole first install is checked. Without it the card trusts the first server
   that answers at the address and pins its key.

   Omit `--wifi-*` on Ethernet. `--ssh-pubkey` is optional and gives you recovery
   access as `calvin-admin` (key-only, passwordless sudo; `--admin-user` renames it).
3. Put the card in the Pi and power on. It reboots twice by itself and comes up on the
   dashboard. Boot 1 applies the hostname, Wi-Fi and SSH. Boot 2 waits for the server,
   then installs, showing its progress on the screen. Boot 3 is the kiosk.

Details and troubleshooting: [KIOSK_PROVISIONING.md](KIOSK_PROVISIONING.md).

## Pin a release

A kiosk installs the software its **server** serves, so the way to pin a kiosk
to a release is to run the server on that release (see
[SETUP_SCRIPTS.md](SETUP_SCRIPTS.md#installing-a-release-versus-develop)). The
Pi then matches the backend exactly, and **Settings → Screens → Update** moves
with the server.

The install scripts themselves also accept a release tag, which is what you
want when the card is baked from a checkout or `setup-kiosk.sh` is fetched
directly:

```bash
# Kiosk-only install from a release tag (the fallback common script is
# fetched from the same tag)
curl -fsSL https://raw.githubusercontent.com/osterbergsimon/calvin/v0.1.0/scripts/setup-kiosk.sh \
  | sudo GIT_BRANCH=v0.1.0 bash -s -- --backend-url http://tower:8000

# Bake a card from a release checkout
git clone --branch v0.1.0 https://github.com/osterbergsimon/calvin.git
cd calvin
sudo bash scripts/bake-kiosk-firstrun.sh --backend-url http://tower:8000 ...
```

`GIT_BRANCH=v0.1.0` pins the scripts and the checkout the server side uses; it
never selects an image for the Pi (a kiosk runs a browser, not Calvin). The
server container's image tag (`CALVIN_IMAGE_TAG`) is the version that matters,
and `setup.sh` sets it from the same tag.

## Pairing a screen

Every screen can prove which screen it is. Its display agent makes a secret the first
time it runs, and sends it with each check-in. The secret becomes valid when someone
signed in to Settings types the short code the screen shows. Until then the screen
still shows the dashboard.

**A new screen.** Open **Settings → Screens → Add a screen**. The Raspberry Pi card
mints a one-time code and puts it in the install command. Run that command (or bake it
into the card). The code works once, for 30 minutes; **New code** makes another. If the
code has expired by the time the Pi boots, the install still works and the screen falls
back to showing a code of its own.

Opening **Add a screen** again also makes a new code. The server keeps only the five newest,
so a command you copied a while ago can stop working if several newer codes have been made.
If that happens, the install still works, and the screen shows a code to type in
**Pair a screen**.

**A screen that is already installed.** After an update makes pairing available, the
screen shows **Pair this screen** and a code such as `K7Q-4MD` along its bottom edge,
over the dashboard. In **Settings → Screens**, type the code under **Pair a screen**.
Case and the dash do not matter. Settings names the screen it paired, and the strip
disappears from the wall within about ten seconds. Nothing is hidden or covered while
the code is there.

**Only paired screens.** This switch is off by default. With it off, screens that are
not paired keep working as they did before; a paired screen is protected at once.
With it on, an unpaired screen still shows the dashboard but cannot report in or follow
home automation, so Settings is the place to pair it. Turning the switch on while a
recently seen screen is unpaired asks first and names those screens.

**Pair again, or replace a screen.** Type a new code for a screen that is already
paired and the new pairing replaces the old one; Settings says the old pairing no
longer works. **Unpair** on a screen's page makes the screen show a new code and stop
reporting in until it is paired again.

**Rotating a screen's secret.** Do this if the secret may have been seen, for example
in a log. With the screen switched on:

1. In **Settings → Screens**, open the screen and choose **Unpair**. The server stops
   accepting the old secret at once.
2. Within a minute the Pi replaces its own secret, restarts the browser and shows a new
   code. Nothing needs to be run on the Pi.
3. Type that code under **Pair a screen**.

Kiosks updated from a version that logged the secret (the browser's start URL in
`journalctl -u calvin-cog`) should be rotated once, after the update. The old lines stay
in the journal but hold a secret that no longer works. To drop them anyway, this removes
the Pi's **whole** journal history: `sudo journalctl --rotate && sudo journalctl
--vacuum-time=1s`.

**A stolen screen.** **Unpair** it at once: the server stops accepting its secret
immediately, and the screen shows a new code within a minute. If it is not coming back,
**Remove** it as well. Removing records its id, so an
older backup restores it unpaired even if that backup still carried its pairing.

**Reinstalling or swapping the card.** Reinstalling keeps `/var/lib/calvin/agent`, and
with it the screen's secret and id: the screen stays paired. A new SD card on a
different Pi is a new screen with a new id and no secret, so it appears unpaired and
shows a code.

**How many screens, and for how long.** A screen that reaches Calvin is listed in
**Settings → Screens** by itself, within these limits:

- At most 60 screens that were never paired, and at most 30 new ones an hour from one
  network address (an IPv6 network counts as one address). A screen over a limit still
  shows the dashboard, with the household's settings, but it is not in the list and
  cannot have settings of its own. Pair it with the code it shows, which works at either
  limit, or remove screens you no longer use. After the hourly limit you can also just wait: the screen is added by
  itself if fewer than 60 are listed. Signing in on an unlisted screen ends by its idle
  limit, not when the screen goes to sleep.
- A screen that was never paired, that nobody gave a name or any setting, and that has
  not been seen for 30 days is dropped from the list. **Hide controls** alone does not
  keep it, nor does a control that is set as in the household. It is listed again when it
  is switched on, if there is room.
- A new Pi that takes over the id of an unpaired screen, or a screen whose id another
  computer used first, counts as that screen within about six minutes. Until then it shows the dashboard, but its status in Settings stands still.
  This keeps computers from being mixed up by accident. It does not stop someone who
  imitates a screen; pairing does.

**What optional mode leaves open.** An unpaired screen can be imitated by another
device on the same network: it can report status for that screen and read its presence
fields. Pairing closes that for each screen, and **Only paired screens** closes it for all of them. Two smaller
things stay true:

- A caller on the local network can start pairings for a screen id and hold its three
  pending slots for a while. The screen's own code still appears once a slot is free,
  and only someone signed in to Settings can approve one, but approval can be delayed.
- Until the screen's browser has swapped its start-URL secret for its cookie, the
  secret sits in the browser's start URL. On that Pi it can be read from the local
  DevTools port while the browser starts, and it is kept in the kiosk browser
  profile's history. The browser removes `#pair=` from its address before its first
  request, but its navigation timing entry still holds the start URL; a script running
  on one of Calvin's own pages (for example a web-component plugin, which only an
  admin installs) could read it. Such a script could already act as the screen
  through its cookie, so this adds no new access. It speaks for that screen only.

Finally, `GET /api/kiosks/{id}/display-check` is still a public read and its run id is
not a protection on its own. What protects a display-check report on a paired or
required-mode screen is the screen's own secret.

## What the install does

```text
Pi                                         Calvin server
──                                         ─────────────
install-kiosk.sh (over SSH, piped  ◀──── GET /api/kiosks/install.sh  (server URL baked in)
  from the server, or on the card)
  ├─ print the server key's fingerprint (key baked in, or GET /api/kiosks/agent/signing-key)
  │    and, with a terminal, wait for Enter
  ├─ fetch manifest, verify signature ◀─── GET /api/kiosks/agent/manifest (signed)
  ├─ save key → /etc/calvin-kiosk/server-key
  ├─ fetch setup scripts, check sha  ◀──── GET /api/kiosks/installer/setup-{kiosk,common}.sh
  ├─ fetch the updater, check sha    ◀──── GET /api/kiosks/agent/files/update-kiosk.sh
  └─ setup-kiosk.sh
       ├─ apt: cog (WPE WebKit) + the X11/Chromium fallback packages, sudo
       │       (+ labwc, wlr-randr, wlopm on the opt-in Wayland stack)
       ├─ /etc/default/calvin-kiosk (server URL, kiosk id, hostname,
       │                            display stack; other keys kept)
       └─ update-kiosk.sh --bootstrap ◀─── GET /api/kiosks/agent/files/*  (verified)
            └─ display agent + calvin-cog (or calvin-x / calvin-wayland) + calvin-display-agent units
reboot → cog shows Calvin; the agent polls /api/kiosks/<id>/config → listed in Settings → Screens
```

**Trust boundary:** every file after the installer is verified against the server's
signature: the setup scripts, the updater, the kiosk agent, and every later update. A
kiosk never installs from an unsigned manifest. What the signature cannot cover is the
installer script itself on the very first install: the quick `curl | bash` form trusts
the network for that one download. A fingerprint that differs from the one in Settings
is a reason to stop; a matching one is no proof in that form. The SSH form with `--key-fingerprint` (Option A) and a card baked with
`--key-fingerprint` (Option B) take the installer from a channel you already trust and
check the server's key before anything else runs.

### Kiosks installed before keys were pinned

Nothing to do on the kiosk. After the server is updated, the kiosk's next update
(**Settings → Screens → Update**) brings the new updater, which saves the server's key
during that same update and is strict from then on. If the kiosk had the older shared
key from a `--signing-key` install, that key vouches for the server's key first.
`sudo update-kiosk.sh --show-key` on the kiosk shows which key it trusts.

If that first update fails, the old updater stays and nothing changes on the screen.
Settings then says the screen couldn't check the new version. A kiosk does not try a
version that failed a second time, even when the cause has passed (a full or read-only
card, for example). Once the cause is gone, run `sudo update-kiosk.sh` or the install
command on the screen, or wait for the next version and press **Update**. Settings
offers a screen no **Update** to the version that failed there. A screen that still has
the older software cannot name that version: it keeps the button, which works only once
there is a newer version.

### Moving a kiosk to another server, or a server that lost its key

A kiosk refuses updates from a server whose key it does not trust. **Settings →
Screens** says so once the kiosk has reported its key; open the screen, and
**Software** says what to do. If you did reinstall or move the server, run the install command on the kiosk again
with `--replace-key`. If you did not, find out why the key changed before you do that.

```bash
curl -fsSL http://tower:8000/api/kiosks/install.sh | sudo bash -s -- --replace-key
```

Restoring a backup that includes the signing key avoids this
([Backup and restore](../configuration/BACKUP_RESTORE.md#kiosk-signing-key)). For a
planned key change see
[key rotation](KIOSK_PROVISIONING.md#key-rotation).

A kiosk whose own saved key is damaged or has gone missing also refuses updates. Run the
install command on it again; `--replace-key` is not needed for that.

### When the server cannot read its key

If `kiosk-update-signing.key` in the data directory is damaged (empty, cut short, or not
readable by the server), the server does not make a new one by itself, because every
kiosk would then refuse it. Until it is repaired, **Add a screen** says it couldn't get
the server's key, the install command fails, and no kiosk can be updated; the kiosks
keep working. The server log says `kiosk update signing key … is empty`,
`… is not 32 bytes` or similar at startup. Two ways out:

- **Restore the key** from a backup that includes it
  ([Backup and restore](../configuration/BACKUP_RESTORE.md#kiosk-signing-key)), or copy
  the file back from a copy of the data directory. Nothing is needed on the kiosks.
- **Start over with a new key**: delete the damaged file and restart the server, then run
  the install command with `--replace-key` on every kiosk.

## Pi 3 and GPU

Pi 3-class boards (Broadcom **VC4**, OpenGL ES 2.0 through Mesa) cannot run
Chromium's GPU path: the dashboard's renderer crashes within seconds with
**"Aw, Snap! error 11"** and the tab reloads forever. `--disable-gpu` makes the
same page load and stay up, so the installers add that flag on those boards — and
only there. Pi 4/5 have a working GPU path and keep it. This covers both
deployment shapes: the remote kiosk installer (`setup-kiosk.sh`) and the
all-in-one install (`setup.sh`). It only matters when a kiosk runs Chromium (the
X11/Wayland fallback); the cog default does not run Chromium at all.

| Board (`/proc/device-tree/model`) | `CALVIN_CHROMIUM_GPU=auto` (the default) |
|---|---|
| Raspberry Pi 3 / 3B / 3B+, Zero 2 W, Compute Module 3 | `--disable-gpu` |
| Raspberry Pi 4, Pi 5, Compute Module 4/5 | GPU path on, no extra flag |
| anything else (unknown board, no device tree) | GPU path on, no extra flag |

The flag lands in `CALVIN_CHROMIUM_DISPLAY_FLAGS` in
`/etc/default/calvin-kiosk-display`, which both kiosk units pass to Chromium
(`calvin-kiosk-remote.service` on a kiosk, `calvin-kiosk.service` on an
all-in-one install), so it applies to both stacks (Wayland keeps
`--ozone-platform=wayland` and the GPU flag follows it). The installer and an
update (a kiosk **Update** on a remote kiosk, `update-calvin.sh` on an all-in-one
install) recompute that line from the board instead of appending to it, so
re-running never duplicates it.

### Override it

Set `CALVIN_CHROMIUM_GPU` in the file the other kiosk settings live in:

```bash
sudo nano /etc/default/calvin-kiosk
# CALVIN_CHROMIUM_GPU=auto   # default: decide from the board
# CALVIN_CHROMIUM_GPU=on     # never add --disable-gpu
# CALVIN_CHROMIUM_GPU=off    # always add --disable-gpu
sudo systemctl restart calvin-kiosk-remote   # or calvin-kiosk on an all-in-one install
```

The installer and the updater read it on their next run; an exported
`CALVIN_CHROMIUM_GPU` at install time wins over the file. Use `off` on a board
that is not detected and still crashes, and `on` only to test a newer
Chromium/Mesa that may have fixed it. Narrower flags that keep compositing (for
example `--disable-gpu-rasterization`) are being measured on hardware in bead
`calvin-8by7`.

### Crash-page recovery

The GPU flag removes the common cause, but a renderer can still die (memory
pressure, an OOM kill). When only the renderer dies, Chromium's browser process
stays up, so the kiosk unit's `Restart=always` never fires and the screen keeps
showing "Aw, Snap!". Nothing inside that page can reload itself.

`calvin-display-agent.service` (already installed on every kiosk) therefore acts
as a watchdog: every 30 s it asks Chromium, over the Chrome DevTools Protocol on
`127.0.0.1:9222`, whether the dashboard page answers a trivial script. After
three consecutive failures it restarts the kiosk unit — the browser start-up
path the kiosk already has: a fresh browser, a fresh page, the same backend.
This covers the X11 and Wayland stacks (it talks to Chromium, not to X11 or
Wayland); on cog, recovery is cog's own `--webprocess-failure=restart`.

Chromium runs with its **own profile**, not the account's default one:
`--user-data-dir=/home/calvin/.config/calvin-kiosk-chromium`. That is required —
Chromium 136 and later (Raspberry Pi OS Trixie ships 156) ignore the debugging
port when it runs on the default profile, which would silently disable recovery.
The profile holds only Chromium state and its cache (the unit clears `Cache` and
`Code Cache` there at start-up); Calvin's own data comes from the server. FULL
(all-in-one) installs are covered too: `calvin-kiosk.service` passes the same
flags, and the same agent watches it.

It fails safe. If nothing that is Chromium answers on the port — recovery
disabled, an older unit file without the flag, or a Chromium that ignores it —
the agent logs `crash recovery is idle` once and restarts nothing: an
`unreachable` probe never triggers a restart. Once the endpoint answers as
Chromium, however, a page that probes dead counts as crashed **even if it was
never seen alive** (the renderer can die during the first load, leaving an empty
target list), and a probe or two of endpoint flapping does not discard that
evidence. Repeated restarts back off (300 s, 600 s, 900 s …) up to
`CALVIN_KIOSK_WATCHDOG_BACKOFF_MAX` (15 min by default), each restart after the
first is logged as a `crash loop`, and a healthy page resets that.

```bash
journalctl -u calvin-display-agent -f            # watchdog lines
curl -s http://127.0.0.1:9222/json/list          # what the agent probes
```

The debugging port is loopback-only (`--remote-debugging-address=127.0.0.1`) and
exists only for this probe. Settings live in `/etc/default/calvin-kiosk`:

| Setting | Default | Meaning |
|---|---|---|
| `CALVIN_KIOSK_WATCHDOG` | `1` | `0`/`off` turns recovery off (the browser is then left alone) |
| `CALVIN_KIOSK_CDP_PORT` | `9222` | loopback DevTools port; the unit and the agent must agree |
| `CALVIN_KIOSK_WATCHDOG_SECONDS` | `30` | seconds between probes (minimum 5) |
| `CALVIN_KIOSK_WATCHDOG_FAILURES` | `3` | consecutive failed probes before a restart |
| `CALVIN_KIOSK_WATCHDOG_COOLDOWN` | `300` | seconds before the first, and after a recovered, restart |
| `CALVIN_KIOSK_WATCHDOG_BACKOFF_MAX` | `900` | cap for the doubling wait between repeated restarts (15 min) |

`sudo systemctl restart calvin-display-agent` applies a change. Two guards keep
the watchdog out of the way: it never touches a unit that is not running (systemd
owns that case) or one that started less than two minutes ago.

## Display stack (cog default everywhere, Wayland opt-in)

A kiosk installs **cog** (WPE WebKit directly on DRM/KMS) by default on **every
board** — no X server, no compositor, no Chromium. This is the owner decision of
2026-10-31 after cog passed boot/reboot, rotation, screen off/on, real sites and a
60 minute soak on both a Pi 3B+ and a Pi 400 (cog ~67 MB + WPE ~273 MB, CPU ~94 %
idle). See [../research/2026-10-29-kiosk-cog.md](../research/2026-10-29-kiosk-cog.md).

**X11 + Chromium stays available as the fallback** for a site WPE cannot show
(native `<select>` dropdowns are the known one, see the limitations below);
**Wayland + labwc** is opt-in and still experimental. Both alternate stacks stay
installed, so switching is an installer re-run — **not** a re-flash. Your server
URL, kiosk id, hostname, pinned server key and display settings are kept.

Every board follows the same rule: a fresh install selects cog. An existing
kiosk keeps the stack recorded in `/etc/default/calvin-kiosk` — the default does
not silently migrate an X11 kiosk — and you switch it with an explicit
`--display-stack` (see [Switch an existing kiosk](#switch-an-existing-kiosk)).
FULL (all-in-one) installs (`scripts/setup.sh`, which also runs the server)
follow the same rule: a fresh install selects cog, `--display-stack` wins, and a
re-run keeps the recorded stack (an all-in-one Pi from before the setting
existed stays X11). Switch one with `sudo bash setup.sh --display-stack <stack>`.

### Choose Wayland on a fresh install (opt-in, experimental)

Wayland is a phase-1 pilot tracked in bead `calvin-8by7`; see the design notes in
[../research/2026-10-29-kiosk-wayland.md](../research/2026-10-29-kiosk-wayland.md).
It is not the default on any board.

Add `--display-stack wayland` to the installer:

```bash
curl -fsSL http://tower:8000/api/kiosks/install.sh \
  | sudo bash -s -- --display-stack wayland
```

With the SSH form from Option A, add the flag there:

```bash
ssh -t $PI "sudo bash install-kiosk.sh --backend-url http://$SERVER:8000 \
  --key-fingerprint a1b2-c3d4-e5f6-0718-293a-4b5c-6d7e-8f90 --display-stack wayland"
```

Wayland installs `labwc`, `wlr-randr`, `wlopm` and `wtype` **in addition to** the X11
packages, writes `~/.config/labwc/autostart` and `rc.xml`, and enables
`calvin-wayland.service` instead of `calvin-x.service`. Chromium runs with the same
kiosk flags plus `--ozone-platform=wayland`.

### cog (the default on every board)

A fresh install reads `/proc/device-tree/model` only for the Chromium GPU flags;
the stack itself is **cog on every board** — no flag needed. To be explicit, or
to move an existing kiosk, add `--display-stack cog`:

```bash
curl -fsSL http://tower:8000/api/kiosks/install.sh \
  | sudo bash -s -- --display-stack cog
```

It installs the `cog` package (WPE WebKit; Debian's `libwpewebkit-2.0-1` on
Trixie) **in addition to** the X11 packages, writes
`/etc/default/calvin-kiosk-display` and `/etc/default/calvin-kiosk-cog`, and
enables `calvin-cog.service` instead of `calvin-x.service` /
`calvin-wayland.service`. Chromium (`calvin-kiosk-remote.service`) is disabled on
this stack: there is no X or Wayland session for it, and it would fight cog for
the panel.

cog runs as the `calvin` user with `video`, `render` and `input` groups, on tty1
like `calvin-x.service` but **without** a PAM/logind session (`PAMName=login`
makes cog trap with SIGTRAP on the Pi 3B+). As the first DRM client it becomes
DRM master by opening `/dev/dri/card0`, and systemd gives the unit its own
`XDG_RUNTIME_DIR` (`/run/calvin-cog`). It is launched as:

```bash
cog --platform=drm \
    --platform-params=renderer=gles,rotation=N \
    --webprocess-failure=restart \
    "http://tower:8000/?kiosk=..."
```

- **Rotation** comes from the Screens display setting. The display agent maps
  Calvin's xrandr names to cog's counter-clockwise quarter turns:
  `normal` → `0`, `left` (90° CCW) → `1`, `inverted` → `2`, `right` → `3`.
  It persists the value in `/etc/default/calvin-kiosk-cog` and restarts
  `calvin-cog.service` when it changes (rotation is a cog startup property).
  The `renderer=gles` part is required: cog's default `modeset` renderer cannot
  rotate.
- **Faster page switching** (a per-screen setting, off by default): in
  Settings › Screens, pick the screen, then turn on **Faster page switching**
  under Display. Only an admin can change it, and it applies to that screen
  only (a browser that is not a known kiosk never uses it). It applies only to
  a screen the server knows by id (opened with `?kiosk=`); the server's own
  local display page, which opens without a kiosk id, does not use it. The
  dashboard then keeps every page mounted and shows only the active one, so a
  page switch does not rebuild the page; the pages that are not shown stay
  hidden, cannot take focus and pause their photo rotation. On a Pi 3B+ (cog,
  WPE WebKit 2.48) a
  warm page switch went from about 2.4 s to 0.8 s (about 3x faster) and used
  about half the CPU, with no measurable memory cost. The cost is a start about
  1 s slower (about 5.5 s to 6.5 s), because every page is built at start.
  Editing the layout always works on the single active page, so the setting
  has no effect while the layout is unlocked for editing.
  For testing, `?screenStack=on` (or `off`) on the dashboard URL overrides the
  setting for that one load only; it is not remembered.
  A fullscreen view (the photo frame, a maximized calendar) keeps the whole
  stack mounted and laid out behind it, so leaving and re-entering the dashboard
  does not rebuild the pages. Opening `/settings` and coming back still
  remounts every page, not just the active one: an admin-visit cost, not a page
  switch.
- **Screen power** (display schedule) works: cog is the only DRM client, so the
  agent's root helper stops `calvin-cog.service`, waits up to 5 s for its
  `MainPID` to disappear (the kernel restores the console mode when the last DRM
  client closes, which would otherwise turn DPMS back on), clears tty1, then
  starts `calvin-drm-hold.service`. That small helper
  (`/usr/local/bin/calvin-drm-hold.py`, runs as `calvin`) holds DRM master with
  every CRTC disabled until the screen is turned on. Without a DRM master, a
  monitor that pulses hotplug when it enters standby makes the kernel's fbdev
  client light the panel again a few seconds after the off. The agent's helper
  then checks that the connected connectors report `dpms=Off`, restarts the
  holder once if they do not, and fails if they still do not. If the holder is
  not installed or cannot start, the helper instead writes `0` and `4` to
  `/sys/class/graphics/fb0/blank` (retrying that pair once); a monitor that
  pulses hotplug can relight after this fallback, and `journalctl -u
  calvin-drm-hold` says why the holder failed. A failed screen-off is retried on
  the agent's next poll. On wake the helper stops the holder (the kernel
  restores the console mode cog needs), clears tty1, writes `0` and starts the
  unit again (the dashboard is back in ~5 s). The holder unit is never enabled,
  and systemd stops it whenever a display unit starts.
  Starting is idempotent, and a
  kiosk that boots inside its off window recovers at the next on boundary: the
  agent retries a panel command that failed (for example while the unit was
  still transitioning) on its next poll instead of waiting for the next schedule
  change. The agent polls its config every `CALVIN_DISPLAY_REFRESH_SECONDS`
  (default 60, override in `/etc/default/calvin-kiosk`) and also wakes at each
  schedule boundary, so a schedule edit made in Settings reaches the panel
  within about a minute. cog aborts on SIGTERM
  (SIGSEGV as root, SIGABRT as `calvin`), so the unit lists both in
  `SuccessExitStatus` and a scheduled screen-off does not leave it `failed`. The
  helper (`/usr/local/bin/calvin-cog-panel.sh`) is the only thing `calvin` may
  run through a sudoers drop-in.
- **Crash recovery** is cog's own `--webprocess-failure=restart`; the Chromium
  DevTools watchdog does not run on this stack. A hung page still recovers through
  `Restart=always` when cog exits.

### Switch an existing kiosk

Re-run the installer on the Pi with the other stack. Everything else is preserved.
An existing kiosk is **not** migrated by the new default: it keeps the stack in
`/etc/default/calvin-kiosk` until you pass a flag.

```bash
# X11 -> cog (what the default does on a fresh install)
curl -fsSL http://tower:8000/api/kiosks/install.sh -o /tmp/install-kiosk.sh
sudo bash /tmp/install-kiosk.sh --display-stack cog

# cog -> X11/Chromium, or -> Wayland
sudo bash /tmp/install-kiosk.sh --display-stack x11
sudo bash /tmp/install-kiosk.sh --display-stack wayland

# From a server checkout over SSH (the kiosk keeps the server key it trusts)
ssh -t $PI "sudo bash /tmp/install-kiosk.sh --display-stack cog"
```

The installer disables the other display units, enables the chosen one (and
disables Chromium on cog), rewrites `/etc/default/calvin-kiosk-display` for the
new session, and reboots. Re-running it twice is harmless.

### Roll back to X11

The same command with `x11` — every package set is still on the Pi:

```bash
sudo bash /tmp/install-kiosk.sh --display-stack x11
```

This re-enables `calvin-x.service` and Chromium and disables `calvin-cog.service`
(and the Wayland compositor). Chromium and cog were both left installed, so it is
a service switch, not a re-image; `sudo apt remove cog` only frees space.

### Choosing without a flag

The stack comes from, in order: the `--display-stack` flag, an exported
`CALVIN_DISPLAY_STACK`, the value already in `/etc/default/calvin-kiosk`
(`auto`, `x11`, `wayland`, `cog`), then `auto`. `auto` means **cog on every
board**; only an explicit `x11` selects Chromium and only an explicit `wayland`
selects labwc.

The installer records the resolved stack in `/etc/default/calvin-kiosk`, so a
re-run with no flag keeps the stack an existing kiosk already has — an existing
X11 kiosk does not jump to cog. Kiosks installed before the setting existed have
no stored stack; they also stay on X11 and only move with an explicit flag. To
switch, pass it (`--display-stack x11` to go back to Chromium, `cog` or
`wayland` to move).

### Known limitations in phase 1

- **OS:** validated on **Raspberry Pi OS Trixie (Lite, 64-bit)** only. Bookworm
  ships an older labwc and no `wlopm`, so the installer warns and panel power will
  not work there.
- **Hardware:** cog is the default on every board. It was verified end to end on
  the owner's Pi 3B+ and Pi 400 (install, rotation via the agent, screen off/on,
  reboot, real sites, 60 min soak). If anything misbehaves,
  `--display-stack x11` switches back to Chromium in place.
- **Cursor:** labwc has no idle-hide. `rc.xml` binds `HideCursor` + `WarpCursor` and
  the autostart fires it once; the pointer reappears on pointer/touch input.
- **Rotation:** on Wayland the agent uses `wlr-randr --transform`, which counts
  counter-clockwise (`left` -> `90`, `inverted` -> `180`, `right` -> `270`). Verify
  it on the panel.
- **Panel power:** on Wayland, `wlopm --off/--on`, with `wlr-randr --on` as the wake
  fallback. A monitor that fakes a hotplug can still wake; `autoEnableOutputs` is
  off in `rc.xml`. On cog, the framebuffer-blank path below is used.
- **Fullscreen/mode:** output names differ (`HDMI-1` -> `HDMI-A-1`); the agent accepts
  both and auto-detects the first connected output.
- **Remote update:** a bundle update installs the Wayland unit and labwc config but
  never switches the stack or enables the other compositor. Switching is always an
  explicit installer run.
- FULL installs (`scripts/setup.sh`) take the same `--display-stack` values and the
  same default (cog); the backend display services are unchanged.

### Known limitations of cog

- **OS/hardware:** validated on **Raspberry Pi OS Trixie (Lite, 64-bit)** with a
  **Pi 3B+** and a **Pi 400** (boot/reboot, rotation, screen off/on, real sites,
  60 min soak). Debian's `cog`/WPE packaging is older than Trixie's on Bookworm, so
  the installer warns there.
- **Native `<select>` dropdowns do not open** under cog's DRM backend (upstream
  issues #793/#503). Configure such settings from a phone/desktop; the rest of the
  dashboard and Settings work.
- **Rotation needs a restart** (cog has no runtime rotation API) — the agent
  restarts the unit, so the screen blanks for a few seconds.
- **Screen power** is the framebuffer-blank path; HDMI-CEC (`cec-ctl`) is not used
  by the agent. A monitor that ignores DPMS stays lit.
- **Touch capability** may not reach the page under cog; set `touchControls` and
  `onScreenKeyboard` to `on` for the kiosk if the on-screen keyboard does not
  appear automatically.
- **Security horizon:** Debian's `wpewebkit` on Trixie lags Chromium's patches (see
  the research doc §1.3). Keep Pi 3-class kiosks on trusted networks; an explicit
  `--display-stack x11` returns that board to Chromium.

## Updating a kiosk later

Use **Settings → Screens → Update** for that kiosk. The Pi pulls the new agent from the
server, verifies it, swaps it in, and rolls back if it doesn't come up healthy. See
[Kiosk agent self-update](KIOSK_PROVISIONING.md#kiosk-agent-self-update). To pick up a new
Calvin version, update the server container; the kiosk follows when you press Update.

## Screen power from home automation

Home automation (or Settings) can switch a screen on or off with the
[screen-power call](../integrations/HOME_AUTOMATION.md). Each screen has one mode in
Settings: **Schedule**, **Always on** or **External**. Home automation switches only an
External screen, and a command there stands until the next one. The display agent learns
about it on its regular config poll, so a change shows within about a minute.

Every mode reaches today's screens, including one on older software. In External the
server sends the command as both `screenHold` (an agent that reports `kfeat=hold` obeys it
until it changes) and `screenNow`. An agent from before External already follows
`screenNow`, and the schedule is switched off, so there is no next change to end it:

| | Agent from before External | Agent that holds |
|---|---|---|
| **Server from before External** | as before | sends `kfeat`, which the server ignores; as before |
| **Server with screen power modes** | obeys a command until the next scheduled change in Schedule; the same command stands in External | obeys `screenHold` until it changes |

**Settings › Screens** no longer needs an update note: External works with every agent. A
touch on a screen that is off can wake it, depending on the display. It is not left lit:
Calvin sleeps it again at its next check, once the screen's idle time (**Turn off when
idle**) has passed, or about once a minute when no idle time is set. The command itself is
unchanged.

## Troubleshooting

- **The installer can't reach the server:** check the URL from the Pi with
  `curl http://<server>:8000/api/health`.
- **"Update refused: it is not signed by the Calvin server this screen trusts":** the
  server's key is not the one the kiosk saved. A server that lost its data volume makes
  a new key. See
  [Moving a kiosk to another server](#moving-a-kiosk-to-another-server-or-a-server-that-lost-its-key).
- **"This screen already trusts another Calvin server key":** the same, seen by the
  installer. Run it again with `--replace-key`.
- **"this Calvin server does not sign its updates":** the server is older than the
  kiosk software. Update the server container.
- **"server manifest lists no installer files":** the server is older than this installer.
  Update the server container.
- **Install log:** `/var/log/calvin-setup.log`. For a baked card, run
  `journalctl -u calvin-kiosk-firstboot` (`ssh calvin-admin@<kiosk>` with the baked key).
- **"The last update didn't work" in Settings:** press **Try again**; if it keeps
  happening, restart the screen. The updater's own log is on the Pi:
  `sudo journalctl -u calvin-kiosk-update -n 50`.
- **Kiosk missing from Settings → Screens:** `systemctl status calvin-display-agent` on the Pi.
  If the screen shows the dashboard, look in the server log for `is not listed in
  Settings`: the list has reached a limit (see [Pairing a screen](#pairing-a-screen)).
  The line is written at most once an hour for each limit, so it may name another screen.
- **The screen shows a code I cannot pair:** make sure you are signed in to Settings as
  admin, and check that the code has not expired (it lives ten minutes; the screen
  replaces it with a new one). Another device on the network can hold a screen's three
  waiting slots for a while; wait for the screen's code and try again.
- **Wrong server later:** edit `CALVIN_BACKEND_URL` in `/etc/default/calvin-kiosk`, then
  `sudo systemctl restart calvin-kiosk-remote calvin-display-agent`.
