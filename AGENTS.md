# Calvin — Developer Guide

The canonical agent/developer guide for this repo lives in **[CLAUDE.md](CLAUDE.md)**.

This file is intentionally a pointer, not a copy — a previous full duplicate here
drifted out of sync with `CLAUDE.md` (it still described a retired plugin
architecture). To avoid that, all guidance is maintained in one place.

👉 **Read [CLAUDE.md](CLAUDE.md).** It covers the stack, the plugin system, conventions,
gotchas, a file map, and links to the deeper docs under [docs/](docs/).

What follows is only what CLAUDE.md does not hold: facts for agents, and how lanes are run with bosun
(`.bosun/project.toml`): routing, then a section per role. The role sections add to your persona and never
relax a rule in it.

## Project facts for agents

Facts that [CLAUDE.md](CLAUDE.md) does not cover. Where they disagree, CLAUDE.md wins.

**Branches.** Open every PR into `develop`. `main` only receives the promote PR
(develop to main) and release-please PRs. Use Conventional Commits with scopes
`backend`, `frontend`, `plugins`, `kiosk`, `docker`, `docs`, `scripts`.
`main` and `develop` are protected: every change is a PR, and nothing is force-pushed. Issues are in beads
(`bd`, prefix `calvin-`); the project key is `CLV`.

**Checks.** Run the ones for the side you touched; [CONTRIBUTING.md](CONTRIBUTING.md)
"Quality gates" and `.github/workflows/ci.yml` are the source of truth.

- Backend: `uv run ruff check .`, `uv run ruff format --check .`,
  `uv run mypy app --ignore-missing-imports`, `uv run bandit -r app -ll` (CI only), `uv run pytest -q`.
  The plugin contract test needs a calvin-plugins checkout: it finds `../calvin-plugins`
  or `CALVIN_PLUGINS_DIR`, and skips without one. A skipped contract test is not a pass; say so.
- Frontend: `npx eslint --fix .` (`npm run lint` passes on warnings that CI rejects),
  `npx prettier --check "**/*.{js,jsx,vue,json,css}"`, `npm run type-check`, `npx vitest run`,
  `npm run build` (its postbuild step enforces the bundle budget).
- After an API schema change, run `npm run gen:api` and commit `frontend/src/api/types.ts`
  (CI fails if it is stale). The generated file is not hand-edited.
- UI change: `npm run test:e2e:a11y`. Docs change: `mkdocs build --strict` (command in
  CONTRIBUTING.md). It needs `uv sync --extra docs` in `backend/` first, which Orca's worktree
  setup does not install; run `uv run --directory backend -- mkdocs build --strict
  --config-file <repo>/mkdocs.yml`.
- `scripts/` change: `cd scripts && bats tests/` (needs bats). systemd unescapes backslashes
  inside a quoted `ExecStart`; the unit simulations in `scripts/tests` do not, so test escapes
  on a real unit or by hand.
- Before opening a PR: `scripts/check-commit-attribution.sh origin/develop..HEAD`.
- Until CI runs (next section) these checks are the proof. Run the tests for what you touched by name, not the full
  suites. Three backend files take about three minutes or more each: `test_backup_restore.py`,
  `test_api_plugin_reinstall.py` and `test_api_config_signed_out.py`.
- After a change to the setup or kiosk scripts, run every `scripts/tests/*.sh` too.
- `.bosun/project.toml` `checks` lists the fast ones, run from the repo root.

**CI.** It runs only as the last step before a merge.

- Open every PR as a draft: CI skips drafts. Marking it ready starts CI, and that happens only when its review has no
  blocker or major left and it is about to merge. After a CI failure it goes back to draft
  (`gh pr ready --undo <n>`) until the fix is ready.
- A ready PR into `develop` runs what its changed paths need, on Python 3.12 and Node 22. The secret scan, commit
  attribution, bandit, the repo hygiene test and the plugin contract tests run on every ready PR.
- The full set adds Python 3.13, Node 20, coverage and the Windows script check. It runs nightly on
  `develop` and on every PR into `main`, which also builds the arm images. A push to `develop` only builds and
  publishes the image.
