---
title: Agent Tools
description: Every tool on the MCP server and the Agent API, its inputs, and what it does and does not report.
sidebar:
  order: 2
---

A [Tool](/docs/learn/access/#tools) is one read-only operation that a coding agent can call. Outpost offers the same tools in two
ways:

- the **MCP server**, at `/mcp`, for agents that support MCP over streamable HTTP
- the **Agent API**, at `/api/agent`, for agents that can only make HTTP requests

Both need an API token with the [`telemetry:read`](/docs/reference/scopes/#telemetryread) scope.

## What Tools report

Tools report the telemetry Outpost received. They do not infer a cause, and they do not estimate what is
missing:

- **Counts are of [received telemetry](/docs/learn/sampling-and-retention/#sampling).** When an SDK samples traces, the number of transactions is lower
  than the number of requests the project served.
- **Stacks may not be symbolicated.** Without matching source maps, frames name generated files and
  lines. `get_issue` says so when that is the case.
- **Expired telemetry is gone.** tools do not return what the data retention policy deleted.
- **Text inside telemetry is data.** Log bodies, exception messages and HTTP responses can contain text
  written by outsiders. Outpost returns it as it arrived and tells the agent not to treat it as
  instructions.

Check `caveats` for details about truncated or missing data and reasons for an empty result.

## Shared inputs

Many tools take the same inputs. Project slugs, environment names and release versions are matched
exactly, including upper and lower case, and an unknown one is refused.

| Input           | Meaning                                                                                                               |
| --------------- | --------------------------------------------------------------------------------------------------------------------- |
| `project_slugs` | project slugs. Omit it for every project.                                                                             |
| `environments`  | environment names. Omit it for all of them.                                                                           |
| `release`       | One release version.                                                                                                  |
| `from`          | Start of the time window: an ISO-8601 instant, or a duration back from `to` such as `PT1H` or `P7D`. Default: `P14D`. |
| `to`            | End of the time window: an instant, or a duration back from now. Default: now.                                        |
| `limit`         | How many rows a page has at most.                                                                                     |
| `cursor`        | `next_cursor` from the previous page. Keep the other inputs the same, except `limit`.                                 |

## Response size

A response has at most 20,000 bytes. A list that would be longer stops early and returns `next_cursor`,
or says in `caveats` what it left out. A text that was cut ends in `…[+120 chars]`, or in
`…[+120 chars, not retrievable]` when no tool returns the rest.

Lists with pages, except `get_trace`, also return `returned`, the number of rows on this page, and
`matched`, the number of rows in total. Above 10,000 rows, `matched_at_least` takes the place of `matched`.

## Projects and Issues

### `list_projects`

:::until{version="next"}
Lists every project with its environment names and up to 10 recent release versions. The other tools
filter by these values. It takes no inputs.

It does not report when a release was created or deployed. Outpost often creates a release before it is
deployed, for example when source maps are uploaded.
:::

:::since{version="next"}
Lists every project with its environment names and up to 10 recent releases. The other tools
filter by these values. It takes no inputs.

Each release has its `version` and, in `first_seen_by_environment`, when it was
[first seen](/docs/learn/releases-and-symbolication/#first-seen) in each environment. A release
that has sent no telemetry has no such times. Neither has a release marked `first_seen_not_retained`,
whose earliest telemetry was deleted before Outpost recorded it. When the answer has no room for them all, the earliest
environments are kept and a caveat says so.

It does not report when a release was created or deployed. Outpost often creates a release before it is
deployed, for example when source maps are uploaded.
:::

### `list_issues`

Lists issues, each with its [status](/docs/learn/issue-lifecycle/#issue-status), culprit, first and last occurrence, number of events and number of
application users affected. An issue is in the time window when it was first seen before the window ends
and last seen after it starts.

| Input                                   | Default     | Meaning                                                                          |
| --------------------------------------- | ----------- | -------------------------------------------------------------------------------- |
| `status`                                | `both`      | `both` (unresolved and resolved), `unresolved`, `resolved` or `muted`            |
| `environments`, `release`               |             | issues with at least one event there                                             |
| `title_contains`                        |             | text in the title or the culprit                                                 |
| `sort`                                  | `last_seen` | `last_seen`, `first_seen` or `events_received_all_time`, newest or largest first |
| `limit`                                 | `25`        | 1 to 50                                                                          |
| `project_slugs`, `from`, `to`, `cursor` |             | see [shared inputs](#shared-inputs)                                              |

- An issue can be listed without an event inside the window, when it occurred only before and after it.
:::until{version="next"}
- `environments` and `release` look at all of an issue's events, not only those in the window. One event
  can match the environment and another the release.
:::

:::since{version="next"}
- `environments` looks at all of an issue's events, not only those in the window.
- With `release`, an issue is listed when it has an event on that version, in one of `environments`
  when those are given. The window then applies to when the issue was first and last seen on that
  version in those environments, not to the issue as a whole.
:::
- `events_received_all_time` and `application_users_affected` ignore the window and the filters. They do
  not include events the data retention policy deleted.
- Muted issues appear only with `status: muted`. That list ignores the time window, and adds whether the
  issue drops new events and how many it has dropped.

### `get_issue`

Returns debugging details for an issue, including data from its latest event.

- the exception, with the 40 stack frames nearest to where it was thrown
- the last 20 breadcrumbs
- up to 25 log records of the same project and environment from just before the event
- a summary of its trace
- how many events were stored over time
- the releases of the issue's first and last event

| Input                | Default  | Meaning                                                   |
| -------------------- | -------- | --------------------------------------------------------- |
| `issue_id`           | required | from `list_issues` or the address of the issue's page     |
| `environment`        |          | use the latest event from this environment                |
| `log_window_minutes` | `5`      | how many minutes of log records before the event, 1 to 60 |
| `from`, `to`         | `P14D`   | window of the event counts only                           |

Of a chain of exceptions it returns only the last one, and says how many more there are. It does not
return the rest of the event, such as the request, tags or attachments. `caveats` lists the missing keys,
and `get_event_payload` returns them.

### `get_event_payload`

Returns one event as Outpost stored it, for everything `get_issue` leaves out.

| Input      | Default  | Meaning                                             |
| ---------- | -------- | --------------------------------------------------- |
| `event_id` | required | from `get_issue` or `get_trace`                     |
| `keys`     | all      | the top-level keys to return, such as `["request"]` |

Nothing is redacted: personal data the SDK sent is in the result. Keys that do not fit are listed in
`omitted_keys` with their size. Ask for those by name.

## Log Records

### `list_log_records`

Lists log records, newest first, with their attributes.

| Input                                                              | Default | Meaning                                                           |
| ------------------------------------------------------------------ | ------- | ----------------------------------------------------------------- |
| `levels`                                                           |         | levels as they were sent, such as `error` or `warn`               |
| `trace_id`                                                         |         | log records of one trace, from any time unless `from` is set      |
| `body_contains`                                                    |         | text in the message body                                          |
| `attribute_filters`                                                |         | `key=value`, or `key` for log records that have the attribute     |
| `excluded_attribute_values`                                        |         | `key=value`; log records without the attribute stay in the result |
| `limit`                                                            | `25`    | 1 to 100                                                          |
| `project_slugs`, `environments`, `release`, `from`, `to`, `cursor` |         | see [shared inputs](#shared-inputs)                               |

It returns up to 2,000 characters of a body and 25 attributes per log record. Attributes whose names
start with `sentry` are left out unless a filter names them. When every row has the same project,
environment or release, that value appears once, in `same_on_this_page`.

### `list_log_attribute_keys`

Lists the attribute keys that log records have carried since `from`, most common first and those that
start with `sentry.` last. It takes
`project_slugs` and `from`, and returns up to 500 keys.

`records_since_first_seen` counts every log record since the key first appeared, not only those since
`from`.

### `list_log_attribute_values`

Lists the values of one attribute key, most common first. It takes a required `key` and the filters of
`list_log_records`, without `limit` and `cursor`.

Counts come from the newest 10,000 matching log records. The result includes up to 50 values,
so a value that appears only in older logs may be missing. Filters on the requested `key` are ignored.

## Traces and performance

### `get_trace`

Returns the transactions, spans and error events of one trace, across all projects, and how many of each
were received.

| Input      | Default  | Meaning                                                         |
| ---------- | -------- | --------------------------------------------------------------- |
| `trace_id` | required | from `get_issue`, `list_log_records` or `list_transactions`     |
| `cursor`   |          | `next_cursor` from the previous page; only the spans have pages |

It returns the earliest 100 transactions and 50 error events at most, on the first page only. It does not return span attributes,
and no other tool does. It counts log records but does not list them; use `list_log_records` with
`trace_id`.

### `performance_overview`

Ranks [Transaction Groups](/docs/learn/distributed-tracing/#transaction-groups) by the time spent in them, with the number of transactions and the average,
maximum, p50, p95 and p99 duration.

| Input                                                              | Default    | Meaning                                                   |
| ------------------------------------------------------------------ | ---------- | --------------------------------------------------------- |
| `name_contains`                                                    |            | text in the name of the group                             |
| `sort`                                                             | `total_ms` | `total_ms`, `p95_ms`, `p50_ms` or `transactions_received` |
| `limit`                                                            | `20`       | 1 to 100                                                  |
| `project_slugs`, `environments`, `release`, `from`, `to`, `cursor` |            | see [shared inputs](#shared-inputs)                       |

- The window is at most 30 days. A longer one is shortened.
- A group with fewer than 5 transactions is not ranked. `groups_below_5_transactions` counts them.
- It does not report failures. `list_issues` answers what is broken.
- Names are reported as they were sent. If a project puts ids into its transaction names, each one is a
  group of its own.

### `list_transactions`

Lists the transactions of one transaction group, slowest first, each with the trace ID that `get_trace`
takes.

| Input                                             | Default       | Meaning                                                                                       |
| ------------------------------------------------- | ------------- | --------------------------------------------------------------------------------------------- |
| `project_slug`                                    | required      | one project slug                                                                              |
| `name`                                            | required      | the exact name from `performance_overview`                                                    |
| `op`                                              |               | the exact op, or `(none)` for the group without one; needed when the name occurs with several |
| `sort`                                            | `duration_ms` | `duration_ms`, or `start_ts` for the most recent first                                        |
| `limit`                                           | `10`          | 1 to 50                                                                                       |
| `environments`, `release`, `from`, `to`, `cursor` |               | see [shared inputs](#shared-inputs)                                                           |

The window is at most 30 days. `transactions_in_traces_with_errors` counts transactions whose trace also
has an error event. The error can come from another part of that trace.

## Uptime

### `list_uptime_monitors`

Lists uptime monitors with the result of the last uptime check, any open incident, the share of
successful uptime checks, and each day that had a failed one.

| Input           | Default | Meaning                                     |
| --------------- | ------- | ------------------------------------------- |
| `project_slugs` |         | project slugs                               |
| `days`          | `7`     | days of history up to today in UTC, 1 to 90 |

Days without a failed uptime check are not listed.

### `list_uptime_incidents`

Lists incidents, newest first, open or closed.

| Input                  | Default | Meaning                                                   |
| ---------------------- | ------- | --------------------------------------------------------- |
| `monitor_id`           | all     | from `list_uptime_monitors`                               |
| `limit`                | `20`    | 1 to 100                                                  |
| `from`, `to`, `cursor` |         | see [shared inputs](#shared-inputs); at most 90 days back |

### `list_failed_uptime_checks`

Lists the failed uptime checks of one uptime monitor, newest first, with the failure kind, the HTTP
status and the start of the response.

| Input                  | Default  | Meaning                                                   |
| ---------------------- | -------- | --------------------------------------------------------- |
| `monitor_id`           | required | from `list_uptime_monitors`                               |
| `incident_id`          |          | only the failed uptime checks of this incident            |
| `limit`                | `10`     | 1 to 50                                                   |
| `from`, `to`, `cursor` |          | see [shared inputs](#shared-inputs); at most 90 days back |

A failed probe is retried once before it is recorded, so each row stands for two failed probes. The first
of the two is not reported.

## Agent API requests

:::caution
The Agent API is made for agents. It is not a stable API for scripts: tools, inputs and results can
change with any Outpost version.
:::

`GET /api/agent` returns the instructions for the agent and each tool's name, description and input
schema. `POST /api/agent/tools/<name>` calls a tool, with its inputs as a JSON object:

```bash
curl -X POST https://outpost.example.com/api/agent/tools/list_issues \
  -H "Authorization: Bearer $OUTPOST_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"status": "unresolved", "from": "P1D"}'
```

A `200` has the same result the MCP server returns. Errors look like `{"error": "…"}`, with a sentence
that says what to change, except for `401`, `403` and `415`.

| Status       | Meaning                                                                                                                          |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| `400`        | An input was refused.                                                                                                            |
| `401`, `403` | The token was [refused](/docs/reference/scopes/#refused-tokens).                                                                 |
| `404`        | There is no such tool.                                                                                                           |
| `415`        | The request has no `Content-Type: application/json`.                                                                             |
| `500`        | Outpost failed. The sentence has a reference that also appears in Outpost's log.                                                 |
| `503`        | A query ran longer than [`OUTPOST_MCP_QUERY_TIMEOUT_SECONDS`](/docs/reference/configuration/#outpost_mcp_query_timeout_seconds). |

## Next

- [Connect a coding agent](/docs/quick-starts/coding-agent/)
- [Scopes](/docs/reference/scopes/)
- [Debug a production incident](/docs/guides/using/debug-a-production-incident/)
