# Uptime probing, incidents and the daily rollup

These decisions cover how Uptime Monitors are probed, how Incidents open and close, and how the status page stays cheap.

## Decisions

- **Scheduling.** One coordinator thread polls for due monitors and fans probes out to virtual threads, with one in-flight probe per monitor. Before probing, it claims the monitor with a provisional re-arm, which survives a rollback of result recording, so a failed write doesn't cause an immediate re-probe. The in-flight set is cleared on `start()`. Shutdown doesn't wait for probes, which linger at most one timeout (30s or less). This assumes one instance (ADR-0001); multiple replicas would need `FOR UPDATE SKIP LOCKED` on the due query.
- **A failure is retried once.** Only the retry's outcome is recorded, so a single dropped connection doesn't count as downtime.
- **A probe is a GET that succeeds on a final status below 400** within the timeout. Failures come back as results, never exceptions, and explain themselves: a `FailureKind`, the URL that redirects ended on, and for HTTP errors a short textual body excerpt plus a few allow-listed headers (enough to explain the failure, little enough to leak nothing else). The body is drained against the remaining probe deadline, because the request timeout only covers headers. Internal addresses may be probed, because URLs are admin-configured on a self-hosted install (no SSRF allowlist).
- **Connect and response timeouts are one `FailureKind`.** The client's fixed connect timeout is longer than most monitors' request timeout, so a hanging connect trips the request timeout first and a split would mislabel it. Errors are classified by walking the cause chain, because the client wraps the useful exception.
- **Incidents.** The third consecutive failure opens an Incident; inserts are idempotent through a partial unique index, and `xmax = 0` marks the actual insert, so the notification fires once. The first success closes it, and `RETURNING` produces an occurrence only on a real transition. This needs no locking, because the scheduler already serializes probes per monitor. When the Incident is recognised, the whole current failure run is tagged to it. Any monitor edit resets the streak and re-checks immediately. Notifications publish after commit and are fire-and-forget (ADR-0005).
- **The daily rollup is maintained on write.** `uptime_check_daily` is incremented in the same transaction as the check insert, so `now()` agrees with `checked_at` and a rollback undoes both. The status page reads one row per monitor per day, independent of probe frequency; the aggregate it replaced read millions of rows. The page always shows a fixed 90-day window, independent of the global range filter.
- **The last check uses one `LIMIT 1` probe per monitor**, not `DISTINCT ON`. Postgres has no skip scan, so `DISTINCT ON` would read every check. Open Incidents come from the partial unique index. Failed checks come from the partial `idx_uptime_check_failed`, so a healthy monitor's successes are never read. A monitor with no checks reads `unknown`, not `up`.
- **The read side is a public `UptimeStatusService`** with two consumers: the controller and the `uptime_status` Tool. Each passes its own `JdbcClient`, so the MCP timeout can't leak into UI queries. `UptimeQuery` mirrors `SearchQuery` as a separate type (ADR-0016).
- **The MCP field is `successful_checks_pct`, not `uptime_pct`** (ADR-0014): it measures probe success, not availability. It is null, not 0, when nothing was probed.
- **`uptime_status` counts history in UTC days, bound into the statement.** `days=1` means "since UTC midnight", not "the last 24 hours", because the history comes from the daily rollup, whose rows are UTC days.
- **Test probes are synchronous** and never recorded or counted toward Incidents.

## UI

- **Uptime views use a fixed 90-day UTC window**, independent of the global range filter. A stripe links to its Monitor's page narrowed to that day (`day=YYYY-MM-DD`), which narrows both the Incident timeline and the failed Checks.
- **Downtime runs from `opened_at`**, when the Incident was recognised, matching the Notifications already sent. `first_failed_at`, the earliest retained failed Check, is shown as how long failures preceded recognition.
- **Failure details are text.** The response excerpt is interpolated, never rendered as HTML. The raw error is shown only when the headline doesn't already say it. Checks recorded before failure details were captured have them null.
