# Data retention mechanics

The Data Retention Policy is opt-in and installation-wide. These decisions cover how expiry is carried out without hurting ingest.

## Decisions

- **Cleanup runs daily at 02:00 UTC** on a `SmartLifecycle`-owned executor, recreated on every `start()`.
- **Expired telemetry is dropped by partition, not deleted by row.** Weekly partitions lying entirely before the cutoff are dropped, which reclaims disk immediately. Only the boundary partition is row-deleted. Eligibility compares a partition's *upper* bound, so current and future partitions are never eligible. `DROP TABLE`'s ACCESS EXCLUSIVE wait is bounded by a lock timeout. `onlyIfEmpty` checks for rows under the same lock, so a concurrent insert can't lose a committed row. Week boundaries must match `PartitionManager`'s Monday-UTC grid.
- **Each step runs in its own timed transaction**, so no step pins the vacuum horizon, and a timeout just defers that step. Event cleanup is chunked per project through `EventStore.expireEvents`, which gives up on a Project that ingestion holds, so ingestion wins. Event partitions are dropped only if no project was deferred, because a deferred project may still own rows in those weeks.
- **Aggregates are rebuilt from the surviving rows.** Users-affected is rebuilt as membership from surviving events, in exactly the same form as it is counted (`count(DISTINCT md5(user_ident))`), so the two agree. The rebuild leaves the Issue's level as it is, like its title and culprit: Events don't store a title or culprit, so recomputing only the level could pair one Event's title with another's level.
- **An ignored Issue survives losing all its Events** (#226). Otherwise ignoring would be forgotten one retention window later, and the next occurrence would arrive as a new Issue with a Notification. Its `event_count` and `users_affected` are zeroed, matching the rebuild-from-survivors rule. The time it was last seen and its ignored counters are kept. *Amended by ADR-0051:* this now holds for every muted Issue, whether or not it drops new Events.
- **Orphaned txn/spans are found only in the boundary week.** A span can outlive its txn across the cutoff. Orphans are found by an anti-join scoped to the boundary week. That is sound because a span starts within a week of its txn, and fast because it stays a single-partition indexed scan.
- **Uptime history is always capped**, at the 90-day default even when the policy is off, so check rows can't grow without bound. The daily rollup is pruned in whole UTC days: the cutoff's own day keeps its row.
- **Notification history is pruned after 30 days**, always (#47). The table is low-volume, so this is a plain single-transaction delete.