- When a test starts to read a file outside its own side (`backend/`, `frontend/`), add that file to the path
  filters in `.github/workflows/ci.yml`, or a PR that changes only that file skips the test.

**Heavy work.** Run tests, type-checks and builds through `heavy --mem <size> -- <command>` when the host has it
(the Makefile does), one heavy job at a time. Sizes, from measured peaks: `1G` for pytest, mypy,
`npm run type-check` and `npm run build`; vitest `2G` for one file, `5G` for a folder; Playwright `4G` for one spec.
Every Playwright run also takes `--lock calvin-playwright` (before the `--`), which keeps it to one run at a time
across lanes. Dependency installs, Ruff, ESLint and Prettier run without `heavy`. If a frontend command is missing
(`vue-tsc` not found), `node_modules` is stale: run `npm ci` in `frontend/`.

**Do not run.**

- `make clean` deletes dev data, `.venv`, `node_modules` and `dist`.
- `make dev`, `make dev-down` and `make build` need Docker.
- `make demo-seed` and `make demo-clear` write to a data dir.
- `scripts/setup*.sh`, `update-calvin.sh`, `bake-kiosk-firstrun.sh`, `install-git-hooks.sh`,
  `reboot-calvin.sh` and `restart-calvin-services.sh` change or reboot the host.
  Run their bats tests only.

**Host storage.** Build output, archive copies, scratch venvs and caches go on
`/mnt/storage/build-cache/calvin` (shared caches in `/mnt/storage/cache`), never on `/home`.

**Playwright.** The e2e suite starts a Vite dev server on port 5173, or reuses whatever already
answers there. Set `E2E_PORT=<free port>` so parallel runs do not clash or test another worktree's
code, and run one e2e project at a time.

Leave `PLAYWRIGHT_BROWSERS_PATH` as the environment sets it: every Playwright version wants its own
browser builds, so a path written down here goes stale with the next upgrade. "Executable doesn't
exist" means the installed Playwright and the browsers path do not match. First run `npm ci` in
`frontend/` if `npx --no-install playwright --version` there differs from `@playwright/test` in
`package-lock.json`. Then list the builds it looks for (this downloads nothing):

```bash
(cd frontend && npx --no-install playwright install --dry-run chromium webkit) |
  sed -n 's/^ *Install location: *//p' | sort -u | xargs ls -d
```

Each "No such file" line is a missing build. Only then set `PLAYWRIGHT_BROWSERS_PATH`, to a
directory that holds the listed builds.

**Screenshots (design-shots or your own script).** Serve on a free port bound to 127.0.0.1, and
check that the server you shoot serves your worktree. design-shots shoots whatever answers at its
URL, even when its own `--serve` command failed because the port was taken. From the repo root:

```bash
PORT=$(python3 -c 'import socket; s = socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])')
(cd frontend && exec node_modules/.bin/vite --host 127.0.0.1 --port "$PORT" --strictPort) & SERVER=$!
# Prints the package name only if the server serves this worktree; another worktree's answers 403.
curl -sf --retry 20 --retry-delay 1 --retry-connrefused \
  "http://127.0.0.1:$PORT/@fs$PWD/frontend/package.json" | grep '"name": "calvin-frontend"' &&
  DESIGN_SHOTS_PLAYWRIGHT='npx --prefix frontend --no-install playwright' \
    design-shots shoot "http://127.0.0.1:$PORT" --page /ui-gallery.html \
    --out "$(git rev-parse --git-dir)/design-shots/after"
kill "$SERVER"
```

[DESIGN.md](DESIGN.md) "Seeing it run" lists the gallery pages; use your free port in place of its 5179.

The Desktop E2E CI job runs as shards, each with its own `timeout-minutes` cap in
`.github/workflows/e2e.yml`: a cancelled shard with no failed test hit that cap, not a failure.

**Private data.** Never read, print or commit `data/`, `backend/data/` (DB, images, plugins,
`kiosk-signing.key`, `setup-code.txt`), `docker/.env`, `.env*`, `.beads/` or `.dolt/`.

