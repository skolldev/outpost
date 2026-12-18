---
title: OpenTelemetry support
description: The OTLP endpoints, how Outpost maps OpenTelemetry data onto its own, and what is not implemented.
sidebar:
  order: 5
---

Outpost accepts [Log Records](/docs/learn/traces-and-logs/#log-records) and [Spans](/docs/learn/traces-and-logs/#spans) from
[OpenTelemetry exporters](/docs/learn/what-outpost-is/#opentelemetry-exporters) over OTLP/HTTP. Issues come only from
[Sentry SDKs](/docs/reference/sentry-compatibility/): an exception recorded on a Span does not create one.

## Endpoints

`<project-id>` is the number at the end of a Project's DSN.

| Endpoint                                            | Accepts     |
| --------------------------------------------------- | ----------- |
| `POST /api/<project-id>/integration/otlp/v1/logs`   | Log Records |
| `POST /api/<project-id>/integration/otlp/v1/traces` | Spans       |

- The body is protobuf (`application/x-protobuf`) or JSON (`application/json`), with or without gzip.
- The Project Key goes in the `Authorization` header, as `Bearer <project-key>`. No other header or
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

Outpost keeps all attributes. When a resource and its Span or Log Record have an attribute with the same
name, the Span's or Log Record's value is kept. It also derives these fields:

| Field       | Comes from                                                                                                        |
| ----------- | ----------------------------------------------------------------------------------------------------------------- |
| Environment | the resource attribute `deployment.environment.name`, or else `deployment.environment`                            |
| Release     | the resource attribute `service.version`                                                                          |
| level       | `severity_number`, as `trace`, `debug`, `info`, `warn`, `error` or `fatal`; `severity_text` only without a number |
| op          | the span kind in lower case, such as `server` or `client`                                                         |
| Span status | the status code: `unset`, `ok` or `error`                                                                         |

A Span becomes a [Transaction](/docs/learn/traces-and-logs/#transactions) when it has no parent, its parent is in another process, or its kind is
`SERVER` or `CONSUMER`.

## Not implemented

- `/api/<project-id>/integration/otlp/v1/metrics` answers `404`, so set `OTEL_METRICS_EXPORTER=none`.
- OTLP over gRPC.
