---
title: Sentry compatibility
description: Which parts of the Sentry protocol Outpost accepts from Sentry SDKs and sentry-cli, and what is not implemented.
sidebar:
  order: 4
---

Outpost accepts telemetry from Sentry SDKs and source maps from `sentry-cli`. It is not a replacement for
the rest of Sentry's API or features, as [Sentry Compatibility](/docs/learn/what-outpost-is/#sentry-compatibility)
explains. [OpenTelemetry support](/docs/reference/opentelemetry/) has a page of its
own.

`<project-id>` below is the number at the end of a project's DSN.

| Endpoint                           | Accepts                                          | Credential  |
| ---------------------------------- | ------------------------------------------------ | ----------- |
| `POST /api/<project-id>/envelope/` | [envelopes](#sentry-envelopes) from Sentry SDKs  | project key |
| `/api/0/…`                         | uploads from [`sentry-cli`](#sentry-cli-uploads) | API token   |

The envelope endpoint accepts requests from any web origin, so browser SDKs work without further setup.

## Responses

The envelope endpoint answers with these statuses. Error bodies are JSON, such as
`{"detail": "invalid or inactive DSN key"}`.

| Status | Meaning                                                                             |
| ------ | ----------------------------------------------------------------------------------- |
| `200`  | Accepted and queued. The telemetry is not saved yet, and a crash can still lose it. |
| `400`  | The request could not be read.                                                      |
| `403`  | The project key is missing, revoked or belongs to another project.                  |
| `413`  | The request is over a [size limit](/docs/reference/limits/#ingest).                 |
| `429`  | The queue is full. `Retry-After` asks the sender to wait 30 seconds.                |
| `500`  | Outpost could not write the request to its spool directory.                         |

## Sentry envelopes

An SDK sends envelopes to the address in its DSN. The body may be compressed with gzip. The project key is
read from the `X-Sentry-Auth` header, then the `sentry_key` query parameter, then the `dsn` in the
envelope itself.

| Item type                                                                  | What Outpost does                                                                                                    |
| -------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `event`                                                                    | stores it as an event and adds it to an issue                                                                        |
| `transaction`                                                              | stores the transaction and its spans                                                                                 |
| `span`                                                                     | stores streamed spans, the default in version 11 of the JavaScript SDK; single spans in the older format are ignored |
| `log`                                                                      | stores log records                                                                                                   |
| `attachment`                                                               | stores it with the event in the same envelope, up to a [size limit](/docs/reference/limits/#ingest)                  |
| `client_report`                                                            | accepts it, but does not store it                                                                                    |
| any other type, such as `session`, `check_in`, `replay_event` or `profile` | ignores it                                                                                                           |

An envelope with items Outpost ignores still gets a `200`, so the SDK reports no error.

:::until{version="next"}
Outpost reads exception details from `exception.values`. The Go SDK (`sentry-go` v0.50.1) sends
`exception` as an array. Outpost 0.5 stores the event, but cannot use those exceptions for the issue
title or [grouping](/docs/learn/issues/#fingerprints). Without a message or custom fingerprint,
unrelated errors can end up in the same issue under `<unlabeled event: error>`.
:::

:::since{version="next"}
Outpost reads exception details from `exception.values`, and from `exception` sent as an array, as the
Go SDK (`sentry-go` v0.50.1) does. Both give the same issue title, stack trace and
[grouping](/docs/learn/issues/#fingerprints). Events that an older version stored as
`<unlabeled event: error>` stay in that issue, and their details show the exception. New occurrences
open a new issue.
:::

Telemetry without an environment is stored under `production`. Outpost creates
[Environments](/docs/learn/projects-environments-releases/#environments) and
[Releases](/docs/learn/releases-and-symbolication/#releases) as telemetry names them.

## `sentry-cli` uploads

`sentry-cli` can upload source maps for [Symbolication](/docs/learn/releases-and-symbolication/) with an API token that has the
[`artifacts:write`](/docs/reference/scopes/#artifactswrite) scope. Outpost implements the requests behind
`sourcemaps upload`, `releases new` and `releases finalize`:

| Endpoint                                                        | Used for                     |
| --------------------------------------------------------------- | ---------------------------- |
| `GET` and `POST /api/0/organizations/<org>/chunk-upload/`       | uploading an artifact bundle |
| `POST /api/0/organizations/<org>/artifactbundle/assemble/`      | finishing the upload         |
| `POST /api/0/projects/<org>/<project>/artifactbundle/assemble/` | the same, for older versions |
| `POST /api/0/organizations/<org>/releases/`                     | creating a release           |
| `PUT /api/0/organizations/<org>/releases/<version>/`            | finalizing a release         |

- `<org>` can be anything. Outpost has no organizations and ignores it.
- `<project>` is the project slug. A slug that does not exist is skipped without an error.
- Only source maps and minified files with a Debug ID are used. `sentry-cli sourcemaps inject` adds it.
- After an upload that names a release, Outpost symbolicates that release's stored events again.

## Not implemented

These endpoints answer `404`:

- `/api/<project-id>/store/`, which Sentry SDKs used before envelopes
- `/api/<project-id>/security/`, for browser reports such as Content Security Policy violations
- `/api/<project-id>/minidump/` and `/api/<project-id>/unreal/`, for native crashes

Outpost also does not have:

- uploads of debug files for native, iOS or Android apps
- session replay, profiling, cron monitoring, release health, code owners and issue tracker integrations
- Sentry's web API, beyond the `sentry-cli` requests above

## Next

- [Move from Sentry](/docs/guides/using/move-from-sentry/)
- [Connect your app](/docs/quick-starts/connect-your-app/)
- [Troubleshoot missing telemetry](/docs/guides/using/troubleshoot-missing-telemetry/)