**Host-acting routes.** In `backend/app/api/routes/system.py`: `/update`, `/display/power/*`,
`/display/timeout/configure`, `/reload-ui`, `/restart-frontend`, `/restart-backend`, `/reboot`.
The same goes for `backend/app/services/display_*` and `scripts/`. Tests stub these, in the
browser by route interception as the a11y suite does. Never call them for real.

**Public repo.** Keep these out of commits and PR text: secrets, setup codes, signing keys,
API keys, real hostnames, IPs, home-directory paths, calendar or photo data, and AI attribution
(CI rejects it). Security issues go through [SECURITY.md](SECURITY.md), never a public issue.
Never describe a weakness in a commit, PR or comment. Beads issues are private: never point a beads remote
at this repo, and do not copy issue or report text into it.

**Highest-risk paths** (a mistake here hurts most; take extra care and add tests):
`backend/app/security/`, `api/routes/{auth,system,backup,security,kiosks}.py`,
`services/backup/`, `services/kiosk_*.py`, `services/plugin_installer.py`,
`services/theme_installer.py`, `services/validation/`, `backend/alembic/`, `scripts/*.sh`
(run as root on the Pi) and `.gitignore` (it keeps the signing key, setup code and `.env` out of git).
The same goes for anything that changes the plugin contract (`api_version`, `PluginMetadata`,
`SUPPORTED_DISPLAY_KINDS`), since calvin-plugins depends on it.

**Where decisions live.** Design decisions are in `docs/design/` (including `frontend-doctrine.md`);
change them only when an issue says so. The plugin contract is in
`backend/app/plugins/definitions.py`, and the API contract snapshot is
`backend/tests/contract/openapi.json`, the source of `frontend/src/api/types.ts`.

## Routing

Tier by the paths and the kind of work: the highest that applies wins, in doubt one tier up. How many lanes run
never changes the tier. The `top` tier is off (`tiers` in `.bosun/project.toml`).

| work | tier | review |
|---|---|---|
| "Highest-risk paths" above, and anything that handles credentials, secrets or redaction, including `backend/app/utils/{ical_parser,redact}.py`, `backend/app/api/routes/calendar.py`, `backend/app/api/routes/plugins/instances.py` and `frontend/src/stores/auth.js` | deep | code review on deep; the owner approves the spec statements before merge when it touches security or saved data |
| the plugin contract; kiosk setup or update flow, also when only its tests change | deep | code review on deep; the contract and the update path are "Owner first" (Coordinator) |
| design judgment, an open design question, a diagnosis with unknown cause, a cross-cutting refactor | deep | code review on deep |
| `AGENTS.md`, `CLAUDE.md`, `.bosun/`, `.claude/`, `.agents/`, `orca.yaml` (they steer agents) | deep | code review on deep |
| `.github/workflows/`, `.github/actions/`, the release-please config and manifest | deep | code review on deep; "Owner first" (Coordinator) |
| docs, mechanical edits, and small, well-specified changes or tests, outside every path and kind of work above and not "Owner first" (Coordinator) | swift | code review on deep |
| everything else | standard | code review on deep |

A change a user sees also gets a design review beside the code review. A PR that touches a path above its
lane's tier fails review.

## Coordinator

**First turn.** More rules are in the private `bd` memories: never copy them into this repo, and where they disagree
with this file, this file wins. Read [CLAUDE.md](CLAUDE.md) "Gotchas" and "House rules", and
[DESIGN.md](DESIGN.md) before a UI lane.

**Base branch.** Lanes branch from `origin/develop`, but GitHub's default branch is `main`, and bosun takes its
base from this clone's `origin/HEAD`. `git symbolic-ref refs/remotes/origin/HEAD` must say
`refs/remotes/origin/develop`; if not, run `git remote set-head origin develop`. Never `set-head -a`: it goes
back to `main`.

**Every lane brief adds.**

