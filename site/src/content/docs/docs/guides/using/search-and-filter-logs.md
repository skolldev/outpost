---
title: Search and filter logs
description: Combine a message search with exact attribute filters, then follow a matching request across services.
sidebar:
  order: 10
---

Suppose your API logs `Rate limit exceeded` for several routes. You want to find the
requests to `/api/v2/search` and see what happened just before one of them failed.

## Find the message

Open **Logs**. Choose the API project, `production` and the time range of the failure.
Start with **All** levels. Enter `rate limit` in **Search log body**. This matches part
of the message and ignores case.

Select **warn** and **error** to keep both levels. Expand a matching row and check
whether the route appears in the message or in a separate field.

## Filter by the route

If the record has an `http.route` attribute, choose the filter icon beside its value.
You can also enter the filter directly.

1. Choose **Add filter** and enter `http.route` under **Key**.
2. Select **=** and enter `/api/v2/search` under **Value**.
3. Choose **Add**. Keep the message search to see only rate limit messages for that route.

Attribute values must match exactly, including case. If the route appears only in the
message, search for `/api/v2/search` in **Search log body** instead.

To see which other routes are affected, replace the equality filter with **≠** for
the same value. This [also includes records without the attribute](/docs/learn/traces-and-logs/#attribute-filters).

## Read the surrounding records

Expand a matching row. Under **Related**, choose **Context ±30 sec** to see nearby
records across projects in the same environment. Choose **Widen to ±2 min** if the
first retry happened earlier.

Nearby records can belong to other requests. If the record has a trace ID, choose
**Logs in this trace** to isolate that request. When **Trace →** is available,
[follow the request across services](/docs/features/traces/) to find where it spent time.

## Watch the next request

Restore the equality filter for `/api/v2/search` and turn on **Live tail**. Repeat the request
in a test environment with the matching environment selected. If you see **Show … new**, choose
it to reveal the queued records. Clear the message search to see other messages for the route.

## Next

- [Debug a production incident](/docs/guides/using/debug-a-production-incident/)
- [Configure distributed tracing](/docs/guides/using/configure-distributed-tracing/)
