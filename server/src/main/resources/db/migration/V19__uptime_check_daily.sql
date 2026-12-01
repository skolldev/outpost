-- The uptime status page draws 90 daily stripes per Uptime Monitor. It used to
-- derive them per request by aggregating `uptime_check` over the whole window,
-- which V6 sized per Monitor (~260k rows per 90 days at a 30 s interval) but the
-- page reads for every Monitor at once: 20 such Monitors are 5.2M rows scanned
-- and grouped on each page load, about 1.9 s measured on Postgres 17, growing
-- linearly with Monitors and history.
--
-- This rollup holds what the page shows — one row per Monitor per UTC day — so
-- the read is O(monitors x days) whatever the probe interval. UptimeCheckService
-- upserts into it in the same transaction that inserts the Uptime Check, so the
-- two cannot drift; the day is UTC because the page's window is whole UTC days.
--
-- latency_sum_ms rather than an average: a sum can be incremented per Check and
-- divided on read, an average cannot.
--
-- The upsert rewrites one row per Monitor up to 2,880 times a day. No indexed
-- column changes, so those are HOT updates and add no index entries.
CREATE TABLE uptime_check_daily (
    monitor_id     bigint NOT NULL REFERENCES uptime_monitor (id) ON DELETE CASCADE,
    day            date NOT NULL,   -- UTC day of uptime_check.checked_at
    total          int NOT NULL CHECK (total > 0),
    failures       int NOT NULL CHECK (failures BETWEEN 0 AND total),
    latency_sum_ms bigint NOT NULL,
    PRIMARY KEY (monitor_id, day)
);

-- Backfill from the retained Uptime Checks. One pass over `uptime_check`: about
-- 0.7 s for 5.2M rows on a development machine; no upgrade of a populated
-- installation has been timed. Flyway runs before the scheduler starts, so
-- nothing inserts Checks concurrently.
INSERT INTO uptime_check_daily (monitor_id, day, total, failures, latency_sum_ms)
SELECT monitor_id, (checked_at AT TIME ZONE 'UTC')::date, count(*),
       count(*) FILTER (WHERE NOT success), sum(latency_ms)
FROM uptime_check
GROUP BY 1, 2;
