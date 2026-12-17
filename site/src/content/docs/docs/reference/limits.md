---
title: Limits
description: Size limits, time limits and history limits, and which of them you can change.
sidebar:
  order: 7
---

A limit with a link can be changed with that setting. The others are fixed.

## Installation

- Outpost runs as one instance. It has no replicas and no high availability, and an upgrade stops it
  before the new version starts.
- Delivery of telemetry is not guaranteed. Outpost answers before it saves, so a crash, or a shutdown that
  takes too long, loses what was still queued.
- An Installation is not divided into teams. Every Outpost User can see every Project.

## Ingest

| Limit                                        | Value        | Setting                                                                                                                               |
| -------------------------------------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| Request size, as sent                        | 4 MiB        | [`OUTPOST_INGEST_MAX_ENVELOPE_WIRE_BYTES`](/docs/reference/configuration/#outpost_ingest_max_envelope_wire_bytes)                       |
| Request size, decompressed                   | 20 MiB       | [`OUTPOST_INGEST_MAX_ENVELOPE_DECOMPRESSED_BYTES`](/docs/reference/configuration/#outpost_ingest_max_envelope_decompressed_bytes)       |
| One item in a Sentry envelope                | 1 MiB        | fixed                                                                                                                                 |
| Requests waiting to be processed             | 50,000       | [`OUTPOST_INGEST_QUEUE_CAPACITY`](/docs/reference/configuration/#outpost_ingest_queue_capacity)                                         |
| Age of a timestamp when it arrives           | 30 days      | fixed                                                                                                                                 |
| Timestamp ahead of Outpost's clock           | 1 hour       | fixed                                                                                                                                 |

An item over 1 MiB fails the whole envelope with a `413`. An Attachment over 1 MiB is only left out.

Telemetry with a timestamp outside these limits is stored with the time it arrived.

## Source maps

| Limit                                     | Value   |
| ----------------------------------------- | ------- |
| Upload size `sentry-cli` is told to keep to | 32 MiB  |
| One file in an Artifact Bundle, unpacked  | 256 MiB |

## History

| What                            | Kept for                                                                  |
| ------------------------------- | ------------------------------------------------------------------------- |
| Events, Log Records, Transactions and Spans | forever, or 30, 60, 90 or 180 days with data retention on     |
| Uptime Checks and closed Incidents          | 90 days, or the data retention period if that is on           |
| Delivery history of Notification Channels   | 30 days                                                       |

Expired data is deleted once a day, at 02:00 UTC.

## Performance

| Limit                                                       | Value   |
| ----------------------------------------------------------- | ------- |
| Time range of Transaction Group statistics                  | 30 days |
| Transactions a group needs before it is ranked              | 5       |
| Transaction Groups listed in the Performance view           | 100     |

## Uptime

| Limit                             | Value                                             |
| --------------------------------- | ------------------------------------------------- |
| Time between Uptime Checks        | 30 seconds, or 1, 5, 15 or 60 minutes             |
| Timeout of a probe                | 1 to 30 seconds, 10 by default                    |
| Failed Uptime Checks that open an Incident | 3 in a row                               |
| Response kept from a failed Uptime Check   | the first 2 KiB of a text response       |

## Notifications

| Limit                                         | Value       |
| --------------------------------------------- | ----------- |
| Notifications to one Notification Channel     | 10 a minute |

[Webhook payloads](/docs/reference/webhook-payloads/#delivery) describes what happens above that.

## Agent Tools

| Limit                     | Value        | Setting                                                                                                     |
| ------------------------- | ------------ | ----------------------------------------------------------------------------------------------------------- |
| Size of a response        | 20,000 bytes | fixed                                                                                                       |
| Run time of a query       | 15 seconds   | [`OUTPOST_MCP_QUERY_TIMEOUT_SECONDS`](/docs/reference/configuration/#outpost_mcp_query_timeout_seconds)       |

[Agent Tools](/docs/reference/agent-tools/) lists the limits of each Tool.

## Access

| Limit                      | Value                              |
| -------------------------- | ---------------------------------- |
| Session                    | 14 days                            |
| Invitation                 | 7 days, one use                    |
| Password Reset             | 24 hours, one use                  |
| Expiry of an API Token     | 7, 30, 90 or 365 days, or never    |
| Project Slug               | 64 characters: `a` to `z`, `0` to `9` and `-` |
| Project Name               | 64 characters                      |
