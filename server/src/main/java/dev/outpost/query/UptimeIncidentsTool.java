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

	@JsonInclude(JsonInclude.Include.NON_NULL)
	public record UptimeIncidentsResult(ToolSupport.Window window, @Nullable Long matched,
			@Nullable Long matched_at_least, List<IncidentPayload> incidents, @Nullable String next_cursor,
			List<String> caveats) {
	}

	@JsonInclude(JsonInclude.Include.NON_NULL)
	public record IncidentPayload(long id, long monitor_id, String opened_at,
			@Nullable String first_failed_at, @Nullable String closed_at, @Nullable String last_error,
			long checks_failed) {
	}

	static final int DEFAULT_LIMIT = 20;

	static final int MAX_LIMIT = UptimeStatusService.INCIDENT_PAGE_SIZE;

	private static final ToolInput<Long> MONITOR_ID = ToolInput.id("monitor_id",
			"From list_uptime_monitors. Omit for every Uptime Monitor.");

	private static final ToolInput<String> FROM = UptimeToolArguments.FROM;

	private static final ToolInput<String> TO = UptimeToolArguments.TO;

	private static final ToolInput<Integer> LIMIT = ToolInput.between("limit", 1, MAX_LIMIT,
			"Incidents to return.")
		.withDefault(DEFAULT_LIMIT);

	private static final ToolDeclaration DECLARATION = ToolDeclaration.of("list_uptime_incidents", """
			The Incidents of every Uptime Monitor or one, newest first, open or closed, underway in a \
			time window. list_failed_uptime_checks with an incident_id returns the failed Checks \
			behind one.""",
			MONITOR_ID, FROM, TO, LIMIT, PageCursor.INPUT);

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
		PageCursor cursor = PageCursor.open(DECLARATION, arguments);
		Long monitorId = arguments.get(MONITOR_ID);
		List<String> caveats = new ArrayList<>();
		ToolSupport.Window window = UptimeToolArguments.window(arguments, cursor.firstReadAt(), caveats);
		if (monitorId != null) {
			UptimeToolArguments.requireMonitor(uptime, support, monitorId);
		}

		Instant until = UptimeToolArguments.until(arguments, window);
		List<UptimeStatusService.IncidentEntry> incidents = cursor.reading(() -> uptime
			.incidentPage(support.jdbcClient(), monitorId, window.fromInstant(), until, cursor.position())
			.incidents());
		BoundedCount matched = BoundedCount
			.of(uptime.countIncidents(support.jdbcClient(), monitorId, window.fromInstant(), until));
		if (incidents.isEmpty()) {
			caveats.add("No Incident was open between " + window.from() + " and " + window.to() + ".");
		}
		return support.budget().page(incidents, arguments.get(LIMIT),
				shown -> new UptimeIncidentsResult(window, matched.matched(), matched.matchedAtLeast(),
						shown.stream().map(UptimeIncidentsTool::payload).toList(),
						shown.size() < incidents.size() ? cursor.after(UptimeStatusService.cursorAfter(shown.getLast()))
								: null,
						caveats));
	}

	private static IncidentPayload payload(UptimeStatusService.IncidentEntry incident) {
		return new IncidentPayload(incident.id(), incident.monitorId(), incident.openedAt().toString(),
				text(incident.firstFailedAt()), text(incident.closedAt()), incident.lastError(), incident.failedChecks());
	}

	@Nullable
	private static String text(@Nullable Instant instant) {
		return instant == null ? null : instant.toString();
	}

}
