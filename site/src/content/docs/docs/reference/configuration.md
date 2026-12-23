---
title: Configuration
description: The environment variables that configure Outpost, with their defaults.
sidebar:
  order: 1
---

Outpost is configured with environment variables. It reads them when it starts, so restart it after
a change.

Durations take a unit, such as `30s`, `5m` or `1h`. Sizes are in bytes.

An admin sets the [Data Retention Policy](/docs/learn/sampling-and-retention/#retention), notification channels and uptime monitors under **Settings**,
not with variables.

## Essential settings

Set these for every installation that is more than a local trial.

### `OUTPOST_DB_URL`

Default: `jdbc:postgresql://localhost:5432/outpost`

The JDBC URL of the PostgreSQL database. Outpost creates and upgrades its tables when it starts.

### `OUTPOST_DB_USER`

Default: `outpost`

The database user.

### `OUTPOST_DB_PASSWORD`

Default: `outpost`

The password of the database user.

### `OUTPOST_PUBLIC_URL`

Default: `http://localhost:8080`

The URL people and SDKs reach Outpost at, such as `https://outpost.example.com`. Outpost puts it in:

- DSNs and the OpenTelemetry endpoint
- the MCP address shown with a new API token
- Invitation and password reset links
- links in notifications

Outpost has to be served from the root of a host. A path below it, such as
`https://example.com/outpost`, is not supported.

### `OUTPOST_ADMIN_EMAIL`

Default: none

The email address of the first [Admin](/docs/learn/access/#outpost-users). Outpost creates this account when it starts and has no accounts yet. Later changes have no effect.

Without both this and [`OUTPOST_ADMIN_PASSWORD`](#outpost_admin_password), a new installation has no
account, so nobody can sign in.

### `OUTPOST_ADMIN_PASSWORD`

Default: none

The password of the first admin. Like the email address, it is only used to create the account.

## Tuning settings

The defaults suit most installations. Change one when a
[metric](/docs/reference/health-and-metrics/#ingest-metrics) or a rejected request points to it.

### `OUTPOST_MANAGEMENT_PORT`

Default: `9090`

The port that serves [metrics](/docs/reference/health-and-metrics/#metrics). It needs no sign-in, so do
not publish it to the internet. Do not set it to `8080` either, because the metrics would then be
public.

:::since{version="0.6.1"}
### `OUTPOST_MAX_CONNECTIONS`

Default: follows the maximum heap of Java, up to `8192`

How many connections may be open at once, at least `1`. Every open connection uses memory, so a higher limit
needs more of it. [Open connections](/docs/reference/limits/#open-connections) lists the default for common
memory limits and says what happens at the limit.
:::

### `OUTPOST_INGEST_MAX_ENVELOPE_WIRE_BYTES`

Default: `4194304` (4 MiB)

The largest ingest request Outpost accepts, measured as sent. A larger one gets a `413`.

### `OUTPOST_INGEST_MAX_ENVELOPE_DECOMPRESSED_BYTES`

Default: `20971520` (20 MiB)

The largest ingest request after decompression. An uncompressed request has to fit within the smaller
of both limits.

### `OUTPOST_INGEST_SPOOL_DIRECTORY`

Default: `outpost-ingest` in the system's temporary directory

Where accepted requests wait until they are processed. It is not durable storage: Outpost does not
read the files again after a restart.

### `OUTPOST_INGEST_QUEUE_CAPACITY`

Default: `50000`

How many accepted requests may wait at once. When the queue is full, Outpost
[tells senders to back off](/docs/reference/sentry-compatibility/#responses).

:::since{version="0.6"}
### `OUTPOST_INGEST_WORKERS`

Default: `2`

How many workers process accepted requests in parallel. They share the database connection pool
with queries and handle errors, logs and traces together.

If most requests contain about 100 log records, try `8` workers and
[`OUTPOST_INGEST_MAX_BATCH`](#outpost_ingest_max_batch) set to `50`. Each worker can then take
about 5,000 rows at once. More workers use more memory and database connections. Smaller batches
can slow down error ingestion. Check the queue depth and query latency under your usual load
before keeping these settings.
:::

### `OUTPOST_INGEST_MAX_BATCH`

Default: `500`

How many requests a worker takes from the queue at once.

### `OUTPOST_INGEST_MAX_BATCH_ROWS`

Default: `5000`

How many rows one database transaction writes at most. Each event, log record, transaction and span is
one row.

:::since{version="0.6.1"}
A worker also writes earlier when the telemetry it holds takes too much memory. All workers together hold
at most a sixteenth of the Java heap.
:::

### `OUTPOST_INGEST_SHUTDOWN_TIMEOUT`

Default: `25s`

How long Outpost keeps processing accepted telemetry while it shuts down. What is left after that is
lost. Keep it below [`OUTPOST_SHUTDOWN_PHASE_TIMEOUT`](#outpost_shutdown_phase_timeout).

### `OUTPOST_SHUTDOWN_PHASE_TIMEOUT`

Default: `30s`

How long each phase of a shutdown may take. Give the container more time than this to stop: the
examples use 60 seconds.

### `OUTPOST_INGEST_SPOOL_MAX_AGE`

Default: `1h`

How old a leftover file in the spool directory has to be before Outpost deletes it. Outpost does not
start unless this is longer than
[`OUTPOST_INGEST_SHUTDOWN_TIMEOUT`](#outpost_ingest_shutdown_timeout).

### `OUTPOST_INGEST_SPOOL_SWEEP_INTERVAL`

Default: `5m`

How often Outpost looks for leftover files in the spool directory.

### `OUTPOST_MCP_QUERY_TIMEOUT_SECONDS`

Default: `15`

How many seconds one database query of a [Tool](/docs/reference/agent-tools/) may run before Outpost
cancels it. This keeps an agent's query from slowing down ingest.

### `OUTPOST_RETENTION_EVENT_CHUNK_SIZE`

Default: `10000`

How many expired events the data retention policy deletes in one database transaction.

### `OUTPOST_RETENTION_CHUNK_TIMEOUT_SECONDS`

Default: `30`

How many seconds one step of the daily deletion of expired telemetry may take. A step that takes longer is left for the next
daily run.

## Next

- [Deploy with Docker Compose](/docs/guides/running/deploy-docker-compose/)
- [Deploy on Kubernetes](/docs/guides/running/deploy-kubernetes/)
- [Health and metrics](/docs/reference/health-and-metrics/)
