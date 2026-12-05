package dev.outpost.query;

import com.fasterxml.jackson.annotation.JsonInclude;
import dev.outpost.uptime.UptimeStatusService;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import org.jspecify.annotations.Nullable;
import org.springframework.ai.mcp.annotation.McpTool;
import org.springframework.ai.mcp.annotation.McpToolParam;
import org.springframework.stereotype.Component;

@Component
public class UptimeIncidentsTool {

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

	private final UptimeStatusService uptime;

	private final ToolSupport support;

	public UptimeIncidentsTool(UptimeStatusService uptime, ToolSupport support) {
		this.uptime = uptime;
		this.support = support;
	}

	@McpTool(name = "list_uptime_incidents", title = "Uptime Incidents", generateOutputSchema = true,
			annotations = @McpTool.McpAnnotations(title = "Uptime Incidents", readOnlyHint = true,
					destructiveHint = false, idempotentHint = true, openWorldHint = false),
			description = """
					The Incidents of one Uptime Monitor, newest first, open or closed: when each was opened, when its \
					first failed Uptime Check happened, when it closed and its last error. Take monitor_id from \
					uptime_status. Pass an Incident's id to find_failed_uptime_checks as incident_id to read the \
					failed Checks behind it. Read the `caveats` array.""")
	public UptimeIncidentsResult listUptimeIncidents(
			@McpToolParam(description = "The id of an Uptime Monitor, from uptime_status.") long monitor_id,
			@McpToolParam(required = false, description = "A UTC date (YYYY-MM-DD) within the last "
					+ UptimeStatusService.WINDOW_DAYS
					+ " days. Returns only the Incidents that were underway on that day. Omit for the whole window.") String day,
			@McpToolParam(required = false, description = "Incidents to return. Defaults to " + DEFAULT_LIMIT
					+ ", at most " + MAX_LIMIT + ".") Integer limit) {
		List<String> caveats = new ArrayList<>();
		LocalDate scope = UptimeToolArguments.day(day);
		int size = ToolSupport.limit(limit, DEFAULT_LIMIT, MAX_LIMIT, "Incidents", caveats);
		UptimeToolArguments.requireMonitor(uptime, support, monitor_id);

		List<IncidentPayload> incidents = new ArrayList<>(uptime.incidents(support.jdbcClient(), monitor_id, scope,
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
		return new UptimeIncidentsResult(monitor_id, scope == null ? null : scope.toString(),
				scope == null ? UptimeStatusService.WINDOW_DAYS : null, incidents, caveats);
	}

	@Nullable
	private static String text(@Nullable Instant instant) {
		return instant == null ? null : instant.toString();
	}

}
