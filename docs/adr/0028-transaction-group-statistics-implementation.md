# Transaction Group statistics: implementation

ADR-0015 computes Transaction Group statistics live over a bounded window, and ADR-0014 forbids normalizing names. This records how the leaderboard and detail queries do it.

## Decisions

- **There is no cursor.** Groups don't exist until every Transaction in the window is grouped, so keyset pagination doesn't apply. A response carries at most 100 groups; the statement fetches one more to detect truncation. Past the limit, users filter rather than page.
- **Groups need at least 5 samples to be ranked.** Below that, a single-sample group's duration would pose as its p50/p95/p99 and outrank real problems. `HAVING` runs before `ORDER BY`, so the floor applies to every sort. Ties break on the full key `(project_id, name, op)`, so group order and membership are stable across identical requests.
- **`distinct_groups` is a second pass, on purpose.** It counts every `(project, name, op)` before the sample floor. Folding it into the leaderboard would only count groups that survived the floor, which reads near zero on exactly the data it exists to warn about. Both statements share one filter builder so they describe the same window. `release` and `query` filter but are not part of the key.
- **One ordered-set aggregate computes every percentile.** `percentile_cont(ARRAY[...])` reads p50/p95/p99 off one sort and returns them in probe order. Percentile sorts index that array inside a subquery, because `ORDER BY` can't reference `percentiles[2]` directly. `min` is omitted, because it just measures cache hits. The leaderboard and detail view share the same statistics SQL, so the two screens can't disagree.
- **Sort keys are a whitelist of literals.** A request value is never interpolated. An unknown key is rejected, not swapped for the default.
- **The window is capped at 30 days.** "All time" would read every `txn` partition. The clamp is echoed (`rangeClamped`), even on a 404.
- **The detail view is keyed on `(project, name, op)`.** An absent or blank `op` means `op IS NULL`, not "any op"; averaging across ops would mix a route's pageload with its navigation. The query has no `GROUP BY`, so it always returns one row and a quiet group reads as a count of zero. The trend is computed only after the group is known to exist.
- **The key predicate is two branches, not `IS NOT DISTINCT FROM`.** That operator can't use `idx_txn_performance`'s third column, while `= ?` and `IS NULL` can.
- **The trend rides along in the detail response.** Unlike the log timeline (ADR-0011), this view doesn't paginate. The trend uses the `TimeBuckets` ladder (6-hour buckets at the 30-day cap, about 120 points) and reports p50/p95, not p99, which is too noisy at that sample size. It reports `count` so quiet intervals draw gaps. Empty buckets are omitted. Its window is not widened onto the grid, so the chart and the header describe the same Transactions, and it is ordered, because a line chart must be drawn in time order.
- **`maxGroups()` and `minSamples()` are exposed** so `performance_overview` discloses the real limits instead of a copy.
