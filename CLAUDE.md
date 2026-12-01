# Outpost

Self-hosted error tracking / observability (Sentry-compatible ingest): issues,
logs, traces, releases, uptime monitoring.

## Layout

- `server/` — Spring Boot 4 / Java 25 backend (see `server/CLAUDE.md`)
- `ui/` — Angular 22 frontend (see `ui/CLAUDE.md`)
- `demo/` — sample apps that generate telemetry for local testing; **not part
  of the product** — don't model conventions on it
- `docker-compose.yml` — local Postgres
- `scripts/` — dev helper scripts

## Verify

- Backend: `cd server && ./gradlew test` (Testcontainers — Docker must be
  running). `./gradlew compileJava` for a quick compile check.
- Frontend typecheck/build: `cd ui && npx tsc --noEmit -p tsconfig.app.json`
  (+ `-p tsconfig.spec.json`) and `npx ng build --configuration development`.
- Frontend tests: Wallaby is the working loop (details in `ui/CLAUDE.md`).
  `cd ui && npx ng test --watch=false` runs the whole suite once — use it
  where Wallaby isn't connected, and before opening a PR.
- Diff and review against `origin/main` (fetched at session start); local
  `main` is often behind.

## Wire contract

All API JSON is **snake_case**: the backend serializes Java records via a
global Jackson `SNAKE_CASE` strategy, and `ui/src/app/core/models.ts` mirrors
the JSON field names verbatim. When adding an endpoint, the record DTO on the
server and the interface in `models.ts` must line up field for field.

## Changelog entries

Every PR must add a file under `.changelog/` (CI checks it; Dependabot PRs are
exempt). Agents have no TTY, so pass all flags, from `ui/`:

```sh
pnpm changelog add --type fixed -m "Outpost now starts correctly when the server's time zone is not UTC."
pnpm changelog add --empty   # refactors, tests, tooling, deps: nothing user-facing
```

Add one entry per distinct user-visible change, each with its own `--type`
(`added`, `changed`, `deprecated`, `removed`, `fixed`, `security`). Server
changes count too.

Each summary is a release note read by Outpost users (developers and ops people
reading issues, logs, traces and uptime) on the "What's new" page:

- Say what they will notice in the app, using the names on screen (Issues,
  Last hour, uptime monitor).
- Write a full present-tense sentence whose subject is the thing that changed.
  "now" marks new behaviour, "no longer" marks a fix.
- Make it land on the first read: everyday words, one idea per sentence, a
  second sentence where a colon or trailing clause would go.
- Pin a general change to one concrete case ("such as from Issues to Logs").
- Claim only what you have seen the app do.
- Give every sentence a difference the user will notice; behaviour that stays
  the same gets no sentence.

`pnpm changelog generate` writes `ui/public/CHANGELOG.md` and is a manual
release step; leave it out of feature PRs. The tool lives in
`ui/tools/changelog` (`pnpm test:tools`).

## Agent skills

### Issue tracker

Issues and PRDs are tracked in GitHub Issues using the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Triage uses the five canonical labels with their default names. See `docs/agents/triage-labels.md`.

### Domain docs

Domain documentation uses the single-context layout. See `docs/agents/domain.md`.
