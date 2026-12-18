---
title: Telemetry correlation
description: How Outpost connects errors, log records and requests, and what you can infer when a trace ID is missing.
sidebar:
  order: 6
---

Two customers check out in the same second. One payment fails. A log record at the right time
could describe either checkout. A shared trace ID tells you which request produced it.

## Traces

Outpost can connect data across projects and across Sentry and OpenTelemetry integrations.
The services must pass the same [trace ID](/docs/learn/distributed-tracing/#trace-and-parent-ids)
along the request.

<a id="transactions"></a>
<a id="spans"></a>
<a id="attributes"></a>
<a id="trace-waterfall"></a>

The [waterfall](/docs/learn/distributed-tracing/#trace-waterfall) shows when each
[transaction](/docs/learn/distributed-tracing/#transactions) and [span](/docs/learn/distributed-tracing/#spans)
ran. Their [attributes](/docs/learn/distributed-tracing/#attributes) add context about the work.

<a id="transaction-groups"></a>
<a id="sampling"></a>

A [transaction group](/docs/learn/distributed-tracing/#transaction-groups) brings together similar
operations from different requests. [Sampling](/docs/learn/sampling-and-retention/#sampling)
determines which requests are available for comparison.

## Log records

A log record carries a timestamp, a level, a message body and attributes. It arrives from a
Sentry SDK or an OpenTelemetry exporter.

The message describes what happened. An attribute such as `http.route` identifies the route.
Many requests can share that route. Only a record carrying the trace ID links back to a specific trace.

### Attribute filters

An attribute filter matches log records whose attribute equals a value, or does not. Values compare as
text, so `42` matches both the number and the string. A log record without the attribute passes every
"does not equal" filter on it.

### Attribute key catalog

The attribute key catalog lists the attribute keys each project's log records have carried, so that
**Add filter** can suggest them. It does not list values. Suggested values are
sampled from recent log records.

## How they link

Outpost looks up related records when you open a request. A log record can arrive before the
span that produced it. Once both are stored, the shared trace ID connects them.

| From                | To                                                               |
| ------------------- | ---------------------------------------------------------------- |
| An issue            | the trace of the event shown, and the log records in that trace  |
| A trace             | its transactions, spans, events and log records, across projects |
| A log record        | its trace, when it carries a trace ID                            |
| A transaction group | its traces that took at least as long as its p95                 |

An event without a trace ID shows the log records of its project from 60 seconds either side instead.

For example, the payment timeout and a successful charge can both fall inside that window.
Match an order ID or another request identifier before attributing either record to the error.

## Data retention policy

Even when a trace ID is present, the linked data may never have arrived or may already have expired.
[Sampling and data retention](/docs/learn/sampling-and-retention/) explains when each can happen.

## Next

- [Sampling and data retention](/docs/learn/sampling-and-retention/)
- [Search and filter logs](/docs/guides/using/search-and-filter-logs/)
- [Debug a production incident](/docs/guides/using/debug-a-production-incident/)
