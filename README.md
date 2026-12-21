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

Outpost is an open-source, self-hosted Sentry alternative for individuals and small teams.
Keep your Sentry SDKs and get error tracking, logs, traces, performance, releases and uptime
monitoring. It runs as one container next to one PostgreSQL database, with no Kafka, Redis,
ClickHouse or object storage. It also accepts logs and traces from OpenTelemetry.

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

|                      |                                                                                                                                                  |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Errors**           | Events grouped into issues per project. Stack traces mapped back to your source, breadcrumbs, request and user context, attachments, triage.     |
| **Logs**             | Search by level or attribute, or watch them live. Each record links to the trace it came from.                                                   |
| **Tracing**          | Follow one request as a waterfall across services, with errors pinned to the span that raised them.                                              |
| **Performance**      | Transactions grouped by name, with throughput, total time and p50 / p95 / p99. Filter by release to see what a deploy changed.                   |
| **Releases**         | Upload source maps with `sentry-cli`. Minified frames are matched by Debug ID, so hashed filenames don't matter.                                 |
| **Uptime**           | Check a URL on a schedule and open an incident when it goes down. 90 days of availability per monitor.                                           |
| **Notifications**    | Microsoft Teams and a [generic JSON webhook](https://getoutpost.dev/docs/reference/webhook-payloads/) for new issues and incidents, per project. |
| **Coding agents**    | An MCP endpoint, and the same tools over plain HTTP, so an agent can read issues, logs and traces with a read-only API token.                    |
| **Users and access** | Admin and Member roles, revocable per-project DSN keys, scoped API tokens for `sentry-cli` and agents.                                           |
| **Data retention**   | Optionally delete telemetry older than a set number of days.                                                                                     |

Project, environment and time-range filters live in the URL, so whatever you are looking at
is a link.

## Documentation

The docs at [getoutpost.dev/docs](https://getoutpost.dev/docs/) cover the rest:

- [What Outpost is, and what it leaves out](https://getoutpost.dev/docs/learn/what-outpost-is/)
- [Run Outpost](https://getoutpost.dev/docs/quick-starts/run-outpost/), then
  [connect your app](https://getoutpost.dev/docs/quick-starts/connect-your-app/) with a Sentry
  SDK or OpenTelemetry
- [Move from Sentry](https://getoutpost.dev/docs/guides/using/move-from-sentry/)
- Connect [a coding agent](https://getoutpost.dev/docs/quick-starts/coding-agent/) or
  [the Outpost TUI](https://getoutpost.dev/docs/quick-starts/outpost-tui/)
- [Deploying](https://getoutpost.dev/docs/guides/running/deploy-docker-compose/) with Docker Compose
  or on Kubernetes, upgrading and backing up
- [Configuration](https://getoutpost.dev/docs/reference/configuration/),
  [Sentry compatibility](https://getoutpost.dev/docs/reference/sentry-compatibility/) and the other
  Reference pages

For coding agents, [`llms.txt`](https://getoutpost.dev/llms.txt) lists every page as Markdown.

## Limitations

Outpost is built for individuals and small teams.

- Single instance only: no high availability and no replicas. A deploy stops it and starts
  it again, and telemetry sent in between is lost unless the SDK retries.
- No guaranteed delivery. Telemetry is acknowledged before it is saved, so a crash or a
  shutdown that overruns its timeout can lose it. When Outpost falls behind, SDKs are told
  to back off.
- One tenant. Everyone on an installation sees all of its projects, so separate teams run
  separate installations.
- Not a drop-in replacement for Sentry. SDK ingest and `sentry-cli` uploads work. There is
  no Sentry web API, session replay, profiling, cron monitoring, release health, code owners
  or issue-tracker integration ([Sentry Compatibility](https://getoutpost.dev/docs/learn/what-outpost-is/#sentry-compatibility)).

## Development

| Path        | What                                                                                                    |
| ----------- | ------------------------------------------------------------------------------------------------------- |
| `server/`   | Spring Boot 4 / Java 25 backend (Gradle). Ingest, processing and query API. Plain JDBC, Flyway, no ORM. |
| `ui/`       | Angular 22 frontend (pnpm). Standalone components, signals, Tailwind v4, spartan/ui.                    |
| `tui/`      | Outpost TUI, a terminal interface for Issues and live Log Records (TypeScript, Ink, pnpm).              |
| `demo/`     | Demo data seeder. Not part of the product.                                                              |
| `site/`     | Landing page and docs at getoutpost.dev (Astro). Not part of the product.                               |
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

**Demo data.** `demo/seed/seed.py` fills a local instance with a month of errors, logs,
traces, releases and uptime history from a fictional company, sent through the real ingest
API. It deletes every project first.

```bash
python3 demo/seed/seed.py           # add --live to keep traffic flowing
```

[`demo/seed/README.md`](demo/seed/README.md) describes the data and where to look.

**Throughput.** In [local benchmarks from December 2026](site/benchmarks/ingest-2026-12-20/README.md),
Outpost stored 5,000 errors, 1,600 transactions or 64,000 log records a second without a growing
queue. Each ran separately for 30 seconds on a 14-core laptop with a 2 GB heap, PostgreSQL in a
container, default settings and one project, with the load generator on the same machine. Your
hardware will differ, so run the benchmark yourself:

```bash
cd server && ./gradlew ingestBenchmark
```

[`docs/performance/measuring-ingest.md`](docs/performance/measuring-ingest.md) covers the
method.

## Contributor documentation

- [Architecture decision records](docs/adr/): why one instance, why only Postgres, why
  best-effort ingest
- [Domain glossary](CONTEXT.md): the vocabulary used in the code and the UI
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
