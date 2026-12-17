---
title: Sentry compatibility and ingest endpoints
description: Which parts of the Sentry protocol and of OpenTelemetry Outpost accepts, and what is not implemented.
sidebar:
  label: Sentry compatibility
  order: 4
---

Outpost accepts telemetry from Sentry SDKs and OpenTelemetry exporters, and source maps from
`sentry-cli`. It is not a replacement for the rest of Sentry's API or features.

`<project-id>` below is the number at the end of a Project's DSN.

| Endpoint                                            | Accepts                                          | Credential  |
| --------------------------------------------------- | ------------------------------------------------ | ----------- |
| `POST /api/<project-id>/envelope/`                  | [envelopes](#sentry-envelopes) from Sentry SDKs  | Project Key |
| `POST /api/<project-id>/integration/otlp/v1/logs`   | [OpenTelemetry](#opentelemetry) Log Records      | Project Key |
| `POST /api/<project-id>/integration/otlp/v1/traces` | [OpenTelemetry](#opentelemetry) Spans            | Project Key |
| `/api/0/…`                                          | uploads from [`sentry-cli`](#sentry-cli-uploads) | API Token   |

The ingest endpoints accept requests from any web origin, so browser SDKs work without further setup.

## Responses

| Status | Meaning                                                                             |
| ------ | ----------------------------------------------------------------------------------- |
| `200`  | Accepted and queued. The telemetry is not saved yet, and a crash can still lose it. |
| `400`  | The request could not be read.                                                      |
| `403`  | The Project Key is missing, revoked or belongs to another Project.                  |
| `413`  | The request is over a [size limit](/docs/reference/limits/#ingest).                 |
| `429`  | The queue is full. `Retry-After` asks the sender to wait 30 seconds.                |
| `500`  | Outpost could not write the request to its spool directory.                         |

## Sentry envelopes

An SDK sends envelopes to the address in its DSN. The body may be compressed with gzip. The Project Key is
read from the `X-Sentry-Auth` header, then the `sentry_key` query parameter, then the `dsn` in the
envelope itself.

| Item type                                                                  | What Outpost does                                                                                                    |
| -------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `event`                                                                    | stores it as an Event and adds it to an Issue                                                                        |
| `transaction`                                                              | stores the Transaction and its Spans                                                                                 |
| `span`                                                                     | stores streamed Spans, the default in version 11 of the JavaScript SDK; single Spans in the older format are ignored |
| `log`                                                                      | stores Log Records                                                                                                   |
| `attachment`                                                               | stores it with the Event in the same envelope, up to a [size limit](/docs/reference/limits/#ingest)                  |
| `client_report`                                                            | accepts it, but does not store it                                                                                    |
| any other type, such as `session`, `check_in`, `replay_event` or `profile` | ignores it                                                                                                           |

An envelope with items Outpost ignores still gets a `200`, so the SDK reports no error.

Telemetry without an Environment is stored under `production`. Environments and Releases are created when
the first telemetry that names them arrives.

## OpenTelemetry

Outpost accepts OTLP over HTTP, as protobuf (`application/x-protobuf`) or JSON (`application/json`), with
or without gzip. These variables configure an exporter:

```bash
OTEL_EXPORTER_OTLP_ENDPOINT=https://outpost.example.com/api/<project-id>/integration/otlp
OTEL_EXPORTER_OTLP_HEADERS=Authorization=Bearer%20<project-key>
OTEL_METRICS_EXPORTER=none
```

**Settings → Projects** shows them filled in. The Project Key is accepted only in the `Authorization`
header.

Outpost keeps all attributes. When a resource and its Span or Log Record have an attribute with the same
name, the Span's or Log Record's value is kept. It also derives these fields:

| Field       | Comes from                                                                                                        |
| ----------- | ----------------------------------------------------------------------------------------------------------------- |
| Environment | the resource attribute `deployment.environment.name`, or else `deployment.environment`                            |
| Release     | the resource attribute `service.version`                                                                          |
| level       | `severity_number`, as `trace`, `debug`, `info`, `warn`, `error` or `fatal`; `severity_text` only without a number |
| op          | the span kind in lower case, such as `server` or `client`                                                         |
| Span status | the status code: `unset`, `ok` or `error`                                                                         |

A Span becomes a Transaction when it has no parent, its parent is in another process, or its kind is
`SERVER` or `CONSUMER`.

Exceptions recorded on a Span do not create Issues. Issues come only from Sentry SDKs.

A request that cannot be decoded can still get a `200`, because Outpost decodes it later. It is then
dropped, and [counted](/docs/reference/health-and-metrics/#ingest-metrics) as `malformed`.

## `sentry-cli` uploads

`sentry-cli` can upload source maps with an API Token that has the
[`artifacts:write`](/docs/reference/scopes/#artifactswrite) Scope. Outpost implements the requests behind
`sourcemaps upload`, `releases new` and `releases finalize`:

| Endpoint                                                        | Used for                     |
| --------------------------------------------------------------- | ---------------------------- |
| `GET` and `POST /api/0/organizations/<org>/chunk-upload/`       | uploading an Artifact Bundle |
| `POST /api/0/organizations/<org>/artifactbundle/assemble/`      | finishing the upload         |
| `POST /api/0/projects/<org>/<project>/artifactbundle/assemble/` | the same, for older versions |
| `POST /api/0/organizations/<org>/releases/`                     | creating a Release           |
| `PUT /api/0/organizations/<org>/releases/<version>/`            | finalizing a Release         |

- `<org>` can be anything. Outpost has no organizations and ignores it.
- `<project>` is the Project Slug. A slug that does not exist is skipped without an error.
- Only source maps and minified files with a Debug ID are used. `sentry-cli sourcemaps inject` adds it.
- After an upload that names a Release, Outpost symbolicates that Release's stored Events again.

## Not implemented

These endpoints answer `404`:

- `/api/<project-id>/store/`, which Sentry SDKs used before envelopes
- `/api/<project-id>/security/`, for browser reports such as Content Security Policy violations
- `/api/<project-id>/minidump/` and `/api/<project-id>/unreal/`, for native crashes
- `/api/<project-id>/integration/otlp/v1/metrics`, for OpenTelemetry metrics

Outpost also does not have:

- OTLP over gRPC
- uploads of debug files for native, iOS or Android apps
- session replay, profiling, cron monitoring, release health, code owners and issue tracker integrations
- Sentry's web API, beyond the `sentry-cli` requests above
