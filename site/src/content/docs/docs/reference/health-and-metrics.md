---
title: Health and metrics
description: The health endpoints, and the metrics Outpost exports for Prometheus.
sidebar:
  order: 7
---

## Health

Both endpoints are on the main port, `8080`, and need no sign-in.

| Endpoint       | Answers `200` when                                  | Use it as       |
| -------------- | --------------------------------------------------- | --------------- |
| `GET /healthz` | Outpost is running                                  | liveness probe  |
| `GET /readyz`  | Outpost accepts requests and can reach the database | readiness probe |

They return `503` otherwise. An unreachable database fails `/readyz` but not `/healthz`, so it does not
make an orchestrator restart Outpost.

Under heavy load, a new connection to port `8080` can wait longer than a probe does. For a liveness probe that
restarts Outpost, use `GET /actuator/health/liveness` on the [management port](#metrics) instead. It checks the
same as `/healthz`.

The image has no shell or `curl`, so a health check that runs a command inside the container does not
work.

## Metrics

`GET /actuator/prometheus` on the management port, `9090`, returns metrics in the Prometheus format. The
port needs no sign-in and the Compose examples do not publish it.
[`OUTPOST_MANAGEMENT_PORT`](/docs/reference/configuration/#outpost_management_port) changes it.

```yaml
# prometheus.yml
scrape_configs:
  - job_name: outpost
    metrics_path: /actuator/prometheus
    static_configs:
      - targets: ["outpost:9090"]
```

Besides the ingest metrics below, it exports the usual metrics of the Java process, its HTTP requests
(`http_server_requests_seconds`) and its database connections (`hikaricp_connections`).

## Ingest metrics

Outpost queues telemetry before it saves it, as [Architecture and deployment](/docs/learn/architecture/)
explains. Watch `outpost_ingest_queue_depth` first. If it keeps rising, Outpost is not keeping up. Once it reaches
the capacity, senders are told to back off.

| Metric                                    | Labels              | What it measures                                                                   |
| ----------------------------------------- | ------------------- | ---------------------------------------------------------------------------------- |
| `outpost_ingest_queue_depth`              |                     | requests waiting to be processed                                                   |
| `outpost_ingest_queue_capacity`           |                     | how many may wait                                                                  |
| `outpost_ingest_queue_wait_seconds`       | `signal`            | how long telemetry waited in the queue                                             |
| `outpost_ingest_envelopes_total`          | `outcome`           | requests from Sentry SDKs                                                          |
| `outpost_ingest_otlp_requests_total`      | `signal`, `outcome` | requests from OpenTelemetry exporters                                              |
| `outpost_ingest_items_total`              | `signal`, `outcome` | items queued (`accepted`) or turned away by a full queue (`rejected`)              |
| `outpost_ingest_process_seconds`          | `signal`            | time spent processing an item                                                      |
| `outpost_ingest_store_seconds`            | `signal`            | time spent writing a batch to the database                                         |
| `outpost_ingest_batch_size`               |                     | requests a worker took from the queue at once                                      |
| `outpost_ingest_flush_rows`               |                     | rows written at once                                                               |
| `outpost_ingest_dropped_total`            | `stage`             | items lost while processing (`pipeline`) or writing (`store`); should stay at zero |
| `outpost_ingest_duplicates_total`         |                     | events that were already stored, such as after an SDK retried                      |
| `outpost_ingest_spool_reaped_files_total` |                     | leftover spool files deleted; should stay at zero                                  |
| `outpost_ingest_spool_reaped_bytes_total` |                     | size of those files                                                                |

:::since{version="0.6"}
`outpost_ingest_spool_write_failures_total` counts requests answered `500` because Outpost could not
write them to its spool directory. It should stay at zero.
:::

`signal` is `error`, `log`, `transaction` or `span`. OpenTelemetry requests are only `log` or `span`.

`outcome` is one of:

| Outcome     | Meaning                                 | Status sent |
| ----------- | --------------------------------------- | ----------- |
| `accepted`  | queued for processing                   | `200`       |
| `rejected`  | the queue was full                      | `429`       |
| `forbidden` | the project key is missing or not valid | `403`       |
| `malformed` | the request could not be read           | `400`       |
| `oversize`  | the request was too large               | `413`       |

An OpenTelemetry request that turns out to be unreadable after the `200` was sent counts as `accepted`
and again as `malformed`.

## Next

:::since{version="0.6"}
Admins can also [check system health](/docs/guides/running/check-system-health/) in Outpost itself.
:::

- [Monitor uptime](/docs/guides/using/monitor-uptime/)
- [Troubleshoot missing telemetry](/docs/guides/using/troubleshoot-missing-telemetry/)
- [Estimate storage requirements](/docs/guides/running/estimate-storage/)
