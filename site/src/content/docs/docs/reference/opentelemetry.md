---
title: OpenTelemetry support
description: The OTLP endpoints, how Outpost maps OpenTelemetry data onto its own, and what is not implemented.
sidebar:
  order: 5
---

Outpost accepts logs and traces over OTLP/HTTP. Only Sentry SDKs create issues, even when
an OpenTelemetry span records an exception. To send your first request, follow the
[OpenTelemetry quick start](/docs/quick-starts/opentelemetry/).

## Endpoints

`<project-id>` is the number at the end of a project's DSN.

| Endpoint                                            | Accepts     |
| --------------------------------------------------- | ----------- |
| `POST /api/<project-id>/integration/otlp/v1/logs`   | log records |
| `POST /api/<project-id>/integration/otlp/v1/traces` | spans       |

- The body is protobuf (`application/x-protobuf`) or JSON (`application/json`), with or without gzip.
- The project key goes in the `Authorization` header, as `Bearer <project-key>`. No other header or
  parameter is read.
- Requests from any web origin are accepted.

The endpoints answer with the same [statuses](/docs/reference/sentry-compatibility/#responses) as the
envelope endpoint. An error body is an OTLP `Status` with only its `message` set, as protobuf or as JSON
(`{"message": "…"}`), matching the request.

A request that cannot be decoded can still get a `200`, because Outpost decodes it later. It is then
dropped, and [counted](/docs/reference/health-and-metrics/#ingest-metrics) as `malformed`.

## Exporter settings

These variables configure an exporter. **Settings → Projects** shows them filled in.

```bash
OTEL_EXPORTER_OTLP_ENDPOINT=https://outpost.example.com/api/<project-id>/integration/otlp
OTEL_EXPORTER_OTLP_HEADERS=Authorization=Bearer%20<project-key>
OTEL_METRICS_EXPORTER=none
```

## How data is mapped

Outpost keeps all attributes. When a resource and its span or log record have an attribute with the same
name, the span's or log record's value is kept. It also derives these fields:

| Field       | Comes from                                                                                                        |
| ----------- | ----------------------------------------------------------------------------------------------------------------- |
| environment | the resource attribute `deployment.environment.name`, or else `deployment.environment`                            |
| release     | the resource attribute `service.version`                                                                          |
| level       | `severity_number`, as `trace`, `debug`, `info`, `warn`, `error` or `fatal`; `severity_text` only without a number |
| op          | the span kind in lower case, such as `server` or `client`                                                         |
| span status | the status code: `unset`, `ok` or `error`                                                                         |

A span becomes a [Transaction](/docs/learn/distributed-tracing/#transactions) when it has no parent, its parent is in another process, or its kind is
`SERVER` or `CONSUMER`.

## Not implemented

- `/api/<project-id>/integration/otlp/v1/metrics` answers `404`, so set `OTEL_METRICS_EXPORTER=none`.
- OTLP over gRPC.

## Next

- [Send data with OpenTelemetry](/docs/quick-starts/opentelemetry/)
- [Configure distributed tracing](/docs/guides/using/configure-distributed-tracing/)
- [Troubleshoot missing telemetry](/docs/guides/using/troubleshoot-missing-telemetry/)
