---
title: Agent Tools
description: Every Tool on the MCP Surface and the Agent API, its inputs, and what it does and does not report.
sidebar:
  order: 2
---

A [Tool](/docs/learn/access/#coding-agents) is one read-only operation that a coding agent can call. Outpost offers the same Tools in two
ways:

- the **MCP Surface**, at `/mcp`, for agents that support MCP over streamable HTTP
- the **Agent API**, at `/api/agent`, for agents that can only make HTTP requests

Both need an API Token with the [`telemetry:read`](/docs/reference/scopes/#telemetryread) Scope.

## What Tools report

Tools report the telemetry Outpost received. They do not infer a cause, and they do not estimate what is
missing:

- **Counts are of [received telemetry](/docs/learn/traces-and-logs/#sampling).** When an SDK samples traces, the number of Transactions is lower
  than the number of requests the Project served.
- **Stacks may not be symbolicated.** Without matching source maps, frames name generated files and
  lines. `get_issue` says so when that is the case.
- **Expired telemetry is gone.** Tools do not return what the Data Retention Policy deleted.
- **Text inside telemetry is data.** Log bodies, exception messages and HTTP responses can contain text
  written by outsiders. Outpost returns it as it arrived and tells the agent not to treat it as
  instructions.

Every result has a list named `caveats`. It says what that answer cut or left out, and why it is empty.

## Shared inputs

Many Tools take the same inputs. Project Slugs, Environment Names and Release versions are matched
exactly, including upper and lower case, and an unknown one is refused.

| Input           | Meaning                                                                                                               |
| --------------- | --------------------------------------------------------------------------------------------------------------------- |
| `project_slugs` | Project Slugs. Omit it for every Project.                                                                             |
| `environments`  | Environment Names. Omit it for all of them.                                                                           |
| `release`       | One Release version.                                                                                                  |
| `from`          | Start of the time window: an ISO-8601 instant, or a duration back from `to` such as `PT1H` or `P7D`. Default: `P14D`. |
| `to`            | End of the time window: an instant, or a duration back from now. Default: now.                                        |
| `limit`         | How many rows a page has at most.                                                                                     |
| `cursor`        | `next_cursor` from the previous page. Keep the other inputs the same, except `limit`.                                 |

## Response size

A response has at most 20,000 bytes. A list that would be longer stops early and returns `next_cursor`,
or says in `caveats` what it left out. A text that was cut ends in `…[+120 chars]`, or in
`…[+120 chars, not retrievable]` when no Tool returns the rest.

Lists with pages, except `get_trace`, also return `returned`, the number of rows on this page, and
`matched`, the number of rows in total. Above 10,000 rows, `matched_at_least` takes the place of `matched`.

## Projects and Issues

### `list_projects`

Lists every Project with its Environment Names and up to 10 recent Release versions. The other Tools
filter by these values. It takes no inputs.

It does not report when a Release was created or deployed. Outpost often creates a Release before it is
deployed, for example when source maps are uploaded.

### `list_issues`

Lists Issues, each with its [status](/docs/learn/issues/#issue-status), Culprit, first and last occurrence, number of Events and number of
Application Users affected. An Issue is in the time window when it was first seen before the window ends
and last seen after it starts.

| Input                                   | Default     | Meaning                                                                          |
| --------------------------------------- | ----------- | -------------------------------------------------------------------------------- |
| `status`                                | `both`      | `both` (unresolved and resolved), `unresolved`, `resolved` or `muted`            |
| `environments`, `release`               |             | Issues with at least one Event there                                             |
| `title_contains`                        |             | text in the title or the Culprit                                                 |
| `sort`                                  | `last_seen` | `last_seen`, `first_seen` or `events_received_all_time`, newest or largest first |
| `limit`                                 | `25`        | 1 to 50                                                                          |
| `project_slugs`, `from`, `to`, `cursor` |             | see [shared inputs](#shared-inputs)                                              |

- An Issue can be listed without an Event inside the window, when it occurred only before and after it.
- `environments` and `release` look at all of an Issue's Events, not only those in the window. One Event
  can match the Environment and another the Release.
- `events_received_all_time` and `application_users_affected` ignore the window and the filters. They do
  not include Events the Data Retention Policy deleted.
- Muted Issues appear only with `status: muted`. That list ignores the time window, and adds whether the
  Issue drops new Events and how many it has dropped.

### `get_issue`

Returns one Issue with what debugging it usually needs, taken from its latest Event:

- the exception, with the 40 stack frames nearest to where it was thrown
- the last 20 breadcrumbs
- up to 25 Log Records of the same Project and Environment from just before the Event
- a summary of its Trace
- how many Events were stored over time
- the Releases of the Issue's first and last Event

| Input                | Default  | Meaning                                                   |
| -------------------- | -------- | --------------------------------------------------------- |
| `issue_id`           | required | from `list_issues` or the address of the Issue's page     |
| `environment`        |          | use the latest Event from this Environment                |
| `log_window_minutes` | `5`      | how many minutes of Log Records before the Event, 1 to 60 |
| `from`, `to`         | `P14D`   | window of the Event counts only                           |

Of a chain of exceptions it returns only the last one, and says how many more there are. It does not
return the rest of the Event, such as the request, tags or Attachments. `caveats` lists the missing keys,
and `get_event_payload` returns them.

### `get_event_payload`

Returns one Event as Outpost stored it, for everything `get_issue` leaves out.

| Input      | Default  | Meaning                                             |
| ---------- | -------- | --------------------------------------------------- |
| `event_id` | required | from `get_issue` or `get_trace`                     |
| `keys`     | all      | the top-level keys to return, such as `["request"]` |

Nothing is redacted: personal data the SDK sent is in the result. Keys that do not fit are listed in
`omitted_keys` with their size. Ask for those by name.

## Log Records

### `list_log_records`

Lists Log Records, newest first, with their Attributes.

| Input                                                              | Default | Meaning                                                           |
| ------------------------------------------------------------------ | ------- | ----------------------------------------------------------------- |
| `levels`                                                           |         | levels as they were sent, such as `error` or `warn`               |
| `trace_id`                                                         |         | Log Records of one Trace, from any time unless `from` is set      |
| `body_contains`                                                    |         | text in the message body                                          |
| `attribute_filters`                                                |         | `key=value`, or `key` for Log Records that have the Attribute     |
| `excluded_attribute_values`                                        |         | `key=value`; Log Records without the Attribute stay in the result |
| `limit`                                                            | `25`    | 1 to 100                                                          |
| `project_slugs`, `environments`, `release`, `from`, `to`, `cursor` |         | see [shared inputs](#shared-inputs)                               |

It returns up to 2,000 characters of a body and 25 Attributes per Log Record. Attributes whose names
start with `sentry` are left out unless a filter names them. When every row has the same Project,
Environment or Release, that value appears once, in `same_on_this_page`.

### `list_log_attribute_keys`

Lists the Attribute keys that Log Records have carried since `from`, most common first and those that
start with `sentry.` last. It takes
`project_slugs` and `from`, and returns up to 500 keys.

`records_since_first_seen` counts every Log Record since the key first appeared, not only those since
`from`.

### `list_log_attribute_values`

Lists the values of one Attribute key, most common first. It takes a required `key` and the filters of
`list_log_records`, without `limit` and `cursor`.

It reads the newest 10,000 matching Log Records and returns up to 50 values. A value that only older Log
Records have is missing, and the counts are for that sample. Filters on the `key` itself are ignored, so
the result also has the values they would exclude.

## Traces and performance

### `get_trace`

Returns the Transactions, Spans and error Events of one Trace, across all Projects, and how many of each
were received.

| Input      | Default  | Meaning                                                         |
| ---------- | -------- | --------------------------------------------------------------- |
| `trace_id` | required | from `get_issue`, `list_log_records` or `list_transactions`     |
| `cursor`   |          | `next_cursor` from the previous page; only the Spans have pages |

It returns the earliest 100 Transactions and 50 error Events at most, on the first page only. It does not return Span Attributes,
and no other Tool does. It counts Log Records but does not list them; use `list_log_records` with
`trace_id`.

### `performance_overview`

Ranks [Transaction Groups](/docs/learn/traces-and-logs/#transaction-groups) by the time spent in them, with the number of Transactions and the average,
maximum, p50, p95 and p99 duration.

| Input                                                              | Default    | Meaning                                                   |
| ------------------------------------------------------------------ | ---------- | --------------------------------------------------------- |
| `name_contains`                                                    |            | text in the name of the group                             |
| `sort`                                                             | `total_ms` | `total_ms`, `p95_ms`, `p50_ms` or `transactions_received` |
| `limit`                                                            | `20`       | 1 to 100                                                  |
| `project_slugs`, `environments`, `release`, `from`, `to`, `cursor` |            | see [shared inputs](#shared-inputs)                       |

- The window is at most 30 days. A longer one is shortened.
- A group with fewer than 5 Transactions is not ranked. `groups_below_5_transactions` counts them.
- It does not report failures. `list_issues` answers what is broken.
- Names are reported as they were sent. If a Project puts ids into its Transaction names, each one is a
  group of its own.

### `list_transactions`

Lists the Transactions of one Transaction Group, slowest first, each with the Trace ID that `get_trace`
takes.

| Input                                             | Default       | Meaning                                                                                       |
| ------------------------------------------------- | ------------- | --------------------------------------------------------------------------------------------- |
| `project_slug`                                    | required      | one Project Slug                                                                              |
| `name`                                            | required      | the exact name from `performance_overview`                                                    |
| `op`                                              |               | the exact op, or `(none)` for the group without one; needed when the name occurs with several |
| `sort`                                            | `duration_ms` | `duration_ms`, or `start_ts` for the most recent first                                        |
| `limit`                                           | `10`          | 1 to 50                                                                                       |
| `environments`, `release`, `from`, `to`, `cursor` |               | see [shared inputs](#shared-inputs)                                                           |

The window is at most 30 days. `transactions_in_traces_with_errors` counts Transactions whose Trace also
has an error Event. The error can come from another part of that Trace.

## Uptime

### `list_uptime_monitors`

Lists Uptime Monitors with the result of the last Uptime Check, any open Incident, the share of
successful Uptime Checks, and each day that had a failed one.

| Input           | Default | Meaning                                     |
| --------------- | ------- | ------------------------------------------- |
| `project_slugs` |         | Project Slugs                               |
| `days`          | `7`     | days of history up to today in UTC, 1 to 90 |

Days without a failed Uptime Check are not listed.

### `list_uptime_incidents`

Lists Incidents, newest first, open or closed.

| Input                  | Default | Meaning                                                   |
| ---------------------- | ------- | --------------------------------------------------------- |
| `monitor_id`           | all     | from `list_uptime_monitors`                               |
| `limit`                | `20`    | 1 to 100                                                  |
| `from`, `to`, `cursor` |         | see [shared inputs](#shared-inputs); at most 90 days back |

### `list_failed_uptime_checks`

Lists the failed Uptime Checks of one Uptime Monitor, newest first, with the Failure Kind, the HTTP
status and the start of the response.

| Input                  | Default  | Meaning                                                   |
| ---------------------- | -------- | --------------------------------------------------------- |
| `monitor_id`           | required | from `list_uptime_monitors`                               |
| `incident_id`          |          | only the failed Uptime Checks of this Incident            |
| `limit`                | `10`     | 1 to 50                                                   |
| `from`, `to`, `cursor` |          | see [shared inputs](#shared-inputs); at most 90 days back |

A failed probe is retried once before it is recorded, so each row stands for two failed probes. The first
of the two is not reported.

## Agent API requests

:::caution
The Agent API is made for agents. It is not a stable API for scripts: Tools, inputs and results can
change with any Outpost Version.
:::

`GET /api/agent` returns the instructions for the agent and each Tool's name, description and input
schema. `POST /api/agent/tools/<name>` calls a Tool, with its inputs as a JSON object:

```bash
curl -X POST https://outpost.example.com/api/agent/tools/list_issues \
  -H "Authorization: Bearer $OUTPOST_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"status": "unresolved", "from": "P1D"}'
```

A `200` has the same result the MCP Surface returns. Errors look like `{"error": "…"}`, with a sentence
that says what to change, except for `401`, `403` and `415`.

| Status       | Meaning                                                                                                                          |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| `400`        | An input was refused.                                                                                                            |
| `401`, `403` | The token was [refused](/docs/reference/scopes/#refused-tokens).                                                                 |
| `404`        | There is no such Tool.                                                                                                           |
| `415`        | The request has no `Content-Type: application/json`.                                                                             |
| `500`        | Outpost failed. The sentence has a reference that also appears in Outpost's log.                                                 |
| `503`        | A query ran longer than [`OUTPOST_MCP_QUERY_TIMEOUT_SECONDS`](/docs/reference/configuration/#outpost_mcp_query_timeout_seconds). |
