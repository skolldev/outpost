package dev.outpost.query;

import com.fasterxml.jackson.annotation.JsonInclude;
import dev.outpost.uptime.UptimeStatusService;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Component;

@Component
class UptimeIncidentsTool implements Tool {

	@JsonInclude(JsonInclude.Include.NON_NULL)
	public record UptimeIncidentsResult(long monitor_id, @Nullable String day, @Nullable Integer window_days,
			List<IncidentPayload> incidents, List<String> caveats) {
	}

	@JsonInclude(JsonInclude.Include.NON_NULL)
	public record IncidentPayload(long id, String opened_at, @Nullable String first_failed_at,
			@Nullable String closed_at, @Nullable String last_error, long failed_checks) {
	}

	static final int DEFAULT_LIMIT = 20;

	static final int MAX_LIMIT = 100;

	private static final ToolInput<Long> MONITOR_ID = ToolInput.id("monitor_id",
			"The id of an Uptime Monitor, from uptime_status.").asRequired();

	private static final ToolInput<String> DAY = ToolInput.text("day", "A UTC date (YYYY-MM-DD) within the last "
			+ UptimeStatusService.WINDOW_DAYS
			+ " days. Returns only the Incidents that were underway on that day. Omit for the whole window.");

	private static final ToolInput<Integer> LIMIT = ToolInput.between("limit", 1, MAX_LIMIT,
			"Incidents to return. Defaults to " + DEFAULT_LIMIT
			+ ", at most " + MAX_LIMIT + ".")
		.withDefault(DEFAULT_LIMIT);

	private static final ToolDeclaration DECLARATION = ToolDeclaration.of("list_uptime_incidents", """
			The Incidents of one Uptime Monitor, newest first, open or closed: when each was opened, when its \
			first failed Uptime Check happened, when it closed and its last error. Take monitor_id from \
			uptime_status. Pass an Incident's id to find_failed_uptime_checks as incident_id to read the \
			failed Checks behind it. Read the `caveats` array.""",
			MONITOR_ID, DAY, LIMIT);

	private final UptimeStatusService uptime;

	private final ToolSupport support;

	UptimeIncidentsTool(UptimeStatusService uptime, ToolSupport support) {
		this.uptime = uptime;
		this.support = support;
	}

	@Override
	public ToolDeclaration declaration() {
		return DECLARATION;
	}

	@Override
	public UptimeIncidentsResult call(ToolArguments arguments) {
		long monitorId = arguments.get(MONITOR_ID);
		List<String> caveats = new ArrayList<>();
		LocalDate scope = UptimeToolArguments.day(arguments.get(DAY));
		int size = ToolSupport.limit(arguments, LIMIT, "Incidents", caveats);
		UptimeToolArguments.requireMonitor(uptime, support, monitorId);

		List<IncidentPayload> incidents = new ArrayList<>(uptime.incidents(support.jdbcClient(), monitorId, scope,
				size + 1)
			.incidents()
			.stream()
			.map(incident -> new IncidentPayload(incident.id(), incident.openedAt().toString(),
					text(incident.firstFailedAt()), text(incident.closedAt()), incident.lastError(),
					incident.failedChecks()))
			.toList());
		if (incidents.size() > size) {
			incidents.subList(size, incidents.size()).clear();
			caveats.add("There are more Incidents than the " + size + " newest returned here. Pass day to read the "
					+ "Incidents underway on one day, or raise limit to at most " + MAX_LIMIT + ".");
		}
		caveats.add("An Incident is opened by the third consecutive failed Uptime Check and closed by the next "
				+ "success, and its downtime is measured from opened_at. The failed Checks that led up to it belong to "
				+ "it too: first_failed_at is the first of them. closed_at is absent while the Incident is open.");
		if (scope == null) {
			caveats.add("Incidents that closed more than " + UptimeStatusService.WINDOW_DAYS
					+ " days ago are not listed.");
		}
		return new UptimeIncidentsResult(monitorId, scope == null ? null : scope.toString(),
				scope == null ? UptimeStatusService.WINDOW_DAYS : null, incidents, caveats);
	}

	@Nullable
	private static String text(@Nullable Instant instant) {
		return instant == null ? null : instant.toString();
	}

}
