---
title: Traces, Transactions, Spans and Log Records
description: What Outpost stores for tracing and logging, and how traces, events and log records link to each other.
sidebar:
  label: Traces and Log Records
  order: 4
---

Issues say what broke. Traces say what a request did, and how long each part took. Log records say what
your code wrote along the way. Outpost links all three by the trace ID.

## Traces

A trace is one activity followed across your code, such as a page load and the API requests it made. It
has one trace ID, which the SDKs pass from service to service. A trace can cross projects, and can mix
projects that use Sentry SDKs and OpenTelemetry exporters.

A trace is made of transactions and spans.

### Transactions

A transaction is one activity that a project measured within a trace: a page load, a navigation, an
incoming request or a background task. A trace that crosses two projects usually has a transaction in
each.

How Outpost recognizes a transaction depends on the sender:

- A Sentry SDK sends a `transaction` item, or streams a segment span. Both are a transaction.
- An OpenTelemetry exporter sends only spans. Outpost treats a span as a transaction when it starts a
  process's part of the trace, or handles an incoming request or message.
  [OpenTelemetry support](/docs/reference/opentelemetry/#how-data-is-mapped) gives the exact rule.

### Spans

A span is one timed operation inside a transaction, such as a database query or an outgoing HTTP
request. Spans nest, and each records its duration. A span may carry attributes.

### Attributes

An attribute is a named value on a span, such as the HTTP method, a database operation or
a cart value.

### Trace waterfall

A trace's page draws its transactions and spans as a tree on one time axis. It marks the trace's events
and log records at the times they happened. The axis runs from the first to the last thing received for
the trace.

### Transaction Groups

Transactions with the same project, name and op form a **Transaction Group**, such as every
`GET /api/orders/:id` request. **Performance** ranks transaction groups by time spent and shows their
p50, p95 and p99 durations.

Outpost reports transaction names as the SDK sent them. If a project puts IDs into its names, each id is
a group of its own, and **Performance** says so. The fix is in the SDK's routing setup.

### Sampling

SDKs usually send only a sample of traces. Outpost does not know the sample rate, so it does not scale
counts up. Every count of transactions is a count of those received, not of requests served.

Use **Performance** to [find a slow request](/docs/guides/using/find-a-slow-request/).
It shows durations. For errors, open **Issues**.

## Log Records

A log record is one line your code logged. It has a time, a level, a message body and attributes, like a span's. It
arrives from a Sentry SDK's logging or from an OpenTelemetry exporter.

**Logs** searches log records by level, message body and attributes, or follows them live as they arrive.

### Attribute Filters

An attribute filter matches log records whose attribute equals a value, or does not. Values compare as
text, so `42` matches both the number and the string. A log record without the attribute passes every
"does not equal" filter on it.

### Attribute Key Catalog

The attribute key catalog lists the attribute keys each project's log records have carried, so that
**Add filter** can suggest them. It does not list values. Suggested values are
sampled from recent log records.

## How they link

Outpost links telemetry by trace ID when you look at it, not when it arrives. Telemetry that carries the
same trace ID belongs to the same trace, in whatever order it arrived.

| From                | To                                                               |
| ------------------- | ---------------------------------------------------------------- |
| An issue            | the trace of the event shown, and the log records in that trace  |
| A trace             | its transactions, spans, events and log records, across projects |
| A log record        | its trace, when it carries a trace ID                            |
| A transaction group | its traces that took at least as long as its p95                 |

An event without a trace ID shows the log records of its project from 60 seconds either side instead.

A link is only as good as the SDK's setup. If the SDK does not trace, or the service that called it did
not pass the trace ID on, the parts arrive as separate traces, or with no trace.

## Data Retention Policy

By default, Outpost keeps telemetry until you delete it. You can [set a retention period](/docs/guides/running/set-data-retention/)
to automatically delete older events, logs, transactions and spans.

- An issue disappears when its last event is deleted.
- A muted issue stays, even with no events left, so its next event does not arrive as a new issue.

[Limits](/docs/reference/limits/#history) lists how long each kind of data is kept.

## Next

- [Access and credentials](/docs/learn/access/)
- [Configure distributed tracing](/docs/guides/using/configure-distributed-tracing/)
- [Search and filter logs](/docs/guides/using/search-and-filter-logs/)
