---
title: Distributed tracing
description: How trace IDs, parent spans and transactions describe one request across multiple services.
sidebar:
  order: 5
---

A customer submits an order. The storefront calls the checkout API, which looks up the
items in a database. A trace ties those operations together, even when the storefront and API
report to different projects.

## Trace and parent IDs

The trace ID identifies the whole checkout. Each timed operation has its own span ID.
The parent ID identifies the operation that started it.

| Operation | Trace ID | Span ID | Parent ID |
| --- | --- | --- | --- |
| Storefront submits the order | T | A | — |
| Storefront calls the API | T | B | A |
| API handles the request | T | C | B |
| API queries the database | T | D | C |

The letters stand for IDs. If the API starts a fresh trace, its work appears separately.
If it keeps the trace ID but loses the parent ID, the records still belong to the same trace,
but the caller relationship is missing.

## Transactions

A transaction is one activity that a project measured within a trace: a page load, a navigation, an
incoming request or a background task. A trace that crosses two projects usually has a transaction in
each.

How Outpost recognizes a transaction depends on the sender:

- A Sentry SDK sends a `transaction` item, or streams a segment span. Both are a transaction.
- An OpenTelemetry exporter sends only spans. Outpost treats a span as a transaction when it starts a
  process's part of the trace, or handles an incoming request or message.
  [OpenTelemetry support](/docs/reference/opentelemetry/#how-data-is-mapped) gives the exact rule.

## Spans

A span is one timed operation inside a transaction, such as a database query or an outgoing HTTP
request. Spans nest, and each records its duration. A span may carry attributes.

## Attributes

An attribute is a named value on a span, such as the HTTP method, a database operation or
a cart value.

## Trace waterfall

The [waterfall](/docs/features/traces/) draws the parent relationships on a shared time axis.
The API request includes the time spent on the database lookup. If the API takes 200 ms and
the lookup takes 150 ms, adding the two durations would count the lookup twice.

## Transaction groups

A trace follows one request. A transaction group collects transactions with the same project,
name and operation across many requests. [Performance](/docs/features/performance/) uses those
groups to compare durations.

Outpost uses the names it receives. `GET /api/orders/42` and `GET /api/orders/87` form two groups.
If the SDK reports `GET /api/orders/:id` for both, their durations contribute to the same group.

## Next

- [Telemetry correlation](/docs/learn/traces-and-logs/)
- [Configure distributed tracing](/docs/guides/using/configure-distributed-tracing/)
- [Find a slow request](/docs/guides/using/find-a-slow-request/)
