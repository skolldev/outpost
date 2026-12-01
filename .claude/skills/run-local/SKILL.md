---
name: run-local
description: Start Outpost locally — Postgres, backend, UI dev server — and sign in. Use to run or screenshot the app, or to check a change in the browser.
metadata:
  internal: true
---

# Run Outpost locally

Three processes: Postgres in Docker, the backend on :8080, the UI dev server on
:4200 (it proxies `/api` to :8080). Note which of them were already running, so
step 6 stops only what you started.

The backend must run **this checkout's code**, or the check proves nothing. If
:8080 already answers, find its holder with `lsof -iTCP:8080 -sTCP:LISTEN` and
its folder with `lsof -p <pid> | awk '$4=="cwd"'`. Reuse it only when that
folder is this checkout's `server/`. Any other holder (a Docker container,
another checkout) stays running and is the **primary**: run this checkout as a
**second instance**, with the backend on :8081 and the UI on
`outpost-ui-api-8081` (:4202). If :4200 belongs to another checkout, start
`outpost-ui-alt` (:4201). Use the chosen ports for the rest of this skill, and
leave `.claude/launch.json` as it is.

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
   - Second instance: add
     `--args='--server.port=8081 --outpost.uptime.enabled=false'` and poll
     :8081. Outpost assumes one instance per database (ADR-0001), so the
     primary keeps probing Uptime Monitors and this one stays quiet.

3. **UI.** Start `outpost-ui` from `.claude/launch.json` (`outpost-ui-alt` if
   :4200 is taken, `outpost-ui-api-8081` for a second instance), or without a
   preview tool `cd ui && npx ng serve` (add `--port 4201`, or prefix
   `OUTPOST_API_PORT=8081` and add `--port 4202`). Done when the UI port
   serves the login page.

4. **Sign in** on the UI port. A natively started backend creates no
   admin, so the accounts are whatever the database holds. One created by
   `docker compose up` has the admin from `OUTPOST_ADMIN_EMAIL` /
   `OUTPOST_ADMIN_PASSWORD` in `docker-compose.yml`; if that is rejected, ask the
   user to sign in.

5. **Find data.** Lists default to the last 14 days and the local telemetry may
   be older. Add `range=30d` or `range=all` to the URL before concluding a list
   is empty.

6. **Stop** what you started: the UI server, the backend you started (on :8080
   or :8081), and `docker compose stop db` if the database was not already
   running.
