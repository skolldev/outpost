# Outpost

Self-hosted error tracking / observability (Sentry-compatible ingest): issues,
logs, traces, releases, uptime monitoring.

## Layout

- `server/` — Spring Boot 4 / Java 25 backend
- `ui/` — Angular 22 frontend
- `tui/` — the Outpost TUI, a terminal interface (TypeScript, Ink 8, Node ≥22.19).
  Read ADR-0057 and ADR-0058 before changing it; it shares no code with `ui/`

Read `server/CLAUDE.md` or `ui/CLAUDE.md` before proposing or changing
anything in that tree. Each loads by itself only once a file there is opened
with Read, Edit or Write, which shell reads (`cat`, `grep`) don't trigger.
- `demo/seed/` — Python seeder that fills a local instance with realistic
  telemetry; **not part of the product** — don't model conventions on it
- `site/` — Astro landing page and documentation (getoutpost.dev), deployed by
  Cloudflare on merge to `main`; **not part of the product**. See
  `site/README.md`, and read `site/CLAUDE.md` before writing docs
- `docker-compose.yml` — Outpost (published image) + local Postgres;
  `compose.build.yml` overrides it to build from source

## Verify

- Backend: `server/scripts/check.sh [task…]` (default `check`; Testcontainers,
  so Docker must be running) prints one line on success, or each failing test
  with its message and `dev.outpost` frame, and exits with Gradle's status.
  It fetches `origin/main` as it runs and adds one line when the branch is
  behind it; offline, the fetch fails silently.
  Full log in `server/build/check.log`. `server/scripts/check.sh compileJava`
  for a quick compile check.
- Frontend typecheck/build: `cd ui && npx tsc --noEmit -p tsconfig.app.json`
  (+ `-p tsconfig.spec.json`) and `npx ng build --configuration development`.
- Frontend tests: Wallaby is the working loop (details in `ui/CLAUDE.md`).
  `cd ui && pnpm -s test:report [--include <spec>]` runs the suite once and
  prints one line, or each failing test with its message and spec line. Use
  it where Wallaby isn't connected, and before opening a PR.
- TUI: `cd tui && pnpm install && pnpm check` type-checks, lints, checks formatting
  and runs the tests (they need `openssl`). `pnpm start` builds and runs it; it needs
  an interactive terminal, and `OUTPOST_URL` and `OUTPOST_TOKEN` skip the sign-in.
  `pnpm check:packed` installs the npm package into a temporary folder and starts it.
- Site: `cd site && pnpm install && pnpm build && pnpm test && pnpm check:docs`.
- Before opening a PR, run the `pr-video` skill: it records an annotated
  walkthrough of a user-visible change, which the PR attaches with
  `gh pr create --attach`.
- Diff and review against `origin/main` (fetched at session start); local
  `main` is often behind.

## Wire contract

All API JSON is **snake_case**: the backend serializes Java records via a
global Jackson `SNAKE_CASE` strategy, and `ui/src/app/core/models.ts` mirrors
the JSON field names verbatim. When adding an endpoint, the record DTO on the
server and the interface in `models.ts` must line up field for field.

## Documentation

A PR that changes behaviour described in `site/src/content/docs/` updates those
pages in the same PR, inside `since` and `until` blocks so that nothing
unreleased goes live (`site/CLAUDE.md`).

## Changelog entries

Every PR must add a file under `.changelog/` (CI checks it; Dependabot PRs and
PRs that only touch `site/` are exempt). Agents have no TTY, so pass all flags,
from `ui/`:

```sh
pnpm changelog add --type fixed -m "Outpost now starts correctly when the server's time zone is not UTC."
pnpm changelog add --empty   # refactors, tests, tooling, deps: nothing user-facing
```

Add one entry per distinct user-visible change, each with its own `--type`
(`added`, `changed`, `deprecated`, `removed`, `fixed`, `security`). Server
changes count too. Write each summary to the release-note rules in
`CODING_STANDARDS.md`.

`pnpm changelog generate` writes `ui/public/CHANGELOG.md`. Only a release PR
runs it, through the "Prepare release" workflow or `pnpm release` (ADR-0042);
leave it out of feature PRs. The tool lives in
`ui/tools/changelog` (`pnpm test:tools`).

## Agent skills

### Issue tracker

Before any `gh issue` command, read `docs/agents/issue-tracker.md`: plain `--comments` prints nothing.

### Triage labels

Triage uses the five canonical labels with their default names. See `docs/agents/triage-labels.md`.

### Domain docs

Domain documentation uses the single-context layout. See `docs/agents/domain.md`.
