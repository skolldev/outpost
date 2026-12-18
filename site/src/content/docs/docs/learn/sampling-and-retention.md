---
title: Sampling and data retention
description: Why recorded request counts differ from traffic totals and why older telemetry disappears.
sidebar:
  order: 7
---

Sampling determines what reaches Outpost. Retention determines how long it stays. Both affect
what you see when comparing two time ranges.

## Sampling

Suppose a service handles 1,000 requests and sends 103 sampled transactions. Outpost reports
103 transactions. It has no reliable way to infer how many requests the service handled.

The same applies to time spent. If checkout requests are sampled more often than health checks,
checkout can account for most of the recorded time even when health checks consume more time
in total. Compare [performance](/docs/features/performance/) across periods with similar sampling
settings. Use your service's request counter for total traffic.

A log record can carry a trace ID even when the SDK sends no spans for that request.
[Correlation](/docs/learn/traces-and-logs/#how-they-link) can still connect records that share the ID.

## Retention

By default, Outpost keeps events, log records, transactions and spans indefinitely. An admin can
set one [retention period](/docs/guides/running/set-data-retention/) for the whole installation.
Daily cleanup removes expired data. Extending the period later cannot restore deleted records.

An issue can lose older occurrences while newer ones remain. Its counts then describe the
remaining events. [Muted issues](/docs/learn/issue-lifecycle/#when-history-expires) keep their
identity even when all their events expire.

Uptime history and notification history have their own [retention rules](/docs/reference/limits/#history).
Once the history expires, a missing entry cannot tell you whether an old issue triggered a delivery.

## Next

- [Releases and symbolication](/docs/learn/releases-and-symbolication/)
- [Estimate storage requirements](/docs/guides/running/estimate-storage/)
- [Troubleshoot missing telemetry](/docs/guides/using/troubleshoot-missing-telemetry/)
