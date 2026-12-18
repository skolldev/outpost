---
title: Debug a production incident
description: Match an uptime alert to errors and logs, check which requests failed and verify recovery.
sidebar:
  order: 8
---

Suppose an uptime alert says the carrier gateway is down. Orders still go through, but
shipping labels are late. Check when the gateway started failing and whether the worker
that prints labels is catching up.

## Find the first failure

Open **Uptime**, choose the gateway monitor and find the **Ongoing** incident. Expand
**Show … failed checks**. Note the earliest failed check, its failure kind and the time
it took. Use **Load more** if the incident spans several pages.

If the incident opened at 10:10 and the first failure was ten minutes earlier, start
looking just before 10:00. Outpost [waits for three failed checks](/docs/learn/projects-environments-releases/#incidents)
before opening an incident.

## Check the impact on orders

1. Open **Logs**, select the fulfillment worker and `production`, and choose a time range
   that includes the first failure. Search for the carrier name. Did requests time out,
   or did the gateway return an HTTP status such as `429`?
2. Replace the search with `Queue fulfillment` if your worker logs queue depth. Compare
   the backlog before and after the failures. A growing queue tells you jobs are waiting.
3. Open **Issues** and select the worker, environment and time range again. Search for
   the label task in **Search title or culprit**. Open a matching error and compare
   its time and destination with the failed checks.
4. If the event has a **Trace →** link, follow it. Find the outbound carrier call and compare
   its duration with the entire job. A fast carrier response followed by a long wait elsewhere
   points to a different source of delay.

If only the monitor times out while the worker keeps printing labels, check the network
path from the [Outpost server](/docs/features/uptime/#set-up-monitoring) to the gateway.
The worker may reach it over a different route.

## Confirm recovery

Return to **Uptime** and check for **Resolved**. Then verify that a new label prints and
the queue shrinks. The gateway can answer again while earlier orders are still waiting.

If the queue keeps growing, [search the worker’s logs](/docs/guides/using/search-and-filter-logs/)
for retries after the incident closed.

## Next

- [Investigate an error](/docs/guides/using/investigate-an-error/)
- [Find a slow request](/docs/guides/using/find-a-slow-request/)
- [Reduce alert noise](/docs/guides/using/reduce-alert-noise/)