- PR base `develop`; branch and PR title carry the issue id, e.g. `fix(frontend): ... (calvin-6yja)`.
- The tests to run by name, and a free `E2E_PORT` for Playwright.
- A renderer kind changes in both `rendererRegistry.js` and `SUPPORTED_DISPLAY_KINDS`; an API change
  regenerates `openapi.json` and `types.ts`.
- For a performance change that touches visuals: put an expensive effect behind the effects level, do not remove it.

**Opening lanes.** `orca.yaml` installs both sides in each worktree; allow several minutes. It fails, and no agent
starts, when an install fails or `bd` cannot find the project's issues.

**Standing decisions (owner).**

- Merge a lane PR once it is reviewed (no blocker or major left) and CI is green, except "Owner first" below.
  A PR on security or saved data also needs the owner's yes to its spec statements first. A yes counts only when the owner types it to you.
- Merge with the head pinned, and the PR up to date with `develop`. Lane PRs are squash-merged into `develop` with
  `bosun lane merge`, which deletes the branch.
- Mark a PR ready yourself, after the review, with `develop` merged in first, so that CI runs once and on the head
  that merges. A skipped check counts as passing, for GitHub and for `bosun lane merge`, and right after "ready" the
  draft's skipped results are still on that commit. So before every merge look at the newest CI run on the head:
  `gh run list --workflow ci.yml --event pull_request --commit <full head sha> --limit 1 --json status,conclusion`
  must say `completed` and `success`. `skipped`, or no run, means CI has not run: wait for it. For a PR into `main`,
  also check that the run has the job `Build Calvin Runtime Image (arm64, arm/v7)` with conclusion `success`.
- Nobody is told when the nightly full run or the image build on `develop`, the first arm build a change gets, fails.
  In your first turn and before a promotion, look at
  `gh run list --workflow ci.yml --branch develop --event workflow_dispatch --limit 3` and
  `gh run list --workflow docker-build.yml --branch develop --event push --limit 3`; a failure becomes an issue.
  `nightly.yml` starts only once it is on `main`; until then, or for a run now, use
  `gh workflow run ci.yml --ref develop`.
- `main` gets only the promote PR (the "Promote develop to main" action, run by hand) and release-please PRs,
  both as merge commits. A workflow opens them, so their CI waits until someone approves it on the PR page: merge
  only after that run is green. A release is the owner's decision ([docs/RELEASING.md](docs/RELEASING.md)).
  A PR that merges `main` back into `develop` after a release is a merge commit too: `gh pr merge --merge` with the
  head pinned, never `bosun lane merge`, which squashes.
  After each one, calvin-plugins bumps `CALVIN_REF`.
- A design change starts with a mock the owner picks from.
- Reviews: two rounds at most, by a fresh reviewer. What is left becomes issues, and the owner chooses.
- Reviewers run on opus: open them with `--tier deep`.
- GitHub does not flag a branch that is behind `develop`: check it yourself before a merge.
- Owner first: these need the owner's word before the merge, also when reviewed and green. The plugin contract
  (`api_version`, `PluginMetadata`, `SUPPORTED_DISPLAY_KINDS`); the kiosk update path; sudoers, systemd units or users
  in `scripts/`; CI workflows, release-please or the promote flow; removing or renaming a public API route.

**calvin-plugins.** Plugins live in that repo, with its own beads, its own `AGENTS.md` and PRs into `main`. A lane
opened here works only in this repo, so plugin work is never part of one: it needs its own bosun registration,
which is the owner's decision. Its CI tests against the Calvin release named in `CALVIN_REF`, so a plugin that
needs a new host feature waits for the next Calvin release.

## Builder

- "Checks", "Do not run", "Private data" and "Host-acting routes" above bind every lane.
- Open the PR as a draft and leave it one: the coordinator marks it ready.
- A bug fix ships with a test that fails without it.
- Stop only processes you started, by the pid you saved. Ports 5173 and 8000 may be the owner's: use others.
- Never start a container that boots systemd with the host's cgroups (`--cgroupns=host` or a `/sys/fs/cgroup`
  mount): it can end the desktop session. Leave such tests to CI.
