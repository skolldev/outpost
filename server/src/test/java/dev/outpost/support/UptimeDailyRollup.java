package dev.outpost.support;

import org.springframework.jdbc.core.simple.JdbcClient;

/**
 * Re-derives {@code uptime_check_daily} from the {@code uptime_check} rows a
 * test inserted directly. Production keeps the two in step inside
 * {@code UptimeCheckService.recordResult}, which stamps every Uptime Check
 * "now" — so a test that needs Checks in the past has to write them itself and
 * then call this, or the status page's rollup read sees none of them.
 * <p>
 * The statement is V19's backfill, so a test seeding through here also
 * exercises what an upgrade does to existing Checks.
 */
public final class UptimeDailyRollup {

	private UptimeDailyRollup() {
	}

	public static void rebuild(JdbcClient jdbc) {
		jdbc.sql("DELETE FROM uptime_check_daily").update();
		jdbc.sql("""
				INSERT INTO uptime_check_daily (monitor_id, day, total, failures, latency_sum_ms)
				SELECT monitor_id, (checked_at AT TIME ZONE 'UTC')::date, count(*),
				       count(*) FILTER (WHERE NOT success), sum(latency_ms)
				FROM uptime_check
				GROUP BY 1, 2
				""").update();
	}

}
