package dev.outpost.query;

import com.fasterxml.jackson.annotation.JsonInclude;
import dev.outpost.uptime.UptimeStatusService;
import java.util.ArrayList;
import java.util.List;
import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Component;

@Component
class UptimeStatusTool implements Tool {

	public record UptimeStatusResult(int window_days, List<MonitorPayload> monitors, List<String> caveats) {
	}

	@JsonInclude(JsonInclude.Include.NON_NULL)
	public record MonitorPayload(long id, String project_slug, String environment, String url, int interval_seconds,
			String status, @Nullable OpenIncidentPayload open_incident, long checks_received, long checks_failed,
			@Nullable Double successful_checks_pct, List<DayPayload> days) {
	}

	@JsonInclude(JsonInclude.Include.NON_NULL)
	public record OpenIncidentPayload(long id, String opened_at, @Nullable String last_error) {
	}

	@JsonInclude(JsonInclude.Include.NON_NULL)
	public record DayPayload(String date, long checks_received, long checks_failed, double successful_checks_pct,
			@Nullable Integer avg_latency_ms) {
	}

	static final int DEFAULT_DAYS = 7;

	private static final ToolInput<List<String>> PROJECT_SLUGS = ToolInput.texts("project_slugs",
			"Project slugs from list_projects. Omit for every Project.");

	private static final ToolInput<Integer> DAYS = ToolInput.between("days", 1, UptimeStatusService.WINDOW_DAYS,
			"Days of daily history to return, most recent last. "
			+ "Defaults to " + DEFAULT_DAYS + ", clamped to " + UptimeStatusService.WINDOW_DAYS
			+ ".")
		.withDefault(DEFAULT_DAYS);

	private static final ToolDeclaration DECLARATION = ToolDeclaration.of("uptime_status", """
			Every Uptime Monitor with its current state (up, down or unknown), the Incident open against it \
			if any, and a per-day rollup of the Uptime Checks behind that. status is `down` while an \
			Incident is open (three consecutive failed Checks open one), and `unknown` when no Check has \
			been recorded yet. For a Monitor's Incident history and the failed Uptime Checks behind it, pass \
			its id to list_uptime_incidents and find_failed_uptime_checks. Read the `caveats` array: the \
			percentages count probes, not availability.""",
			PROJECT_SLUGS, DAYS);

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
		List<String> caveats = new ArrayList<>();
		List<Long> projectIds = support.projects().resolve(arguments.get(PROJECT_SLUGS));
		int window = arguments.get(DAYS);
		if (arguments.omits(DAYS)) {
			caveats.add("days was not supplied, so the default of " + DEFAULT_DAYS + " days of history was applied.");
		}

		List<MonitorPayload> monitors = new ArrayList<>();
		for (UptimeStatusService.MonitorOverview monitor : uptime.overview(support.jdbcClient(), projectIds, window)
			.monitors()) {
			List<DayPayload> buckets = monitor.days()
				.stream()
				.map(day -> new DayPayload(day.date().toString(), day.total(), day.failures(), day.uptimePct(),
						day.avgLatencyMs()))
				.toList();
			long received = buckets.stream().mapToLong(DayPayload::checks_received).sum();
			long failed = buckets.stream().mapToLong(DayPayload::checks_failed).sum();
			monitors.add(new MonitorPayload(monitor.id(), monitor.projectSlug(), monitor.environment(),
					monitor.url(), monitor.intervalSeconds(), monitor.status(), incident(monitor), received, failed,
					received == 0 ? null : Math.round((received - failed) * 10_000.0 / received) / 100.0, buckets));
		}

		if (monitors.isEmpty()) {
			caveats.add("No Uptime Monitor matched. Monitors are created in the Outpost UI under Uptime; an "
					+ "installation with none is not evidence that anything is up.");
		}
		caveats.add("successful_checks_pct is the share of Uptime Checks that succeeded, not availability. "
				+ "Outpost probes on each Monitor's interval, so time between probes is unobserved, and an "
				+ "interval in which Outpost itself was not running records no Checks at all.");
		caveats.add("An open Incident is opened by three consecutive failed Uptime Checks and closed by the first "
				+ "success, so status lags a change by up to three intervals. An Incident that opened before "
				+ "the window is still reported, because it is still open now.");
		return new UptimeStatusResult(window, monitors, caveats);
	}

	private static OpenIncidentPayload incident(UptimeStatusService.MonitorOverview monitor) {
		UptimeStatusService.OpenIncident incident = monitor.openIncident();
		return incident == null ? null
				: new OpenIncidentPayload(incident.id(), incident.openedAt().toString(), incident.lastError());
	}

}
