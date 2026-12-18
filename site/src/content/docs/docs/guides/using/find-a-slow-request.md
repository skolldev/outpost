---
title: Find a slow request
description: Compare a slow trace with a typical one and find where a request spent its time.
sidebar:
  order: 6
---

Suppose most orders load quickly, but some take several seconds. You’ll need
[traces](/docs/learn/traces-and-logs/#traces) from the service that handles those requests.

## Pick a transaction group

Open **Performance** and narrow the project, environment and time range to the slowdown.
Find the route, for example `GET /api/orders/:id`.

Compare **p50** (the median duration) with **p95** (the duration at or below which 95% of
recorded transactions finished). If p50 is 120 ms and p95 is 2 s, start with the slowest requests.
A busy route can rank high by total time even when each request is fast.

If the route is missing, check the [minimum sample count](/docs/reference/limits/#performance).
If you see a separate row for every order ID, configure the SDK to report the route template.

## Compare two traces

1. Open the group and pick a request under **Slow Traces**.
2. In the waterfall, follow the longest part of the request. Expand nested spans to see where
   the time went. Spans can overlap, so adding their durations can overstate the delay.
3. Select a span to inspect its details. Look for a slow database query, a call to another service
   or a sequence of repeated operations.
4. Go back to the group and open **Typical Traces**. Compare the same operation on a faster request.

For example, if the slow trace has 40 consecutive queries where the typical trace has two,
check how the handler loads order items. If the delay falls in a gap with no spans,
instrument that part of the handler before drawing a conclusion.
