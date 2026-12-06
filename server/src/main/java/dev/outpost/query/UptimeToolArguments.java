package dev.outpost.query;

import dev.outpost.uptime.UptimeStatusService;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.time.format.DateTimeParseException;
import org.jspecify.annotations.Nullable;

final class UptimeToolArguments {

	private UptimeToolArguments() {
	}

	static void requireMonitor(UptimeStatusService uptime, ToolSupport support, long monitorId) {
		if (uptime.monitor(support.jdbcClient(), monitorId).isEmpty()) {
			throw new IllegalArgumentException("no Uptime Monitor has the id " + monitorId
					+ "; take the id of a Monitor from uptime_status");
		}
	}

	@Nullable
	static LocalDate day(@Nullable String day) {
		if (day == null) {
			return null;
		}
		LocalDate parsed;
		try {
			parsed = LocalDate.parse(day);
		}
		catch (DateTimeParseException e) {
			throw new IllegalArgumentException("day must be a UTC date such as 2026-07-14; got '" + day + "'");
		}
		LocalDate today = LocalDate.now(ZoneOffset.UTC);
		LocalDate oldest = today.minusDays(UptimeStatusService.WINDOW_DAYS - 1);
		if (parsed.isBefore(oldest) || parsed.isAfter(today)) {
			throw new IllegalArgumentException("day must be within the last " + UptimeStatusService.WINDOW_DAYS
					+ " days (" + oldest + " to " + today + " UTC), which is as far back as Uptime Checks are read; got "
					+ day);
		}
		return parsed;
	}

}
