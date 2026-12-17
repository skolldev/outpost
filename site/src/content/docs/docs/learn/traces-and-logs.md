---
title: Traces, Transactions, Spans and Log Records
description: What Outpost stores for tracing and logging, and how Traces, Events and Log Records link to each other.
sidebar:
  label: Traces and Log Records
  order: 4
---

Issues say what broke. Traces say what a request did, and how long each part took. Log Records say what
your code wrote along the way. Outpost links all three by the trace ID.

## Traces

A Trace is one activity followed across your code, such as a page load and the API requests it made. It
has one trace ID, which the SDKs pass from service to service. A Trace can cross Projects, and can mix
Projects that use Sentry SDKs and OpenTelemetry exporters.

A Trace is made of Transactions and Spans.

### Transactions

A Transaction is one activity that a Project measured within a Trace: a page load, a navigation, an
incoming request or a background task. A Trace that crosses two Projects usually has a Transaction in
each.

How Outpost recognizes a Transaction depends on the sender:

- A Sentry SDK sends a `transaction` item, or streams a segment span. Both are a Transaction.
- An OpenTelemetry exporter sends only spans. A span is a Transaction when it has no parent, its parent
  is in another process, or it handles an incoming request or message.

### Spans

A Span is one timed operation inside a Transaction, such as a database query or an outgoing HTTP
request. Spans nest, and each records its duration. A Span may carry **Attributes**: named values such
as the HTTP method or a database operation.

### Trace waterfall

A Trace's page draws its Transactions and Spans as a tree on one time axis. It marks the Trace's Events
and Log Records at the times they happened. The axis runs from the first to the last thing received for
the Trace.

### Transaction Groups

Transactions with the same Project, name and op form a **Transaction Group**, such as every
`GET /api/orders/:id` request. **Performance** ranks Transaction Groups by time spent and shows their
p50, p95 and p99 durations.

Outpost reports Transaction names as the SDK sent them. If a Project puts ids into its names, each id is
a group of its own, and **Performance** says so. The fix is in the SDK's routing setup.

### Sampling

SDKs usually send only a sample of Traces. Outpost does not know the sample rate, so it does not scale
counts up. Every count of Transactions is a count of those received, not of requests served.

Performance measures duration only. It has no failure rate, because Issues already answer what is broken.

## Log Records

A Log Record is one line your code logged. It has a time, a level, a message body and Attributes. It
arrives from a Sentry SDK's logging or from an OpenTelemetry exporter.

**Logs** searches Log Records by level, message body and Attributes, or follows them live as they arrive.

### Attribute filters

An Attribute filter matches Log Records whose Attribute equals a value, or does not. Values compare as
text, so `42` matches both the number and the string. A Log Record without the Attribute passes every
"does not equal" filter on it.

Outpost keeps a catalogue of the Attribute keys each Project's Log Records have carried, so that
**Add filter** and coding agents can suggest them. It does not catalogue values. Suggested values are
sampled from recent Log Records.

## How they link

Outpost links telemetry by trace ID when you look at it, not when it arrives. Telemetry that carries the
same trace ID belongs to the same Trace, in whatever order it arrived.

| From                | To                                                               |
| ------------------- | ---------------------------------------------------------------- |
| An Issue            | the Trace of the Event shown, and the Log Records in that Trace  |
| A Trace             | its Transactions, Spans, Events and Log Records, across Projects |
| A Log Record        | its Trace, when it carries a trace ID                            |
| A Transaction Group | its Traces that took at least as long as its p95                 |

An Event without a trace ID shows the Log Records of its Project from 60 seconds either side instead.

A link is only as good as the SDK's setup. If the SDK does not trace, or the service that called it did
not pass the trace ID on, the parts arrive as separate Traces, or with no Trace.

## Data Retention Policy

By default, Outpost keeps telemetry until you delete it. An Admin can set a Data Retention Policy under
**Settings → Data retention**, and Outpost then deletes Events, Log Records, Transactions and Spans
older than 30, 60, 90 or 180 days, once a day.

- An Issue disappears when its last Event is deleted.
- A muted Issue stays, even with no Events left, so its next Event does not arrive as a new Issue.
- Uptime Checks are kept for 90 days, or for the policy's period if one is set.

[Limits](/docs/reference/limits/#history) lists how long each kind of data is kept.
