---
name: run-local
description: Start Outpost locally — Postgres, backend, UI dev server — and sign in. Use to run or screenshot the app, or to check a change in the browser.
metadata:
  internal: true
---

# Run Outpost locally

Three processes: Postgres in Docker, the backend on :8080, the UI dev server on
:4200 (it proxies `/api` to :8080). Note which of them were already running, so
step 6 stops only what you started — and never the backend on :8080.

The backend must run **this checkout's code**, or the check proves nothing. If
:8080 already answers, find its holder with `lsof -iTCP:8080 -sTCP:LISTEN` and
its folder with `lsof -p <pid> | awk '$4=="cwd"'`. Reuse it only when that
folder is this checkout's `server/`. Any other holder (a Docker container,
another checkout) stays running and is the **primary**: run this checkout as a
**second instance**, with the backend on :8081 and the UI on
`outpost-ui-api-8081` (:4202). If :4200 belongs to another checkout, start
`outpost-ui-alt` (:4201). Use the chosen ports for the rest of this skill, and
leave `.claude/launch.json` as it is.

**UI-only change** (`git diff origin/main --stat` touches nothing outside
`ui/`): any backend on :8080 runs code that's good enough, and its data makes
better screenshots than an empty throwaway database. Skip steps 1–2, start
`outpost-ui-alt` (:4201, proxied to :8080) and sign in there. The Docker image
may be older than `main`, so a 404 on an endpoint added since then comes from
the image, not from your change. Every write you click there (Resolve, Ignore,
a delete, a saved form) lands in the developer's own data: try a write on
something you created for the check, or ask the user first.

1. **Database.** In a checkout of `main`, use the developer's database:
   `docker compose up -d db`. Done when
   `docker inspect -f '{{.State.Health.Status}}' outpost-db-1` prints `healthy`.
   The volume is the developer's own data. `demo/seed/seed.py` wipes every
   Project — run it only when the user asks for fresh data.

   In a `.claude/worktrees/*` checkout, start a **throwaway database** instead.
   The shared volume holds migrations from other unmerged branches, and Flyway
   refuses to start on one this branch lacks (`Migration checksum mismatch`,
   `not resolved locally`); this branch's own migrations would also land in
   the developer's data. Pick a free port from 5434 upwards:

   ```sh
   docker run -d --rm --name outpost-<worktree-name> -e POSTGRES_USER=outpost \
     -e POSTGRES_PASSWORD=outpost -e POSTGRES_DB=outpost -p 5434:5432 postgres:17-alpine
   ```

   Done when `docker exec outpost-<worktree-name> pg_isready -U outpost` succeeds.

2. **Backend.** `cd server && TZ=UTC ./gradlew bootRun` as a background shell
   command, with output to a log file. Done when
   `curl -s -o /dev/null -w '%{http_code}' http://localhost:8080/healthz` prints
   `200`; on any other outcome read the log for the first `Caused by`.

   - `TZ=UTC`: partition bounds are UTC, and a JVM in another zone has failed to
     start here.
   - A browser-preview launcher cannot execute `./gradlew`, which is why this is
     a shell command and not a `.claude/launch.json` entry.
   - Throwaway database: prefix
     `OUTPOST_DB_URL=jdbc:postgresql://localhost:<port>/outpost
     OUTPOST_ADMIN_EMAIL=admin@local OUTPOST_ADMIN_PASSWORD=change-me
     OUTPOST_PUBLIC_URL=http://localhost:<ui-port>`. The admin is seeded into
     the empty database, and links the app generates (DSNs, invitations) point
     at the UI port.
   - Developer's database: startup applies pending Flyway migrations to it.
     Say so in your report.
   - The backend serves no UI bundle, so app routes such as `/issues` return
     404 on the backend port. Open pages on the UI port; use the backend port
     for the API and response headers only.
   - Second instance: prefix `OUTPOST_MANAGEMENT_PORT=9091` (the primary
     holds :9090), add
     `--args='--server.port=8081 --outpost.uptime.enabled=false'` and poll
     :8081. Outpost assumes one instance per database (ADR-0001), so the
     primary keeps probing Uptime Monitors and this one stays quiet.

3. **UI.** Start the first free entry from `.claude/launch.json`, in order
   `outpost-ui` (:4200), `outpost-ui-alt` (:4201), then `outpost-ui-4203`
   through `outpost-ui-4209`; a second instance uses `outpost-ui-api-8081`
   (:4202). A port is free when `lsof -nP -iTCP:<port> -sTCP:LISTEN` prints
   nothing. The range covers parallel worktree sessions, so the file stays
   as it is. Without a preview tool, run `cd ui && npx ng serve --port <port>`
   (prefix `OUTPOST_API_PORT=8081` for a second instance). Done when the UI
   port serves the login page.

4. **Sign in** on the UI port. On a throwaway database, use the admin from
   the env vars in step 2. Otherwise a natively started backend creates no
   admin, so the accounts are whatever the database holds. One created by
   `docker compose up` has the admin from `OUTPOST_ADMIN_EMAIL` /
   `OUTPOST_ADMIN_PASSWORD` in `docker-compose.yml`; if that is rejected, ask the
   user to sign in.

5. **Find data.** Lists default to the last 14 days and the local telemetry may
   be older. Add `range=30d` or `range=all` to the URL before concluding a list
   is empty.

6. **Stop** what you started, except the backend on :8080: the UI server, a
   second instance on :8081 and its throwaway database
   (`docker stop outpost-<worktree-name>`, `--rm` deletes it).

   **Never stop the backend on :8080**, even one you started, unless the user
   asks in words (e.g. runs `/restart-backend`). Leave it and the database it
   reads running, and report its PID, log file and database container so the
   user can stop them.
