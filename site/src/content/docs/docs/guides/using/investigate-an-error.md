---
title: Investigate an error
description: Find the code that failed, check what happened before the error and decide when to resolve the issue.
sidebar:
  order: 5
---

Suppose checkout starts failing after a deploy. Start with one failed checkout, then check whether
other customers hit the same problem.

## Check who’s affected

Open **Issues**, select the checkout project and filter by `production`. Compare the event count with
the number of affected users. A hundred failures could be one person retrying, or a hundred people
blocked at checkout. If your SDK doesn’t [identify users](/docs/learn/issues/#application-users),
the user count won’t tell you which.

Open the issue and check the release on the event. Use the event arrows to compare it with an older
occurrence. Did the same error happen before the deploy?

## Follow one failed checkout

1. In **Stacktrace**, look for the first frame in your code. If all you see is a minified bundle,
   [check your source maps](/docs/guides/using/upload-source-maps/#check-it).
2. Look at **Breadcrumbs** for the last action before the error. For example, did the customer
   submit the order twice?
3. Expand **Logs around this event**. Without a trace ID, Outpost shows nearby logs from the same
   project. Those logs can include other customers’ requests.
4. If the event has a **Trace →** link, follow it to see which services handled the request.
   A failed payment call might explain why the frontend received an empty response.

## Verify the fix

After deploying the fix, repeat the checkout and check for new events from that release.
Choose **Resolve** when you believe the problem is fixed. If the same error happens again,
Outpost reopens the issue. A [new issue notification](/docs/learn/issues/#notification-channels)
won’t fire for a reopened issue.
