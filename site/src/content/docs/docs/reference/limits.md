---
title: Limits
description: Size limits, time limits and history limits, and which of them you can change.
sidebar:
  order: 8
---

A limit can be changed where a setting is linked or named. All others are fixed.

## Installation

[Architecture and deployment](/docs/learn/architecture/) explains why these limits exist.

- Outpost runs as one instance. It has no replicas and no high availability, and an upgrade stops it
  before the new version starts.
- Delivery of telemetry is not guaranteed. Outpost answers before it saves, so a crash, or a shutdown that
  takes too long, loses what was still queued.
- An installation is not divided into teams. Every Outpost user can see every project.

## Ingest

| Limit                              | Value   | Setting                                                                                                                           |
| ---------------------------------- | ------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Request size, as sent              | 4 MiB   | [`OUTPOST_INGEST_MAX_ENVELOPE_WIRE_BYTES`](/docs/reference/configuration/#outpost_ingest_max_envelope_wire_bytes)                 |
| Request size, decompressed         | 20 MiB  | [`OUTPOST_INGEST_MAX_ENVELOPE_DECOMPRESSED_BYTES`](/docs/reference/configuration/#outpost_ingest_max_envelope_decompressed_bytes) |
| One item in a Sentry envelope      | 1 MiB   | fixed                                                                                                                             |
| Requests waiting to be processed   | 50,000  | [`OUTPOST_INGEST_QUEUE_CAPACITY`](/docs/reference/configuration/#outpost_ingest_queue_capacity)                                   |
| Age of a timestamp when it arrives | 30 days | fixed                                                                                                                             |
| Timestamp ahead of Outpost's clock | 1 hour  | fixed                                                                                                                             |

An item over 1 MiB fails the whole envelope with a `413`. An attachment over 1 MiB is only left out.

Telemetry with a timestamp outside these limits is stored with the time it arrived.

:::until{version="next"}
Outpost cannot store the NUL character (`U+0000`). An event, transaction, span or log record with one in its
text is lost, although the sender gets a `200`.
:::

:::since{version="next"}
When the project key is only in the envelope itself, the first line of the envelope may have at most 16 KiB. A longer
one gets a `413`.

Outpost cannot store the NUL character (`U+0000`), so it replaces each one in the text of an event, transaction,
span or log record with the replacement character `�` (`U+FFFD`).
:::

:::since{version="next"}
## Open connections

Every open connection uses memory, so the limit follows the maximum heap of Java. By default that is a quarter of the
container's memory limit, which gives:

| Memory limit | Open connections |
| ------------ | ---------------- |
| 512 MB       | about 500        |
| 1 GB         | about 1,000      |
| 2 GB         | about 2,000      |
| 8 GB or more | 8,192            |

To set another limit, use [`OUTPOST_MAX_CONNECTIONS`](/docs/reference/configuration/#outpost_max_connections).

At the limit, up to 1,000 new connections wait until others close, and any beyond that fail. Once half of the
limit is in use, Outpost closes each connection after its response, so that clients do not keep it while they are
idle. A connection that never sends a request closes after 20 seconds.
:::

## Source maps

| Limit                                       | Value   |
| ------------------------------------------- | ------- |
| Upload size `sentry-cli` is told to keep to | 32 MiB  |
| One file in an artifact bundle, unpacked    | 256 MiB |

## History

| What                                        | Kept for                                                        |
| ------------------------------------------- | --------------------------------------------------------------- |
| events, log records, transactions and spans | forever, or 30, 60, 90 or 180 days with a data retention policy |
| uptime checks and closed incidents          | 90 days, or the data retention policy's period if one is set    |
| Delivery history of notification channels   | 30 days                                                         |

Expired data is deleted once a day, at 02:00 UTC. [Set data retention](/docs/guides/running/set-data-retention/) to change the cleanup period.

## Performance

| Limit                                           | Value   |
| ----------------------------------------------- | ------- |
| Time range of transaction group statistics      | 30 days |
| transactions a group needs before it is ranked  | 5       |
| transaction groups listed under **Performance** | 100     |

## Uptime

| Limit                                      | Value                                 |
| ------------------------------------------ | ------------------------------------- |
| Time between uptime checks                 | 30 seconds, or 1, 5, 15 or 60 minutes |
| Timeout of a probe                         | 1 to 30 seconds, 10 by default        |
| Failed uptime checks that open an incident | 3 in a row                            |
| Response kept from a failed uptime check   | the first 2 KiB of a text response    |

## Notifications

| Limit                                     | Value       |
| ----------------------------------------- | ----------- |
| notifications to one notification channel | 10 a minute |

[Webhook payloads](/docs/reference/webhook-payloads/#delivery) describes what happens above that.

## Agent Tools

A response has a [maximum size](/docs/reference/agent-tools/#response-size), and a query a
[maximum run time](/docs/reference/configuration/#outpost_mcp_query_timeout_seconds). Each
[Tool](/docs/reference/agent-tools/) has limits of its own.

## Access

| Limit                  | Value                                         |
| ---------------------- | --------------------------------------------- |
| session                | 14 days                                       |
| invitation             | 7 days, one use                               |
| password reset         | 24 hours, one use                             |
| Expiry of an API token | 7, 30, 90 or 365 days, or never               |
| project slug           | 64 characters: `a` to `z`, `0` to `9` and `-` |
| project name           | 64 characters                                 |

:::since{version="next"}
A request without a session or an API token, such as a sign-in, may carry at most 16 KiB. A larger one gets a `413`.
Telemetry has the [ingest limits](#ingest) instead.

When many people sign in at the same moment, Outpost checks their passwords in turn. If too many are waiting, it answers
`429`, and trying again a moment later works.
:::

## Next

- [Estimate storage requirements](/docs/guides/running/estimate-storage/)
- [Set data retention](/docs/guides/running/set-data-retention/)
- [Troubleshoot missing telemetry](/docs/guides/using/troubleshoot-missing-telemetry/)
