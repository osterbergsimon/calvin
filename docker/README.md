# Docker

Calvin runs as a single container: FastAPI backend with the frontend
`dist/` baked in, served on the same port. CI publishes a multi-arch
image (amd64 / arm64 / arm/v7) to `ghcr.io/osterbergsimon/calvin`.

## Files

| File | Purpose |
|---|---|
| `Dockerfile` | Multi-stage build for the runtime image. Stage 1 builds the frontend with Vite, stage 2 installs backend deps via uv, stage 3 is a slim Python image with the venv + dist baked in. |
| `docker-compose.yml` | Production compose. Pulls the published image, mounts persistent state, auto-loads `.env` co-located with the compose file. |
| `docker-compose.dev.yml` | Hot-reload dev compose. Bind-mounts the repo, runs uvicorn `--reload` and Vite dev server in separate containers. |

## Production

The Pi `setup.sh --mode prod` does this for you. To do it by hand:

```bash
sudo install -d /etc/calvin
sudo install -m 0644 docker/docker-compose.yml /etc/calvin/docker-compose.yml
sudo install -m 0640 deploy/calvin.env.example /etc/calvin/.env
sudo $EDITOR /etc/calvin/.env

sudo docker compose -f /etc/calvin/docker-compose.yml up -d
```

Both files live in `/etc/calvin/`. Compose auto-loads `.env` from the
same directory as the compose file — no `--env-file` flag, no
`env_file:` directive in the YAML. The values are both substituted
into the compose YAML and exported to the container.

Calvin keeps its database, images, and installed plugins under
`${CALVIN_DATA_DIR}` (defaults to `/var/lib/calvin`).

Image tags: `:develop` follows the integration branch (published on every
push), while `:X.Y.Z`, `:X.Y` and `:latest` are published from release tags
(see [../docs/RELEASING.md](../docs/RELEASING.md)). Production installs should
pin a release in `/etc/calvin/.env`:

```bash
CALVIN_IMAGE_TAG=v0.1.0
```

`setup.sh` does this for you when it installs from a release tag.

Updating:

```bash
sudo /usr/local/bin/update-calvin.sh
```

`update-calvin.sh` runs `docker compose pull && docker compose up -d`
and waits for `/api/health`.

## Development

```bash
make install    # one-time: copies docker/dev.env.example to docker/.env
make dev        # docker compose -p calvin-dev-<checkout> -f docker/docker-compose.dev.yml up
```

- Backend on `http://localhost:8000` (uvicorn `--reload`)
- Frontend on `http://localhost:5173` (Vite dev server, proxies `/api`
  to the backend)

State lives in `docker/.calvin-dev-data/` by default. Don't copy the
production `deploy/calvin.env.example` here: it sets
`CALVIN_DATA_DIR=/var/lib/calvin`, which would mount a real install's
data directory into the dev stack.

Each checkout or worktree gets its own compose project (there is no fixed
`container_name`), so two of them can run at once: give the second one
other host ports with `CALVIN_PORT` and `CALVIN_FRONTEND_PORT` in its
`docker/.env`.

If you'd rather run the toolchain natively, see `docs/setup/QUICKSTART_DEVELOP.md`.

## CI / Publishing

`.github/workflows/docker-build.yml` builds and pushes the runtime image
to `ghcr.io/osterbergsimon/calvin`. `develop` is the deploy branch;
`main` is release-only and not part of the deploy path.

Pull requests build the image in `.github/workflows/ci.yml` and never publish
it. A PR into `develop` that is ready for review and touches the image inputs
builds amd64 only and runs the smoke test. A PR into `main` always builds, and
builds arm64 and arm/v7 under QEMU too. So an arm-only failure (a dependency
without an armv7 wheel, say) in a PR into `develop` shows up in the `:develop`
build after the merge; that build then publishes nothing.

| Trigger | Tags pushed | Platforms |
|---|---|---|
| Push to `develop` (docs-only pushes skipped) | `develop`, `sha-<commit>` | amd64, arm64, arm/v7 |
| Push of a `v*` tag | `X.Y.Z`, `X.Y`, `latest`, `sha-<commit>` | amd64, arm64, arm/v7 |
| Pull request into `develop` (ready, image inputs changed) | nothing (build + smoke test) | amd64 |
| Pull request into `main` (ready) | nothing (build + smoke test) | amd64; arm64, arm/v7 (build only) |
| Nightly full CI run on `develop` | nothing (build + smoke test) | amd64 |
| Manual run with *Push image* ticked | `sha-<commit>` (+ `develop` when run on develop) | amd64, arm64, arm/v7 |

Servers (Unraid, the Pi compose default) run `:develop`. A merge to
`develop` publishes a new `:develop` about 20 minutes later; servers pick
it up on their next pull (`docker compose pull && docker compose up -d`,
or *Check for Updates* on Unraid). Pin a `sha-<commit>` tag to freeze a
deploy.

Nothing is published on a schedule. The nightly (`.github/workflows/nightly.yml`)
starts the full CI on `develop`, unless that commit already passed it. GitHub
runs schedules only from the default branch (`main`), so the nightly starts once
that file has been promoted, and GitHub disables it after 60 days without
activity in the repository. It is a file of its own, so that never stops the
workflows that check PRs or publish.

The package must be **public** so Unraid and Pis can pull it without a
login. It already is; if it is ever recreated, set it again under
GitHub → Packages → `calvin` → Package settings → Change visibility.

## Container runtime

`entrypoint.sh` runs as root, then drops to `PUID:PGID` (default `0:0`,
root; Unraid uses `99:100`). On every start it:

- creates the data layout under `/var/lib/calvin` (`CALVIN_DATA_DIR`);
- checks the persistent plugin package target,
  `python/<major>.<minor>/site-packages` on the volume. Plugin pip packages
  (`dependencies.packages`) are installed there — not in the image venv,
  which is replaced when the container is recreated. A stamp of the installed
  plugins' dependencies marks the target current, so a normal (and an offline)
  start does no network work; only a missing, corrupt or stale target, or a
  new Python minor version in the image, is restored from the network;
- chowns the data volume (including that target) and the venv to `PUID:PGID`
  where they differ, so live plugin installs work as the unprivileged user.

The image sets `CALVIN_DATA_DIR=/var/lib/calvin`, and the backend derives
every path it writes from it (database, images, plugins, installed themes,
caches, logs, the kiosk signing key, backups), so all of it persists on the
volume. `DATABASE_URL`, `IMAGE_DIR`, `PLUGIN_DIR`, ... still override a
single path. See [Data directory](../docs/configuration/DATA_DIR.md).
