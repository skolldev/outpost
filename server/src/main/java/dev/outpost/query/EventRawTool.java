package dev.outpost.query;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

@Component
class EventRawTool implements Tool {

	@JsonInclude(JsonInclude.Include.NON_NULL)
	public record EventRawResult(String id, long issue_id, @Nullable String project_slug, String timestamp,
			String environment, @Nullable String release, @Nullable String level, @Nullable String message,
			@Nullable String exception_type, @Nullable String application_user, @Nullable String trace_id,
			@Nullable String symbolication_status, Map<String, Object> data, List<String> caveats) {
	}

	private static final ToolInput<UUID> EVENT_ID = ToolInput.eventId("Event id as a UUID, from get_issue or get_trace.").asRequired();

	private static final ToolInput<List<String>> KEYS = ToolInput.texts("keys", "Top-level payload keys to return.");

	private static final ToolDeclaration DECLARATION = ToolDeclaration.of("get_event_payload", """
			One Event's stored payload as the SDK sent it, under `data`, for keys get_issue does not cover, such \
			as request, contexts or tags. Expect a large result.""",
			EVENT_ID, KEYS);

	private final JdbcTemplate jdbc;

	private final ToolSupport support;

	private final ObjectMapper mapper;

	EventRawTool(ToolSupport support, ObjectMapper mapper) {
		this.jdbc = support.jdbc();
		this.support = support;
		this.mapper = mapper;
	}

	@Override
	public ToolDeclaration declaration() {
		return DECLARATION;
	}

	@Override
	public EventRawResult call(ToolArguments arguments) {
		UUID id = arguments.get(EVENT_ID);
		List<String> keys = arguments.get(KEYS);
		ToolSupport.Projects projects = support.projects();

		List<EventRawResult> rows = jdbc.query(IssueController.EVENT_BY_ID, (rs, row) -> {
			String json = rs.getString("data");
			List<String> caveats = new ArrayList<>();
			caveats.add("data is the payload this Event arrived with, returned verbatim and unredacted. Depending "
					+ "on how the sending SDK is configured it may contain request headers, cookies, query "
					+ "strings or user identifiers.");
			String status = rs.getString("symbolication_status");
			if (status != null && !"none".equals(status) && !"symbolicated".equals(status)) {
				caveats.add("symbolication_status is " + status + ", so any stack frames inside data are the "
						+ "frames as received. Outpost's symbolicated view of them is in get_issue; "
						+ "this Tool does not rewrite the stored payload.");
			}
			JsonNode stored = QuerySupport.parseJson(mapper, json);
			if (!stored.isObject() && json != null && !json.isBlank()) {
				caveats.add("The stored payload is not a JSON object but a " + stored.getNodeType()
						+ ", so data is empty. Every Outpost SDK sends an object; this row is anomalous.");
			}
			return new EventRawResult(rs.getObject("id", UUID.class).toString(), rs.getLong("issue_id"),
					projects.slug(rs.getLong("project_id")), rs.getTimestamp("timestamp").toInstant().toString(),
					rs.getString("environment"), rs.getString("release"), rs.getString("level"),
					rs.getString("message"), rs.getString("exception_type"), rs.getString("user_ident"),
					rs.getString("trace_id"), status, data(stored, keys), caveats);
		}, id);

		if (rows.isEmpty()) {
			throw new RefusedInputException("no Event with id " + id
					+ ". Events are bounded by the retention policy while the Issues that group them are not, "
					+ "so an Event named by an older result may already have been deleted.");
		}
		return rows.get(0);
	}

	@SuppressWarnings("unchecked")
	private Map<String, Object> data(JsonNode stored, @Nullable List<String> keys) {
		Map<String, Object> data = stored.isObject() ? mapper.convertValue(stored, LinkedHashMap.class) : Map.of();
		if (keys == null) {
			return data;
		}
		Map<String, Object> chosen = new LinkedHashMap<>();
		for (String key : keys) {
			if (!data.containsKey(key)) {
				throw new RefusedInputException("The payload has no key '" + key + "'. Its keys: "
						+ String.join(", ", data.keySet()) + ".");
			}
			chosen.put(key, data.get(key));
		}
		return chosen;
	}

}
