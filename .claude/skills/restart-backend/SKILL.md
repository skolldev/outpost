---
name: restart-backend
description: Rebuild this checkout's backend and run it on :8080, taking the port over from whatever Outpost instance holds it.
disable-model-invocation: true
metadata:
  internal: true
---

# /restart-backend

Put **this checkout's** backend on :8080, freshly built. Whatever Outpost
instance holds :8080 now (a Docker container, another checkout's `bootRun`, an
earlier run of this one) is stopped, not worked around: no second instance on
:8081. Done when :8080 answers `/healthz` with `200` from a `java` process
whose cwd is this checkout's `server/`.

## 1. Free :8080

List the holder, with its command and cwd:

```sh
for p in $(lsof -tiTCP:8080 -sTCP:LISTEN); do
  echo "$p $(ps -p $p -o comm=)"; lsof -p $p | awk '$4=="cwd"{print $NF}'
done
```

Stop each holder by what it is:

- **`com.docker.backend`**: Docker Desktop is publishing the port for a
  container. Signalling that PID kills Docker itself, so find the container
  with `docker ps --format '{{.Names}} {{.Image}} {{.Ports}}' | grep ':8080->'`
  and stop it with `docker stop -t 60 <name>` (60s covers the ingest drain). Note
  the name and the checkout it came from
  (`docker inspect -f '{{index .Config.Labels "com.docker.compose.project.working_dir"}}' <name>`)
  for the report.
- **`…/bin/java` with cwd ending in `/server`**: an Outpost `bootRun`, of this or
  another checkout. `kill <pid>`; its Gradle wrapper exits with it.
- **Anything else**: not Outpost. Leave it and ask the user before going on.

A killed `bootRun` lets go of :8080 first but keeps the management port :9090
while it shuts down (about 20s), and a new start in that window fails with
`Port 9090 was already in use`. So wait for each killed PID to exit:

```sh
for i in $(seq 1 90); do kill -0 <pid> 2>/dev/null || break; sleep 1; done
```

Step done when `lsof -iTCP:8080 -iTCP:9090 -sTCP:LISTEN` prints nothing.

## 2. Database

`docker compose up -d db` from the repo root; ready when
`docker inspect -f '{{.State.Health.Status}}' outpost-db-1` prints `healthy`.

Record the migrations this start will apply to the developer's database, for
the report:

```sh
docker exec outpost-db-1 psql -U outpost -tAc "select max(version::int) from flyway_schema_history where success"
ls server/src/main/resources/db/migration | sort -V | tail -5
```

In a `.claude/worktrees/*` checkout the shared volume can hold migrations this
branch lacks and Flyway refuses to start; use the throwaway database from
`.claude/skills/run-local/SKILL.md` step 1 instead.

## 3. Build and start

As a background shell command (it never exits on its own):

```sh
cd server && TZ=UTC ./gradlew bootRun > /tmp/outpost-backend-8080.log 2>&1
```

`TZ=UTC` because partition bounds are UTC and a JVM in another zone has failed
to start here. `bootRun` compiles first, so this is the rebuild.

## 4. Confirm

Poll until healthy or failed:

```sh
for i in $(seq 1 300); do
  c=$(curl -s -o /dev/null -w '%{http_code}' http://localhost:8080/healthz || true)
  [ "$c" = 200 ] && break
  grep -qE 'APPLICATION FAILED|BUILD FAILED|FAILURE:' /tmp/outpost-backend-8080.log && { grep -m3 'Caused by' /tmp/outpost-backend-8080.log; exit 1; }
  sleep 1
done; echo "healthz=$c"
```

On failure, report the first `Caused by` and stop. On `200`, rerun the holder
listing from step 1 and check it is `…/bin/java` with this checkout's
`server/` as cwd. Then read the migration lines from the log:
`grep -E 'Migrating schema|Successfully applied|Started OutpostApplication' /tmp/outpost-backend-8080.log`.

## 5. Report

- :8080 healthy, serving this checkout (branch and short SHA).
- What was stopped, and for a container how to bring it back:
  `docker start <name>` (only once this backend is stopped, as both need :8080).
  Other checkouts' instances that are stopped are worth naming, as the user may
  have been using them.
- Migrations applied to the developer's database (from → to), or none.
- The UI dev server on :4200 proxies to :8080, so it now talks to this backend.
- Log: `/tmp/outpost-backend-8080.log`.
