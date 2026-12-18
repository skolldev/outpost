---
title: Find a slow database query
description: Compare database spans in two requests to distinguish one slow call from a query repeated in a loop.
sidebar:
  order: 11
---

Suppose an order page usually loads in 200 ms but sometimes takes two seconds. Start with a
[trace](/docs/features/traces/) from the service that loads the order. Its database client needs
to record a span for each call, such as a SQL query.

## Locate the database calls

1. Open **Performance**. Select the service's project, environment and time range. Open the
   transaction group for the route, such as `GET /api/orders/:id`.
2. Choose **Slow Traces** and open a request. In the waterfall, find the transaction that handles
   the order and follow its nested bars. Look for a database operation or a query description.
3. Select the span. Check **Project** and **Operation** to identify the caller. Note **Starts at**
   and **Duration**. If **Data** includes a query summary or table name, use it to identify the
   same operation in another request.

If the waterfall only shows the request handler, check that your tracing integration covers the
database driver. A gap in the trace alone can't tell you what the handler was waiting for.

## Compare the same operation

Go back to the group, choose **Typical Traces** and open a request. Compare requests for orders
of a similar size, from the same release if possible.

- **One long call.** A lookup takes 1.8 seconds in the slow trace and 20 ms in the typical one.
  Check the database's slow query logs and lock waits around the time of that call. The span
  measures time at the client, which can include time spent waiting for a response.
- **Many short calls.** The same lookup runs once per order item. Check whether the handler
  fetches each item separately. Forty consecutive 40 ms calls take 1.6 seconds. If the bars
  overlap, adding their durations overstates the delay.

## Verify the change

Repeat the request with a similar order. Check that the long span got shorter or that the
repeated calls disappeared. Compare the whole request duration too. Once you have more samples,
use [Performance](/docs/features/performance/) to see whether p95 improved for the route.

## Next

- [Search and filter logs](/docs/guides/using/search-and-filter-logs/)
- [Configure distributed tracing](/docs/guides/using/configure-distributed-tracing/)
