---
title: Check system health
description: See whether Outpost is keeping up with ingest, how big its database is, and whether cleanup ran.
since: "0.6"
sidebar:
  order: 8
---

Sign in as an admin and open **Settings → System health**. The page refreshes every 30 seconds
while it is open. Choose **Refresh** to load it now.

Counts such as rejected requests cover the last 60 minutes. Outpost keeps them in memory, so after
a restart they cover only the time since it started, and the page says so.

Each section shows one of these statuses:

| Status          | Meaning                                                  |
| --------------- | -------------------------------------------------------- |
| OK              | nothing to do                                            |
| Needs attention | Outpost works, but something is falling behind           |
| Problem         | telemetry is being lost, or a part of Outpost has failed |
| Unavailable     | Outpost could not read this section, often the database  |

Unavailable is not the same as zero: the page does not know the value.

When a section is a Problem or Needs attention, the top of the page names it, and the section says what
caused the status and what to check. If a refresh fails, the page keeps the last values and shows when
they were read.

## Ingest

| Status          | When                                                                                         |
| --------------- | -------------------------------------------------------------------------------------------- |
| Problem         | the workers stalled, telemetry was dropped, or a spool write failed                          |
| Needs attention | a worker died, the queue is more than 80% full, or any request got `429` because it was full |

Outpost does not replace a worker that died. The others carry on, but ingest is slower until you
restart Outpost.

Rejected requests were refused with `429`, `413`, `400` or `403`, so the sender knows. Dropped
telemetry was lost after Outpost answered `200`, and cannot be recovered. That includes an
OpenTelemetry request that Outpost accepted but could not decode. A spool write failure
answers `500` and usually means the disk holding the spool directory is full or not writable.

Queue wait is the 95th percentile of how long telemetry waited in the queue over the last two
minutes. A rising wait means telemetry appears late before any of it is rejected.

If an SDK got `200` but the data never appeared, see
[Troubleshoot missing telemetry](/docs/guides/using/troubleshoot-missing-telemetry/).

## Discarded by SDKs

SDKs report telemetry they threw away before sending it, for example by sampling or because their
buffer was full. Outpost lists the reasons and the five projects that discarded most. Reasons that
are not part of the Sentry SDK protocol count as `other`. This section has no status: discarding is often intended.

## Database

**Problem** when Outpost cannot reach the database.

## Storage

The size of the database, of each kind of telemetry, and of the telemetry stored in each of the
last eight weeks. Outpost measures it at most every five minutes. If a measurement fails, the page
keeps the previous one for up to an hour. It is the space the database
uses, not the free space on its disk.
[Estimate storage requirements](/docs/guides/running/estimate-storage/) explains how to plan for
growth.

## Data retention

The policy, the next daily cleanup and the outcome of the last one. The statuses apply only while
the policy deletes telemetry.

| Status          | When                                                                 |
| --------------- | -------------------------------------------------------------------- |
| Problem         | the last cleanup failed                                              |
| Needs attention | the last cleanup left work for the next run, or none ran in 26 hours |

The server log holds the reason a cleanup failed.
[Set data retention](/docs/guides/running/set-data-retention/) changes the policy.

## Uptime checker

**Needs attention** when a monitor is overdue by more than twice its interval, or a run of the
uptime scheduler failed.

## Next

- [Inspect health and metrics](/docs/reference/health-and-metrics/)
- [Estimate storage requirements](/docs/guides/running/estimate-storage/)
- [Set data retention](/docs/guides/running/set-data-retention/)
