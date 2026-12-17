<div align="center">

<img src="docs/images/logo.png" alt="" width="88" height="88">

# Outpost

**Error tracking you can actually host.**

<a href="https://github.com/skolldev/outpost/actions/workflows/ci.yml"><img src="https://github.com/skolldev/outpost/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
<a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-blue.svg" alt="License: AGPL v3"></a>
<a href="server/build.gradle"><img src="https://img.shields.io/badge/java-25-orange.svg" alt="Java 25"></a>
<a href="ui/package.json"><img src="https://img.shields.io/badge/angular-22-dd0031.svg" alt="Angular 22"></a>

[getoutpost.dev](https://getoutpost.dev)

</div>

Outpost speaks the Sentry SDK protocol, stores everything in one PostgreSQL database, and
runs as a single container next to it, with no Kafka, Redis, ClickHouse or object store. It
covers issues, logs, traces, performance, releases and uptime.

You need Docker. The bundled `docker-compose.yml` pulls the published image and a local
Postgres:

```bash
git clone https://github.com/skolldev/outpost.git && cd outpost
docker compose up -d          # http://localhost:8080, sign in as admin@local / change-me
```

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/screens/issues-dark.webp">
  <img src="docs/images/screens/issues-light.webp" alt="The Outpost issue list: grouped errors with severity, event and user counts, environments, and a 14-day sparkline.">
</picture>

---

## Features

|                      |                                                                                                                                              |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| **Errors**           | Events grouped into issues per project. Stack traces mapped back to your source, breadcrumbs, request and user context, attachments, triage. |
| **Logs**             | Search by level or attribute, or watch them live. Each record links to the trace it came from.                                               |
| **Tracing**          | Follow one request as a waterfall across services, with errors pinned to the span that raised them.                                          |
| **Performance**      | Transactions grouped by name, with throughput, total time and p50 / p95 / p99. Filter by release to see what a deploy changed.               |
| **Releases**         | Upload source maps with `sentry-cli`. Minified frames are matched by Debug ID, so hashed filenames don't matter.                             |
| **Uptime**           | Check a URL on a schedule and open an incident when it goes down. 90 days of availability per monitor.                                       |
| **Notifications**    | Microsoft Teams and a [generic JSON webhook](docs/notifications/generic-json-payload.md) for new issues and incidents, per project.          |
| **Coding agents**    | An MCP endpoint, and the same tools over plain HTTP, so an agent can read issues, logs and traces with a read-only API token.                |
| **Users and access** | Admin and Member roles, revocable per-project DSN keys, scoped API tokens for `sentry-cli` and agents.                                       |
| **Data retention**   | Optionally delete telemetry older than a set number of days.                                                                                 |

Project, environment and time-range filters live in the URL, so whatever you are looking at
is a link.

## Send telemetry

Outpost uses the Sentry SDKs. Create a project under **Settings → Projects**, copy the DSN
it shows you, and put it in your existing Sentry configuration:

```diff
  Sentry.init({
-   dsn: "https://abc123@o42.ingest.sentry.io/1337",
+   dsn: "http://<project-key>@localhost:8080/<project-id>",
    tracesSampleRate: 1.0,
  });
```

```yaml
# Spring Boot (application.yml)
sentry:
  dsn: http://<project-key>@localhost:8080/<project-id>
  environment: production
  release: my-api@1.4.0
  traces-sample-rate: 1.0
```

Environments and releases are created on first ingest. There is nothing to register up
front.

### Or load demo data

`demo/seed/seed.py` fills a local instance with a month of errors, logs, traces, releases
and uptime history from a fictional company, sent through the real ingest API. It deletes
every project first.

```bash
python3 demo/seed/seed.py           # add --live to keep traffic flowing
```

[`demo/seed/README.md`](demo/seed/README.md) describes the data and where to look.

### Connect a coding agent

Create an API token with the `telemetry:read` scope under **Settings → API tokens**, then
add Outpost to your MCP client:

```json
{
  "mcpServers": {
    "outpost": {
      "type": "http",
      "url": "https://outpost.example.com/mcp",
      "headers": { "Authorization": "Bearer <api-token>" }
    }
  }
}
```

For agents without MCP, the same tools are served over plain HTTP;
[`skills/outpost-agent-api`](skills/outpost-agent-api/SKILL.md) shows how to call them.

### Watch from the terminal

The Outpost TUI shows unresolved issues and live logs in a terminal you leave open beside
other work, and resolves or mutes an issue with one key. It needs Node 22.19 or later and
Outpost 0.5.0 or later:

```bash
npx @skolldev/outpost            # try it
npm install -g @skolldev/outpost # or install the `outpost` command
```

On the first start it asks for the address of your Outpost and an API token, and opens the
page that creates one. [`tui/README.md`](tui/README.md) has the details.

## Compatibility

Outpost implements the parts of the Sentry protocol its features need:

| Endpoint                                                        | Status                                                                                                                                                  |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /api/{project}/envelope/`                                 | Errors, transactions, streamed spans (v2 `span` items, the JS SDK v11 default), logs, attachments. Client reports are accepted and counted, not stored. |
| `POST /api/0/.../chunk-upload/`, `.../artifactbundle/assemble/` | `sentry-cli` source map upload                                                                                                                          |
| `POST /api/{project}/security/`, `/minidump/`                   | Not implemented (`404`)                                                                                                                                 |

"Sentry-compatible" means SDK ingest and `sentry-cli` uploads work. It is **not** a
drop-in replacement for the Sentry API or feature set: there is no session replay,
profiling, cron monitoring, code owners or issue-tracker integration.

## Limitations

Outpost is built for individuals and small teams.

- Single instance only: no high availability and no replicas. A deploy stops it and starts
  it again, and telemetry sent in between is lost unless the SDK retries.
- No guaranteed delivery. Telemetry is acknowledged before it is saved, so a crash or a
  shutdown that overruns its timeout can lose it. When Outpost falls behind, SDKs are told
  to back off.
- One tenant. Everyone on an installation sees all of its projects, so separate teams run
  separate installations.

## Deploy

Images are published to
[`ghcr.io/skolldev/outpost`](https://github.com/skolldev/outpost/pkgs/container/outpost).

**Pin a minor version in production,** such as `ghcr.io/skolldev/outpost:0.5`, which
follows that line's patch releases. Before 1.0 a new minor version may change behaviour.
`:latest` is fine for trying Outpost out.

**Upgrading.** Any version upgrades directly to any newer one, so skipping versions is
fine. Migrations only go forward and downgrades are not supported, so back up Postgres
first. Only the latest version receives fixes.

Before you deploy:

- **Run one instance.** Keep `replicas: 1` and a `Recreate` strategy. A deploy is
  stop-then-start, with no rolling update.
- **Allow 60 seconds to shut down.** Outpost drains accepted telemetry on SIGTERM, and
  Docker's default 10-second stop timeout cuts that short. Raise `stop_grace_period`
  (Compose) or `terminationGracePeriodSeconds` (Kubernetes).
- **Serve it from the host root.** Give it its own subdomain, not a URL sub-path.

### Docker Compose

Nothing to clone or build:

```yaml
# compose.yml
services:
  outpost:
    image: ghcr.io/skolldev/outpost:0.5 # follows 0.5.x patch releases
    restart: unless-stopped
    ports: ["8080:8080"]
    environment:
      OUTPOST_DB_URL: jdbc:postgresql://db:5432/outpost
      OUTPOST_DB_USER: outpost
      OUTPOST_DB_PASSWORD: <strong-password>
      OUTPOST_PUBLIC_URL: https://outpost.example.com
      OUTPOST_ADMIN_EMAIL: you@example.com
      OUTPOST_ADMIN_PASSWORD: <strong-password>
    stop_grace_period: 60s
    depends_on: { db: { condition: service_healthy } }

  db:
    image: postgres:17-alpine
    restart: unless-stopped
    environment:
      {
        POSTGRES_DB: outpost,
        POSTGRES_USER: outpost,
        POSTGRES_PASSWORD: <strong-password>,
      }
    volumes: ["outpost-pg:/var/lib/postgresql/data"]
    healthcheck: { test: ["CMD-SHELL", "pg_isready -U outpost"], interval: 5s }

volumes: { outpost-pg: {} }
```

Put a TLS proxy (Caddy, Traefik, nginx) in front of port 8080 and set `OUTPOST_PUBLIC_URL`
to the URL it serves. That value appears in the DSNs shown in the UI and in notification
links. If the proxy buffers responses, exempt `/api/internal/logs`: it is a Server-Sent
Events stream, and buffering stalls the live log tail.

Back up the `outpost-pg` volume. That volume is the entire installation.

### Kubernetes

There are no manifests in the repo. This is the minimal shape. Provision Postgres however
you normally do, such as a managed database or CloudNativePG.

```yaml
apiVersion: apps/v1
kind: Deployment
metadata: { name: outpost }
spec:
  replicas: 1 # single instance: do not scale up
  strategy: { type: Recreate } # avoid two instances running during rollout
  selector: { matchLabels: { app: outpost } }
  template:
    metadata: { labels: { app: outpost } }
    spec:
      terminationGracePeriodSeconds: 60 # the ingest drain needs it; the 30s default cuts it short
      containers:
        - name: outpost
          image: ghcr.io/skolldev/outpost:0.5
          ports: [{ containerPort: 8080 }]
          env:
            - {
                name: OUTPOST_DB_URL,
                value: "jdbc:postgresql://<postgres-host>:5432/outpost",
              }
            - { name: OUTPOST_DB_USER, value: outpost }
            - { name: OUTPOST_PUBLIC_URL, value: "https://outpost.example.com" }
            - { name: OUTPOST_ADMIN_EMAIL, value: "you@example.com" }
            - name: OUTPOST_DB_PASSWORD
              valueFrom: { secretKeyRef: { name: outpost, key: db-password } }
            - name: OUTPOST_ADMIN_PASSWORD
              valueFrom:
                { secretKeyRef: { name: outpost, key: admin-password } }
          livenessProbe: { httpGet: { path: /healthz, port: 8080 } }
          readinessProbe: { httpGet: { path: /readyz, port: 8080 } }
```

Add a `Secret` named `outpost` holding `db-password` and `admin-password`, a `Service` on
8080, and an Ingress routing `/` to it with TLS. If the ingress controller buffers
responses, turn that off for `/api/internal/logs` so the live log tail streams.

## Throughput

Rates Outpost sustained in local benchmarks from July and October 2026:

| Signal       | Sustained rate               |
| ------------ | ---------------------------- |
| Errors       | ≥1,600 events / second       |
| Transactions | ≥1,600 transactions / second |
| Log records  | ≥32,000 records / second     |

Measured on a 14-core laptop with a 2 GB heap, PostgreSQL in a container, default settings
and one project, with the load generator on the same machine. Your hardware will differ, so
run the benchmark yourself:

```bash
cd server && ./gradlew ingestBenchmark
```

[`docs/performance/measuring-ingest.md`](docs/performance/measuring-ingest.md) covers the
method. In production, watch the ingest queue depth on `/actuator/prometheus`: if it keeps
rising, Outpost is not keeping up and SDKs are being told to back off.

## Configuration

All configuration is environment variables.

| Variable                                         | Default                                    | What                                                                                          |
| ------------------------------------------------ | ------------------------------------------ | --------------------------------------------------------------------------------------------- |
| `OUTPOST_DB_URL`                                 | `jdbc:postgresql://localhost:5432/outpost` | Postgres JDBC URL                                                                             |
| `OUTPOST_DB_USER`                                | `outpost`                                  | Database user                                                                                 |
| `OUTPOST_DB_PASSWORD`                            | `outpost`                                  | Database password                                                                             |
| `OUTPOST_PUBLIC_URL`                             | `http://localhost:8080`                    | Public URL of this instance, used in the DSNs shown in the UI and in notification links       |
| `OUTPOST_ADMIN_EMAIL`                            | none                                       | Admin account created on first run                                                            |
| `OUTPOST_ADMIN_PASSWORD`                         | none                                       | Admin account created on first run                                                            |
| `OUTPOST_INGEST_MAX_ENVELOPE_WIRE_BYTES`         | `4194304` (4 MiB)                          | Largest request read before decoding; uncompressed requests use the smaller of both limits    |
| `OUTPOST_INGEST_MAX_ENVELOPE_DECOMPRESSED_BYTES` | `20971520` (20 MiB)                        | Largest decoded envelope; uncompressed requests use the smaller of both limits                |
| `OUTPOST_INGEST_SPOOL_DIRECTORY`                 | `${java.io.tmpdir}/outpost-ingest`         | Where accepted envelopes wait to be processed; not durable storage                            |
| `OUTPOST_INGEST_QUEUE_CAPACITY`                  | `50000`                                    | Envelopes buffered before SDKs are told to back off                                           |
| `OUTPOST_INGEST_MAX_BATCH`                       | `500`                                      | Envelopes a worker takes from the queue at once                                               |
| `OUTPOST_INGEST_MAX_BATCH_ROWS`                  | `5000`                                     | Rows (events, log records, transactions, spans) written per database transaction              |
| `OUTPOST_INGEST_SHUTDOWN_TIMEOUT`                | `25s`                                      | How long shutdown waits to process accepted telemetry                                         |
| `OUTPOST_INGEST_SPOOL_MAX_AGE`                   | `1h`                                       | How long an untouched spool file lives before it is deleted; must exceed the shutdown timeout |
| `OUTPOST_INGEST_SPOOL_SWEEP_INTERVAL`            | `5m`                                       | How often the spool directory is swept for orphaned files                                     |
| `OUTPOST_SHUTDOWN_PHASE_TIMEOUT`                 | `30s`                                      | How long Spring allows each phase of graceful shutdown                                        |

**Health:** `GET /healthz` (liveness) and `GET /readyz` (readiness, checks the database),
both on 8080. **Metrics:** `/actuator/prometheus` on management port 9090, which is not
published by default. Queue depth, queueing delay and processing time are exported there.

## Development

| Path        | What                                                                                                    |
| ----------- | ------------------------------------------------------------------------------------------------------- |
| `server/`   | Spring Boot 4 / Java 25 backend (Gradle). Ingest, processing and query API. Plain JDBC, Flyway, no ORM. |
| `ui/`       | Angular 22 frontend (pnpm). Standalone components, signals, Tailwind v4, spartan/ui.                    |
| `tui/`      | Outpost TUI, a terminal interface for Issues and live Log Records (TypeScript, Ink, pnpm).              |
| `demo/`     | Demo data seeder. Not part of the product.                                                              |
| `site/`     | Landing page at getoutpost.dev (Astro). Not part of the product.                                        |
| `docs/adr/` | Architecture decision records.                                                                          |

Start Postgres, then run each side natively:

```bash
docker compose up -d db

cd server && ./gradlew bootRun          # API on :8080
cd ui && pnpm install && pnpm start     # dev server on :4200, proxies /api to :8080
```

You need Node 24.15 or later. Gradle provisions the Java 25 toolchain.

**Tests**

```bash
cd server && ./gradlew test    # integration tests via Testcontainers, needs Docker
cd ui && pnpm test
```

**Running your own build in the container.** `docker-compose.yml` runs the published image.
To run your changes, add the `compose.build.yml` override, which builds the UI and server
from this checkout. `docker compose restart` does _not_ pick up code changes; rebuild and
recreate:

```bash
docker compose -f docker-compose.yml -f compose.build.yml up -d --build outpost
```

A plain `docker compose up -d` goes back to the published image.

## Documentation

- [Architecture decision records](docs/adr/): why one instance, why only Postgres, why
  best-effort ingest
- [Domain glossary](CONTEXT.md): the vocabulary used in the code and the UI
- [Notification payloads](docs/notifications/): generic JSON and Teams Adaptive Card formats
- [Performance](docs/performance/): how ingest and query speed are measured

## Contributing

Issues and pull requests are welcome. CI runs lint, format check, build and tests for
`ui/`, `server/` and `tui/`, so run those locally first. Conventions for each side are in
`server/CLAUDE.md` and `ui/CLAUDE.md`.

Every PR adds a changelog entry: run `pnpm changelog` in `ui/`, or
`pnpm changelog add --empty` when nothing user-facing changed. PRs that only touch
`site/` need none. See [.changelog/README.md](.changelog/README.md).

## License

[GNU AGPL v3](LICENSE). Outpost is not affiliated with or endorsed by Sentry. "Sentry" is a
trademark of Functional Software, Inc.
