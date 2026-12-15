package dev.outpost.query;

import com.fasterxml.jackson.annotation.JsonInclude;
import dev.outpost.uptime.UptimeStatusService;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Component;

@Component
class UptimeIncidentsTool implements Tool {

	public record UptimeIncidentsResult(ToolSupport.Window window, List<IncidentPayload> incidents,
			List<String> caveats) {
	}

	@JsonInclude(JsonInclude.Include.NON_NULL)
	public record IncidentPayload(long id, long monitor_id, String opened_at,
			@Nullable String first_failed_at, @Nullable String closed_at, @Nullable String last_error,
			long checks_failed) {
	}

	static final int DEFAULT_LIMIT = 20;

	static final int MAX_LIMIT = 100;

	private static final ToolInput<Long> MONITOR_ID = ToolInput.id("monitor_id",
			"From list_uptime_monitors. Omit for every Uptime Monitor.");

	private static final ToolInput<String> FROM = UptimeToolArguments.FROM;

	private static final ToolInput<String> TO = UptimeToolArguments.TO;

	private static final ToolInput<Integer> LIMIT = ToolInput.between("limit", 1, MAX_LIMIT,
			"Incidents to return. Defaults to " + DEFAULT_LIMIT
			+ ", at most " + MAX_LIMIT + ".")
		.withDefault(DEFAULT_LIMIT);

	private static final ToolDeclaration DECLARATION = ToolDeclaration.of("list_uptime_incidents", """
			The Incidents of every Uptime Monitor or one, newest first, open or closed, that were underway in a \
			time window. Pass an Incident's id to list_failed_uptime_checks as incident_id to read the failed \
			Checks behind it. Read the `caveats` array.""",
			MONITOR_ID, FROM, TO, LIMIT);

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
		Long monitorId = arguments.get(MONITOR_ID);
		List<String> caveats = new ArrayList<>();
		ToolSupport.Window window = UptimeToolArguments.window(arguments, caveats);
		int size = ToolSupport.limit(arguments, LIMIT, "Incidents", caveats);
		if (monitorId != null) {
			UptimeToolArguments.requireMonitor(uptime, support, monitorId);
		}

		List<IncidentPayload> matched = uptime.incidents(support.jdbcClient(), monitorId,
				window.fromInstant(), UptimeToolArguments.until(arguments, window), size + 1)
			.incidents()
			.stream()
			.map(incident -> new IncidentPayload(incident.id(), incident.monitorId(), incident.openedAt().toString(),
					text(incident.firstFailedAt()), text(incident.closedAt()), incident.lastError(),
					incident.failedChecks()))
			.toList();
		List<IncidentPayload> incidents = matched.subList(0, support.rowsThatFit(matched, size));
		if (incidents.size() < matched.size()) {
			caveats.add("There are more Incidents than the " + incidents.size() + " newest returned here. Pass an earlier to to "
					+ "read older ones"
					+ (incidents.size() == size && size < MAX_LIMIT ? ", or raise limit to at most " + MAX_LIMIT : "")
					+ ".");
		}
		caveats.add("An Incident is opened by the third consecutive failed Uptime Check and closed by the next "
				+ "success, and its downtime is measured from opened_at. The failed Checks that led up to it belong to "
				+ "it too: first_failed_at is the first of them. closed_at is absent while the Incident is open.");
		return new UptimeIncidentsResult(window, incidents, caveats);
	}

	@Nullable
	private static String text(@Nullable Instant instant) {
		return instant == null ? null : instant.toString();
	}

}
