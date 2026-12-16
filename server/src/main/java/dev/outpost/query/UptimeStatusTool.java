package dev.outpost.query;

import com.fasterxml.jackson.annotation.JsonInclude;
import dev.outpost.uptime.UptimeStatusService;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import org.jspecify.annotations.Nullable;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;

@Component
@Order(11)
class UptimeStatusTool implements Tool {

	public record UptimeStatusResult(ToolSupport.Window window, List<MonitorPayload> monitors, List<String> caveats) {
	}

	@JsonInclude(JsonInclude.Include.NON_NULL)
	public record MonitorPayload(long id, String project_slug, String environment, String url, int interval_seconds,
			String last_check, @Nullable OpenIncidentPayload open_incident, long checks_received, long checks_failed,
			@Nullable Double successful_checks_pct, List<DayPayload> days_with_failed_checks) {

		MonitorPayload withNewestDays(int most) {
			return new MonitorPayload(id, project_slug, environment, url, interval_seconds, last_check, open_incident,
					checks_received, checks_failed, successful_checks_pct, days_with_failed_checks
						.subList(Math.max(0, days_with_failed_checks.size() - most), days_with_failed_checks.size()));
		}
	}

	@JsonInclude(JsonInclude.Include.NON_NULL)
	public record OpenIncidentPayload(long id, String opened_at, @Nullable String last_error) {
	}

	@JsonInclude(JsonInclude.Include.NON_NULL)
	public record DayPayload(String date, long checks_received, long checks_failed, @Nullable Integer avg_latency_ms) {
	}

	static final int DEFAULT_DAYS = 7;

	private static final ToolInput<Integer> DAYS = ToolInput.between("days", 1, UptimeStatusService.WINDOW_DAYS)
		.describedAs("Days of history, ending today in UTC.")
		.withDefault(DEFAULT_DAYS);

	private static final ToolDeclaration DECLARATION = ToolDeclaration.of("list_uptime_monitors", """
			List Uptime Monitors with their last Uptime Check and any open Incident, which opens after three \
			consecutive failed Checks. list_uptime_incidents and list_failed_uptime_checks show the history.""",
			CommonInputs.PROJECT_SLUGS, DAYS);

	private final UptimeStatusService uptime;

	private final ToolSupport support;

	UptimeStatusTool(UptimeStatusService uptime, ToolSupport support) {
		this.uptime = uptime;
		this.support = support;
	}

	@Override
	public ToolDeclaration declaration() {
		return DECLARATION;
	}

	@Override
	public UptimeStatusResult call(ToolArguments arguments) {
		List<Long> projectIds = support.projects().resolve(arguments.get(CommonInputs.PROJECT_SLUGS));
		int days = arguments.get(DAYS);
		ToolSupport.Window window = new ToolSupport.Window(UptimeStatusService.startOfHistory(days).toString(),
				Instant.now().toString());
		List<MonitorPayload> monitors = uptime.overview(support.jdbcClient(), projectIds, days)
			.monitors()
			.stream()
			.map(UptimeStatusTool::payload)
			.toList();

		int daysEach = support.budget().most(0, days, most -> answer(window, monitors, monitors.size(), most));
		return support.budget().page(monitors, monitors.size(), shown -> answer(window, shown, monitors.size(), daysEach));
	}

	private static UptimeStatusResult answer(ToolSupport.Window window, List<MonitorPayload> monitors, int all,
			int daysEach) {
		List<String> caveats = new ArrayList<>();
		if (all == 0) {
			caveats.add("No Uptime Monitor matched. Monitors are created in the Outpost UI under Uptime; an "
					+ "installation with none is not evidence that anything is up.");
		}
		if (monitors.stream().anyMatch(monitor -> monitor.days_with_failed_checks().size() > daysEach)) {
			caveats.add("days_with_failed_checks lists only the " + daysEach + " newest such days of each Monitor; "
					+ "checks_failed counts them all. Name fewer Projects in project_slugs, or ask for fewer days, to see "
					+ "every one.");
		}
		if (monitors.size() < all) {
			caveats.add("Only " + monitors.size() + " of " + all + " Uptime Monitors fit in this answer. Name Projects in "
					+ "project_slugs to see the others.");
		}
		return new UptimeStatusResult(window, monitors.stream().map(monitor -> monitor.withNewestDays(daysEach)).toList(),
				caveats);
	}

	private static MonitorPayload payload(UptimeStatusService.MonitorOverview monitor) {
		long received = monitor.days().stream().mapToLong(UptimeStatusService.DayBucket::total).sum();
		long failed = monitor.days().stream().mapToLong(UptimeStatusService.DayBucket::failures).sum();
		return new MonitorPayload(monitor.id(), monitor.projectSlug(), monitor.environment(), monitor.url(),
				monitor.intervalSeconds(), monitor.lastCheck().name().toLowerCase(Locale.ROOT), incident(monitor), received,
				failed, received == 0 ? null : Math.round((received - failed) * 10_000.0 / received) / 100.0,
				monitor.days()
					.stream()
					.filter(day -> day.failures() > 0)
					.map(day -> new DayPayload(day.date().toString(), day.total(), day.failures(), day.avgLatencyMs()))
					.toList());
	}

	private static OpenIncidentPayload incident(UptimeStatusService.MonitorOverview monitor) {
		UptimeStatusService.OpenIncident incident = monitor.openIncident();
		return incident == null ? null
				: new OpenIncidentPayload(incident.id(), incident.openedAt().toString(), incident.lastError());
	}

}
