---
title: Notification delivery
description: Which issues and uptime incidents trigger notifications, how channel filters apply and what delivery history means.
sidebar:
  order: 10
---

Outpost records an issue or incident before sending notifications in the background. A webhook
failure leaves the issue or incident visible in Outpost. More than one channel can match the
same occurrence.

## New issues

**New issue** fires when Outpost creates an issue. A repeat occurrence can reopen a resolved
issue without triggering another notification.

Suppose a channel only covers production. An error first appears in staging, then reaches
production with the same [fingerprint](/docs/learn/issues/#fingerprints) in the same project.
The first event fails the channel's environment filter. The production event joins an existing
issue. Neither event sends a notification to that channel.

## Uptime incidents

**Incident started** fires when consecutive failed checks open an
[incident](/docs/learn/projects-environments-releases/#incidents). Further failures belong to
that incident. **Incident resolved** fires when a successful check closes it. A later outage
can start a new incident for the same monitor.

## Channel matching

An enabled channel must include the trigger. Its project and environment filters must both match.
An empty selection includes every value for that filter. A test message bypasses those filters,
so a successful test confirms that the destination answered but cannot confirm which events match.

## Delivery history

| Result | What it means |
| --- | --- |
| Delivered | The destination returned a successful HTTP status. |
| Failed | Outpost exhausted its attempts without a successful response. |
| Suppressed | The channel reached its rate limit. Outpost skipped the notification. |

:::since{version="next"}
A notification that Outpost could not finish [before it stopped](/docs/reference/webhook-payloads/#delivery)
also counts as failed.
:::

Outpost retries unsuccessful requests. If a receiver processes a message but its response times
out, it may receive the message again. Suppressed notifications are never queued for later.
[Webhook delivery rules](/docs/reference/webhook-payloads/#delivery) give the timeouts and limits.

## Next

- [Set up notifications](/docs/guides/using/set-up-notifications/)
- [Reduce alert noise](/docs/guides/using/reduce-alert-noise/)
- [Monitor uptime](/docs/guides/using/monitor-uptime/)
