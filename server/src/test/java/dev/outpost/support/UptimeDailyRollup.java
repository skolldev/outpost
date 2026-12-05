package dev.outpost.support;

import org.springframework.jdbc.core.simple.JdbcClient;

public final class UptimeDailyRollup {

	private UptimeDailyRollup() {
	}

	public static void rebuild(JdbcClient jdbc) {
		jdbc.sql("DELETE FROM uptime_check_daily").update();
		jdbc.sql("""
				INSERT INTO uptime_check_daily (monitor_id, day, total, failures, success_latency_sum_ms)
				SELECT monitor_id, (checked_at AT TIME ZONE 'UTC')::date, count(*),
				       count(*) FILTER (WHERE NOT success),
				       coalesce(sum(latency_ms) FILTER (WHERE success), 0)
				FROM uptime_check
				GROUP BY 1, 2
				""").update();
	}

}