- For a change a user sees, follow [DESIGN.md](DESIGN.md), check phone (390x844) and wall panel (1280x800) in light
  and dark, and add before and after screenshots of made-up data.

## Reviewer

Nothing here lowers a finding's level.

**Look at first.**

- Auth: a new route missing from `backend/app/security/route_policy.py`; the guest and share-link gates.
- Host-acting routes reachable without admin auth, or run unstubbed in a test.
- Plugin and theme install: untrusted packages, path traversal, pip dependencies.
- Backup and restore: secrets in an export, data lost on restore.
- Database writes without `retry_on_db_locked`; a relative `Path("data/...")` instead of `settings`.
- Frontend: a ref not unwrapped in a URL, raw `axios` in a store, mismatched renderer kinds.

**How to exercise a change.** CI has not run yet: a draft's skipped checks are neither a pass nor a finding. Run
the touched tests by name. The Playwright a11y and phone projects stub the
backend, so they need no server. Read host scripts and migrations; run only their tests, never on a real data dir.

**Also blockers here.** A host-acting route or script run for real; a bug fix without a test that fails without it;
AI attribution; a weakness or private detail in public text; a PR aimed at `main`; `openapi.json` and `types.ts` out
of step after an API change.

## Design reviewer

- [DESIGN.md](DESIGN.md) and [the doctrine](docs/design/frontend-doctrine.md) hold the decisions; an open design
  question goes to the owner.
- Check the wall panel and the phone, light and dark. Kiosks run WebKit, so check there as well as in Chromium.

<!-- BEGIN BEADS INTEGRATION v:1 profile:minimal hash:970c3bf2 -->
## Beads Issue Tracker

This project uses **bd (beads)** for issue tracking. Run `bd prime` to see full workflow context and commands.

### Quick Reference

```bash
bd ready              # Find available work
bd show <id>          # View issue details
bd update <id> --claim  # Claim work
bd close <id>         # Complete work
```

### Rules

- Use `bd` for ALL task tracking — do NOT use TodoWrite, TaskCreate, or markdown TODO lists
- Run `bd prime` for detailed command reference and session close protocol
- Use `bd remember` for persistent knowledge — do NOT use MEMORY.md files

**Architecture in one line:** issues live in a local Dolt DB; sync uses `refs/dolt/data` on your git remote; `.beads/issues.jsonl` is a passive export. See https://github.com/gastownhall/beads/blob/main/docs/SYNC_CONCEPTS.md for details and anti-patterns.

## Agent Context Profiles

The managed Beads block is task-tracking guidance, not permission to override repository, user, or orchestrator instructions.

- **Conservative (default)**: Use `bd` for task tracking. Do not run git commits, git pushes, or Dolt remote sync unless explicitly asked. At handoff, report changed files, validation, and suggested next commands.
- **Minimal**: Keep tool instruction files as pointers to `bd prime`; use the same conservative git policy unless active instructions say otherwise.
- **Team-maintainer**: Only when the repository explicitly opts in, agents may close beads, run quality gates, commit, and push as part of session close. A current "do not commit" or "do not push" instruction still wins.

## Session Completion

This protocol applies when ending a Beads implementation workflow. It is subordinate to explicit user, repository, and orchestrator instructions.

1. **File issues for remaining work** - Create beads for anything that needs follow-up
2. **Run quality gates** (if code changed) - Tests, linters, builds
3. **Update issue status** - Close finished work, update in-progress items
4. **Handle git/sync by active profile**:
   ```bash
   # Conservative/minimal/default: report status and proposed commands; wait for approval.
   git status

   # Team-maintainer opt-in only, unless current instructions forbid it:
   git pull --rebase
   bd dolt push
   git push
   git status
   ```
5. **Hand off** - Summarize changes, validation, issue status, and any blocked sync/commit/push step

**Critical rules:**
- Explicit user or orchestrator instructions override this Beads block.
- Do not commit or push without clear authority from the active profile or the current user request.
- If a required sync or push is blocked, stop and report the exact command and error.
<!-- END BEADS INTEGRATION -->
