package dev.outpost.query;

import dev.outpost.uptime.UptimeStatusService;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import org.jspecify.annotations.Nullable;

final class UptimeToolArguments {

	static final ToolInput<String> FROM = ToolInput
		.text("from", "ISO-8601 instant, or a duration back from `to` such as PT12H. At most "
				+ UptimeStatusService.WINDOW_DAYS + " days back.")
		.withDefault(ToolSupport.DEFAULT_FROM);

	static final ToolInput<String> TO = ToolInput.text("to", "ISO-8601 instant. Defaults to now.");

	private UptimeToolArguments() {
	}

	static void requireMonitor(UptimeStatusService uptime, ToolSupport support, long monitorId) {
		if (uptime.monitor(support.jdbcClient(), monitorId).isEmpty()) {
			throw new RefusedInputException("no Uptime Monitor has the id " + monitorId
					+ "; take the id of a Monitor from list_uptime_monitors");
		}
	}

	@Nullable
	static Instant until(ToolArguments arguments, ToolSupport.Window window) {
		return arguments.omits(TO) ? null : window.toInstant();
	}

	static ToolSupport.Window window(ToolArguments arguments, List<String> caveats) {
		Instant earliest = Instant.now().minus(Duration.ofDays(UptimeStatusService.WINDOW_DAYS));
		ToolSupport.Window requested = ToolSupport.window(arguments, FROM, TO, caveats);
		if (!requested.toInstant().isAfter(earliest)) {
			throw new RefusedInputException("to (" + requested.to() + ") is more than " + UptimeStatusService.WINDOW_DAYS
					+ " days back, which is as far as Uptime Checks and Incidents are read");
		}
		if (!requested.fromInstant().isBefore(earliest)) {
			return requested;
		}
		caveats.add("The window was clamped to the last " + UptimeStatusService.WINDOW_DAYS
				+ " days, which is as far back as Uptime Checks and Incidents are read.");
		return new ToolSupport.Window(earliest.toString(), requested.to());
	}

}
