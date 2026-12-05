ALTER TABLE uptime_check_daily ADD COLUMN success_latency_sum_ms bigint;

UPDATE uptime_check_daily d
SET success_latency_sum_ms = c.success_latency_sum_ms
FROM (
    SELECT monitor_id, (checked_at AT TIME ZONE 'UTC')::date AS day, count(*) AS total,
           coalesce(sum(latency_ms) FILTER (WHERE success), 0) AS success_latency_sum_ms
    FROM uptime_check
    GROUP BY 1, 2
) c
WHERE c.monitor_id = d.monitor_id AND c.day = d.day AND c.total = d.total;

ALTER TABLE uptime_check_daily DROP COLUMN latency_sum_ms;
