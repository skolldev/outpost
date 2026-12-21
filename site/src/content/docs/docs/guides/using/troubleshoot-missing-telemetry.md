---
title: Troubleshoot missing telemetry
description: Check what your app sent, how Outpost responded and where to look for accepted data.
sidebar:
  order: 7
---

Generate one fresh error, log message or request. Note the time and project so you can follow it
from the app to Outpost.

## Check the destination

- **Sentry SDK** — Compare the app’s DSN with **Settings → Projects → Project keys**.
  Check the host, project ID and whether the key is active.
- **OpenTelemetry** — Compare the endpoint and authorization header with **Settings → Projects**.
  Use [OTLP over HTTP](/docs/quick-starts/opentelemetry/#configure-the-exporter).
  Check **Logs** or **Traces**. An exception on a span won’t create an issue.

If the app sends nothing, check SDK initialization and sampling. If it sends a request but gets
no response, check that the app can reach the Outpost host and that the reverse proxy forwards
the request. Check [readiness](/docs/reference/health-and-metrics/#health) too.

## Check the HTTP response

Look in the browser’s network panel or the exporter’s logs. Keep credentials and payloads private.

| Status | What to check |
| --- | --- |
| `400` | Check the payload format and encoding. |
| `403` | Copy the active project key for this project. An API token won’t work here. |
| `413` | Compare the request and its contents with the [ingest limits](/docs/reference/limits/#ingest). |
| `429` | The queue is full. Respect `Retry-After` and check queue depth. |
| `500` | Check the server logs and whether Outpost can write to its spool directory. |

## If the request returned 200

Clear project and environment filters and check the time range. A repeated error may have joined
an existing [issue](/docs/learn/issues/#fingerprints). Check muted issues too.

Outpost acknowledges a request before saving it. Check whether it
[supports the envelope item](/docs/reference/sentry-compatibility/#sentry-envelopes).
For OTLP, a decoding failure can count as both accepted and malformed.
If you operate Outpost, compare [ingest metrics](/docs/reference/health-and-metrics/#ingest-metrics)
before and after another request. A rising queue suggests a delay. An increase in
`outpost_ingest_dropped_total` means data was lost during processing or storage.

:::since{version="next"}
An admin can see the same counts for the last hour in **Settings → System health**, as
[Check system health](/docs/guides/running/check-system-health/) explains.
:::

## Next

- [Inspect ingest metrics](/docs/reference/health-and-metrics/#ingest-metrics)
- [Configure distributed tracing](/docs/guides/using/configure-distributed-tracing/)
- [Check ingest limits](/docs/reference/limits/#ingest)
