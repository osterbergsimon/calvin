# Zero-touch kiosk provisioning

Prepare a Raspberry Pi card once so a non-technical person can plug in
power and reach a running Calvin kiosk — no SSH, no typing on the Pi.

This is for **Mode B** (remote backend + kiosk Pi). See
[DEPLOYMENT_TOPOLOGIES.md](DEPLOYMENT_TOPOLOGIES.md). For the short version
(including the one-command install over SSH), start with
[KIOSK_INSTALL.md](KIOSK_INSTALL.md).

## What you need

- A Raspberry Pi and an SD card / SSD.
- Raspberry Pi Imager.
- The Calvin repo checked out on your workstation (Linux/macOS) at the release
  your server runs — a `vX.Y.Z` tag; `develop` is fine to test the next one.
  Only the bake script and the installer it embeds come from this checkout. The
  Pi gets everything else from your Calvin server, never from GitHub.
- Your backend URL, e.g. `http://homeserver.local:8000`.
- Recommended: the fingerprint of the server's update key, from **Settings → Screens →
  Add a screen** (see
  [KIOSK_INSTALL.md](KIOSK_INSTALL.md#step-0-note-the-server-keys-fingerprint)).
- Optional: a one-time pairing code from **Settings → Screens → Add a screen**. The Pi
  accepts it with `--pair-code`, and pairs as it installs (see
  [Pairing files on the Pi](#pairing-files-on-the-pi)).

## Step 1 — Flash a CLEAN image

In Raspberry Pi Imager, choose **Raspberry Pi OS Lite (64-bit)** and flash.

> **Important:** Do **not** use Imager's OS-customization (the gear /
> "Edit settings"). Calvin's bake step writes its own first-boot hook, and
> Imager's customization writes a competing one. Flash a clean image.

## Step 2 — Bake the first-boot bundle

Re-insert the flashed card; the boot partition auto-mounts (often
`/media/$USER/bootfs`). From the repo root:

```bash
sudo bash scripts/bake-kiosk-firstrun.sh \
  --backend-url http://homeserver.local:8000 \
  --hostname kitchen \
  --wifi-ssid HomeNet --wifi-psk 's3cret' --wifi-country SE \
  --ssh-pubkey ~/.ssh/id_ed25519.pub \
  --key-fingerprint a1b2-c3d4-e5f6-0718-293a-4b5c-6d7e-8f90 \
  --boot-dir /media/$USER/bootfs
```

Add `--pair-code clv_pair_…` to pair the screen with a one-time code at install.
Only `--backend-url` and `--boot-dir` are required. Omit `--wifi-*` if the
Pi is on Ethernet. `--ssh-pubkey` creates a recovery admin user,
`calvin-admin` (rename with `--admin-user`), with key-only SSH login and
passwordless sudo; without it the kiosk has no admin login. `calvin`, which runs
Chromium, gets no SSH key and no sudo. The old `--git-repo`/`--git-branch` flags are gone because nothing is
fetched from GitHub any more.

Eject the card.

## Step 3 — Boot

Put the card in the Pi and power on. It self-provisions unattended:

1. **Boot 1** sets hostname, wifi and SSH, creates the admin user (if a key was
   baked), turns off the interactive first-user wizard (`userconfig.service`),
   seeds config,
   installs the kiosk installer (`/usr/local/bin/calvin-kiosk-install.sh`),
   deletes `firstrun.sh` from the boot partition (it held the wifi PSK),
   and reboots.
2. **Boot 2** waits up to 15 minutes for the server's `/api/health`, then
   runs the installer. The installer pins the server's key (only a server with
   the baked fingerprint, when one was baked), fetches `setup-kiosk.sh` from the
   server, verified against the signed manifest, installs X,
   openbox, Chromium and the Calvin services, and reboots.
3. **Boot 3** — the kiosk browser opens the dashboard. If a pairing code was baked, the
   screen is already paired; otherwise it shows a code to type in **Settings → Screens →
   Pair a screen**.

First provisioning takes several minutes (package installs). Boot 2 prints its
progress on the screen (tty1): waiting for the server, installing, or the
error and that it will retry. Over SSH: `ssh calvin-admin@<kiosk>` then
`journalctl -u calvin-kiosk-firstboot -f`.

## After provisioning

The kiosk behaves exactly like one set up by hand with `setup-kiosk.sh`:
stable `CALVIN_KIOSK_ID`, display-power agent, rotation via
`/etc/default/calvin-kiosk`. See the [kiosk identity](DEPLOYMENT_TOPOLOGIES.md#kiosk-identity)
section to rename it.

## Pairing files on the Pi

The display agent keeps pairing state in `/var/lib/calvin/agent`, owned by `calvin`:

| File | What it is |
|---|---|
| `kiosk-credential` | This screen's secret, mode `0600`. Written atomically once and reused. It is never put in `/etc/default/calvin-kiosk`, which is world-readable. |
| `install-pair-code` | The one-time `--pair-code` from the install command, mode `0600`. The agent deletes it after the server approves it or says it is no longer valid. |
| `kiosk-paired` | A marker written the first time the server says the screen is paired. It is how the agent knows an `unpaired` answer means the pairing was revoked, so it should replace its secret. |

`--pair-code` (or the `?pair=` code in the install command) is single use and lives
30 minutes. A baked card may boot after that: the install still succeeds and the
screen falls back to showing its own code under **Settings → Screens → Pair a
screen**.

Reinstalling or updating keeps `/var/lib/calvin/agent`, so the screen keeps its id and
its secret, and stays paired. A new SD card is a new screen: it gets a new id and no
secret, so it appears unpaired with a code.

**What the secret can be read from.** Until the browser has swapped the start-URL
secret for its cookie, the secret is in the browser's start URL. On that Pi it is
visible on the local DevTools port while the browser starts and it is kept in the
kiosk browser profile's history. It speaks for that one screen.

It is not written to the journal and is not in the browser's command line: cog gets the
start URL in `COG_URL`, Chromium opens a `0600` page in `/run/calvin-kiosk` that
forwards to it, and both browsers' output is filtered to `clv_[redacted]`. To replace a
secret, see [rotating a screen's secret](KIOSK_INSTALL.md).

## Kiosk agent self-update

The kiosk's Python display-agent and its systemd units can be updated remotely
from the Calvin admin UI — no SSH, no re-flash.

### How it works

1. **Admin triggers the update.** In Settings → Screens, click **Update** next to
   a kiosk. This sets a per-kiosk `agentUpdateRequested` flag in the backend
   registry (`POST /api/kiosks/{id}/update`).

2. **Agent sees the flag on its next config poll.** On every successful
   `GET /api/kiosks/{id}/config` (roughly once per minute), the display-agent
   checks for `agentUpdateRequested: true` and a new `agentAvailableVersion`. If
   the available version differs from its own running version
   (`/var/lib/calvin/agent-version.json`), or the server signs with another key
   (`agentSigningKey`) than the one saved on the kiosk, and this request hasn't been
   tried yet, the agent fires the root oneshot updater:

   ```
   sudo -n systemctl start --no-block calvin-kiosk-update.service
   ```

   The sudoers fragment installed at `/etc/sudoers.d/calvin-kiosk-update`
   (mode 0440) allows exactly this call for the `calvin` user — nothing else.

3. **Updater fetches the bundle from the local backend.** `update-kiosk.sh`
   (installed to `/usr/local/bin/`) pulls the bundle manifest from
   `GET /api/kiosks/agent/manifest` and downloads only changed files from
   `GET /api/kiosks/agent/files/{name}`. The bundle source is the **local
   Calvin server**, not GitHub — no internet access required on the kiosk.

   The bundle is 6 files: the display-agent script, three systemd units, the
   updater itself, and the oneshot service unit. The updater only installs these
   six, each at its fixed path and mode (0755 scripts, 0644 units), and only
   restarts or enables their units; anything else in a manifest is refused. A
   new bundle file therefore needs the updater that knows it: when a manifest
   brings both, the old updater installs the known files and re-runs the new
   updater for the rest. Units that should be enabled are re-enabled on every
   run. This pinning is defence in depth only: the updater is itself a bundle
   file and runs as root. The manifest signature, checked against the pinned
   server key, is what decides whose files a kiosk installs. No full repo checkout lives
   on the kiosk.

4. **Verify, backup, atomic swap, restart.** For each changed file the updater:
   - verifies the sha256 against the manifest value,
   - runs `py_compile` on Python files,
   - backs up the current file to `/var/lib/calvin/agent-backup/`,
   - atomic-replaces via `install -m <mode>`,
   - restarts only the systemd units that own the changed files (uses
     `daemon-reload` when a unit file changed).

   Every update also (re)creates `/var/lib/calvin/agent/` owned by the agent user
   (`calvin`); the agent keeps its display-check and DDC state there while the
   updater files above stay root-owned. This repairs kiosks installed with a
   root-owned state dir. The repair is made by the updater that is already
   installed, so a kiosk updating from an agent that predates it gets the new
   agent first and the directory on the *next* agent update; until then the
   agent logs `state dir ... is not writable ... repaired on the next agent
   update` once at startup. A symlinked or non-directory `agent` path is refused
   (never chowned) and logged.

5. **Auto-rollback on unhealthy agent.** If the display-agent was among the
   restarted units, the updater waits up to 30 seconds for it to become both
   `active` and to have written the ready-marker
   (`/run/calvin/agent-ready`, a tmpfs file created on the first successful
   backend contact). If the agent doesn't come up healthy in time, all changed
   files are restored from backup and the affected units are restarted again.

6. **Update flag auto-clears.** On the next config poll after a successful
   update the agent reports its new version via the `kagent` query parameter.
   The backend auto-clears `agentUpdateRequested` once it sees
   `kagent == agentAvailableVersion` and the kiosk no longer trusts a key that is being
   rotated out (`kkey`). It also clears it when the agent reports that this update
   failed, so Settings shows the reason and a kiosk never updates in a loop. A version
   that failed is skipped until the next one (`agent-update-state.json`); the agent
   names it (`kfail`), so Settings does not offer that version to that kiosk again.

### Bundle source: local Calvin server only

`setup-kiosk.sh` and `update-kiosk.sh` both pull the bundle from
`${CALVIN_BACKEND_URL}/api/kiosks/agent/*`. The kiosk needs no internet access
and no copy of the Calvin git repo; everything comes from the server it is
already talking to.

### Updating the updater itself

`update-kiosk.sh` is part of the bundle, so it updates itself like any other file. Before a
new copy is adopted it is verified up front — `bash -n` for syntax and a read-only
`--self-check` run (which fetches and parses the manifest but changes nothing). If either
fails, the whole update aborts before anything is swapped and the current, known-good updater
stays installed. This is what makes it safe to evolve the updater remotely: a dead-on-arrival
updater is never installed. `--self-check` validates the new code against the *current*
manifest and environment, so it proves the updater starts and can parse today's manifest — a
new updater that misbehaves only mid-apply, or that expects a future manifest shape or a new
env var, is only partially exercised. That residual gap is bounded by the durable no-retry
guard (`agent-update-state.json`), which prevents a failing version from re-triggering in a
loop.

### New units and removed components

The updater is authoritative over kiosk-side bundle state. When a bundle release adds a new
always-on service (a unit marked `enable` in the manifest), the update enables and starts it
after the agent health check passes. When a release drops a file or unit, the updater compares
the manifest against the device receipt (`agent-manifest.json`) and, again only after the agent
is confirmed healthy, stops + disables the unit and removes the file. Both actions happen only
post-health, so an unhealthy update rolls back the changed agent files and reconciles nothing.

### Interrupted updates self-heal

The version file and receipt are written last, only on success. If power is lost mid-update the
version is not advanced, so the backend still sees the old version, the update stays pending, and
the next poll re-runs the updater; the checksum loop re-syncs any half-written file. Combined
with the durable no-retry guard (`agent-update-state.json`), a kiosk cannot get stuck in a
half-updated state.

### Trust model

- **Every manifest is signed and every kiosk pins the server's key** (see below). A
  kiosk checks the signature before it trusts the manifest, the file hashes or any
  downloaded file. There is no unsigned mode.
- **The private key and backups need the admin password or host access.** The key is a
  file in the data directory, and `GET /api/backup/export` — which can include it and
  stored plugin secrets — answers only an admin session (CLV-9, see
  [Admin authentication](../configuration/ADMIN_AUTH.md)).

Residuals:

- **The first install trusts its installer.** The `curl … | sudo bash` form trusts the
  network for that one download. The fingerprint it prints is a reason to stop when it
  differs from Settings, and no proof when it matches. A card baked with
  `--key-fingerprint`, or the SSH form with that flag, removes this.
- **The server process holds the private key**, so code an admin installs (a plugin)
  can read it. Signing at release time, where the server holds no private key, would
  remove that; it is not planned yet.
- **No anti-rollback.** A screen does not yet refuse an older version that this
  server's current key signed: the bundle version is a content hash (a change marker, not
  a counter), so a server rolled back to an older bundle is followed. Tracked as
  calvin-g1iz.

### Manifest signing

The backend signs the bundle manifest with an Ed25519 key created on first start at
`<data dir>/kiosk-update-signing.key` (see [Data directory](../configuration/DATA_DIR.md);
mode `0600`, the 32-byte seed as hex). The manifest carries

- `signing_key`: the server's current public key (64 hex characters), and
- `ed25519_signatures`: a list of `{key, sig}`.

Each signature covers the line `calvin-kiosk-manifest-v1` followed by the canonical JSON
(sorted keys, no whitespace) of the manifest without `ed25519_signatures`, `signature`
and `sig_alg`. So the version, every file's name, hash, mode and target path, the
installer hashes and `signing_key` itself are all signed.

`GET /api/kiosks/agent/signing-key` returns the public key and its **fingerprint**: the
first 128 bits of the key's SHA-256, as eight groups of four hex characters. Settings →
Screens → Add a screen shows it; so does
`python -m app.services.kiosk_signing show` on the server.

**On the kiosk** the public key is pinned in `/etc/calvin-kiosk/server-key` (root-owned,
`0644`; it is not a secret). `install-kiosk.sh` writes it on first install, after it has
verified the manifest with it. From then on `update-kiosk.sh` stops, before it downloads
anything, unless the manifest is signed by the pinned key. A pin file that is damaged,
or missing on a kiosk whose updater has saved or used one before
(`/var/lib/calvin/server-key-saved`), also stops it. Verification is standard-library Python inside the two scripts
(Ed25519 per RFC 8032), so a kiosk needs no extra package.
`sudo update-kiosk.sh --show-key` prints the fingerprint a kiosk trusts.

**Kiosks installed before keys were pinned** need nothing done on them. Their next
update downloads the new `update-kiosk.sh`, and the running updater, as for every new
updater, runs its `--self-check` before adopting it. That self-check verifies the
server's manifest and saves the key it names; a kiosk that still holds the older shared
key (`/etc/default/calvin-kiosk-signing`) checks that key's HMAC over the manifest first.
If the self-check cannot verify or cannot save the key, the old updater stays and the
update is reported as failed ("updater self-check failed"), so a kiosk is never left with
an updater that cannot update. The kiosk then skips that version; see
[KIOSK_INSTALL.md](KIOSK_INSTALL.md#kiosks-installed-before-keys-were-pinned) for the
way out. For those kiosks a server that already has a `kiosk-signing.key` keeps adding
the older `signature`/`sig_alg` fields; a new server never creates that file. Once every
kiosk has updated, the file can be deleted.

#### Key rotation

1. Make the new key; the old one is kept as the previous key:

   ```bash
   python -m app.services.kiosk_signing rotate
   ```

2. In **Settings → Screens**, press **Update all**, or **Update** on each screen. This
   works even when no new version is out: a screen that still trusts the old key says
   *update to get this server's new key*. Wait until every screen says *up to date*. A
   screen that is switched off moves when it is back on, so wait for it too.
3. Delete the previous key:

   ```bash
   python -m app.services.kiosk_signing finish-rotation
   ```

**With Docker**, run the same commands in the container (`calvin` with Docker compose,
`Calvin` with the Unraid template):

```bash
docker exec calvin python -m app.services.kiosk_signing rotate
docker exec calvin python -m app.services.kiosk_signing finish-rotation
```

`docker exec` runs as root while the server may run as another user (`PUID`/`PGID`). The
new key files get the owner of the old key, so the server can read them at once and no
restart is needed.

While the previous key exists (`kiosk-update-signing.previous.key`) the manifest is
signed by both keys and names the new one. A kiosk that pins the old key verifies the
manifest with it and then moves its pin to the new key. If `rotate` stops half-way (a
full disk, a crash), the old key still works. Run `rotate` again: it makes the new key,
or says that a rotation is already open, and then the new key is in place.
`finish-rotation` refuses while the current key cannot be read, so it never deletes the
only good key.

Do not finish while a screen still trusts the old key. A kiosk that missed the window
says *trusts another server's key* in Settings and refuses updates until the install
command is run on it with `--replace-key`
([KIOSK_INSTALL.md](KIOSK_INSTALL.md#moving-a-kiosk-to-another-server-or-a-server-that-lost-its-key)).
The same applies after losing the key (a new data directory, or a restore without it).
A kiosk that is not in the list, for example one that was never paired and has been off
for more than 30 days, misses the change too.

### Python version floor (`min_python`)

The bundle manifest carries `"min_python": "3.9"`. The updater checks the
kiosk's Python version before downloading anything; if the device Python is
below 3.9 the update is aborted with a `python-too-old` status and the current
agent is left in place. The agent reports the updater's status and message on
its next config poll, so the backend's `agentUpdateStatus` is `"error"` and its
`agentUpdateMessage` is `"device python < 3.9; keeping current agent"` — the
kiosk will need an OS upgrade before the agent can be updated, and the Screens
list marks it "update needs a newer OS".

The display-agent itself enforces the same floor at startup and exits
immediately if it runs on Python older than 3.9.

### Initial install

The one-command installer (`deploy/kiosk-agent/install-kiosk.sh`, served at
`/api/kiosks/install.sh` with the server URL baked in, and baked onto the card by
`bake-kiosk-firstrun.sh`) downloads `setup-kiosk.sh` + `setup-common.sh` from
`/api/kiosks/installer/*`. It checks them against the `installer` hashes in the signed
manifest, then runs `setup-kiosk.sh`. Those hashes are signed but are not part of the
bundle `version`, so editing a setup script never flags kiosks for an agent update.

The installer also downloads `update-kiosk.sh`, checks it against the signed manifest
and hands that copy to `setup-kiosk.sh`, whose `bootstrap_kiosk` (in
`scripts/setup-common.sh`) runs it with `--bootstrap`. `bootstrap_kiosk` never downloads
an updater itself: run from a checkout, `setup-kiosk.sh` uses the checkout's
`deploy/kiosk-agent/update-kiosk.sh`, and fetched alone it takes the updater from the
same GitHub ref as `setup-common.sh`. Either way the updater then verifies the server's
manifest against the pinned key (saving the key first on a kiosk that has none). `--bootstrap` installs the whole bundle (agent, units, updater), enables the
boot units, and seeds both `/var/lib/calvin/agent-version.json` and the device receipt
`/var/lib/calvin/agent-manifest.json`. It performs no restart, health check, or rollback —
first boot has nothing running and reboots afterward. The updater is now the single install
path; there is no separate bundle-install routine.

### Future option: zipapp

If the agent is ever split into multiple Python modules, packaging it as a
`zipapp` `.pyz` file is a supported path — the bundle endpoint can serve any
allowlisted file. PyInstaller and PyCrucible were rejected because they produce
architecture-specific artifacts; the current `python3` script works on any
Debian-family Raspberry Pi OS without recompilation.

### "Update all" kiosks

Bulk-updating all kiosks at once is not yet implemented. Each kiosk must be
triggered individually. Bulk update is tracked as `calvin-3d1`.

## Troubleshooting

- **Nothing happens on first boot:** confirm you flashed a *clean* image
  (no Imager customization) and that `cmdline.txt` on the card contains
  `systemd.run=/boot/firmware/firstrun.sh`.
- **Wifi doesn't connect:** check `--wifi-country` was set (regulatory
  domain) and the PSK is correct.
- **Provisioning failed:** the screen shows the last status. SSH in as the
  admin user (if you baked a key) and read
  `journalctl -u calvin-kiosk-firstboot`. If the server was unreachable for the
  whole 15-minute wait, the unit fails and systemd retries it every minute
  (`Restart=on-failure`) until the server answers. Fix, then
  `sudo rm /var/lib/calvin/firstboot.done && sudo systemctl start calvin-kiosk-firstboot`.
