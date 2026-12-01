---
name: run-local
description: Start Outpost locally — Postgres, backend, UI dev server — and sign in. Use to run or screenshot the app, or to check a change in the browser.
---

# Run Outpost locally

Three processes: Postgres in Docker, the backend on :8080, the UI dev server on
:4200 (it proxies `/api` to :8080). Note which of them were already running, so
step 6 stops only what you started.

If :8080 or :4200 already answers, find its holder with
`lsof -iTCP:<port> -sTCP:LISTEN`, and its folder with
`lsof -p <pid> | awk '$4=="cwd"'`. Reuse a backend whose `/healthz` returns
`200`, including one in Docker. If :4200 belongs to another checkout, start
`outpost-ui-alt` (:4201) in step 3 and use :4201 for the rest of this skill —
don't edit `.claude/launch.json`.

1. **Database.** `docker compose up -d db`. Done when
   `docker inspect -f '{{.State.Health.Status}}' outpost-db-1` prints `healthy`.

   The volume is the developer's own data. `scripts/seed.sql`,
   `demo/scripts/demo-setup.sql` and `demo/seed/seed.py` each wipe Projects — run
   one only when the user asks for fresh data.

2. **Backend.** `cd server && TZ=UTC ./gradlew bootRun` as a background shell
   command, with output to a log file. Done when
   `curl -s -o /dev/null -w '%{http_code}' http://localhost:8080/healthz` prints
   `200`; on any other outcome read the log for the first `Caused by`.

   - `TZ=UTC`: partition bounds are UTC, and a JVM in another zone has failed to
     start here.
   - A browser-preview launcher cannot execute `./gradlew`, which is why this is
     a shell command and not a `.claude/launch.json` entry.
   - Startup applies pending Flyway migrations to the developer's database. Say
     so in your report.

3. **UI.** Start `outpost-ui` from `.claude/launch.json` (`outpost-ui-alt` if
   :4200 is taken), or without a preview tool `cd ui && npx ng serve` (add
   `--port 4201`). Done when `http://localhost:4200` (or :4201) serves the
   login page.

4. **Sign in** at `http://localhost:4200`. A natively started backend creates no
   admin, so the accounts are whatever the database holds. One created by
   `docker compose up` has the admin from `OUTPOST_ADMIN_EMAIL` /
   `OUTPOST_ADMIN_PASSWORD` in `docker-compose.yml`; if that is rejected, ask the
   user to sign in.

5. **Find data.** Lists default to the last 14 days and the local telemetry may
   be older. Add `range=30d` or `range=all` to the URL before concluding a list
   is empty.

6. **Stop** what you started: the UI server, the process listening on :8080,
   and `docker compose stop db`.
