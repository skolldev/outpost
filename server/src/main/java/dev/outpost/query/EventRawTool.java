package dev.outpost.query;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.function.IntFunction;
import java.util.stream.Stream;
import org.jspecify.annotations.Nullable;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.JsonNodeFactory;

@Component
class EventRawTool implements Tool {

	@JsonInclude(JsonInclude.Include.NON_NULL)
	public record EventRawResult(String id, long issue_id, @Nullable String project_slug, String timestamp,
			String environment, @Nullable String release, @Nullable String level, @Nullable String message,
			@Nullable String exception_type, @Nullable String application_user, @Nullable String trace_id,
			@Nullable String symbolication_status, Map<String, JsonNode> data,
			@Nullable Map<String, Integer> omitted_keys, List<String> caveats) {

		EventRawResult holding(Map<String, JsonNode> data, Map<String, Integer> omitted, List<String> moreCaveats) {
			return new EventRawResult(id, issue_id, project_slug, timestamp, environment, release, level, message,
					exception_type, application_user, trace_id, symbolication_status, data, omitted.isEmpty() ? null : omitted,
					Stream.concat(caveats.stream(), moreCaveats.stream()).toList());
		}
	}

	private static final int LONGEST_COLUMN_CHARS = 2_000;

	private static final int MOST_OMITTED_KEYS_LISTED = 50;

	private static final ToolInput<UUID> EVENT_ID = ToolInput.eventId("Event id as a UUID, from get_issue or get_trace.").asRequired();

	private static final ToolInput<List<String>> KEYS = ToolInput.texts("keys", "Top-level payload keys to return.");

	private static final ToolDeclaration DECLARATION = ToolDeclaration.of("get_event_payload", """
			One Event's stored payload for keys get_issue does not cover, such as \
			request, contexts or tags. Keys too large to return are listed by size.""",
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

		record Stored(EventRawResult event, JsonNode payload) {
		}
		Stored stored = jdbc.query(IssueController.EVENT_BY_ID, (rs, row) -> {
			String json = rs.getString("data");
			List<String> caveats = new ArrayList<>();
			String status = rs.getString("symbolication_status");
			if (status != null && !"none".equals(status) && !"symbolicated".equals(status)) {
				caveats.add("symbolication_status is " + status + ", so any stack frames inside data are the "
						+ "frames as received. Outpost's symbolicated view of them is in get_issue; "
						+ "this Tool does not rewrite the stored payload.");
			}
			JsonNode payload = QuerySupport.parseJson(mapper, json);
			if (!payload.isObject() && json != null && !json.isBlank()) {
				caveats.add("The stored payload is not a JSON object but a " + payload.getNodeType()
						+ ", so data is empty. Every Outpost SDK sends an object; this row is anomalous.");
			}
			return new Stored(new EventRawResult(rs.getObject("id", UUID.class).toString(), rs.getLong("issue_id"),
					projects.slug(rs.getLong("project_id")), rs.getTimestamp("timestamp").toInstant().toString(),
					rs.getString("environment"), column(rs.getString("release")), rs.getString("level"),
					column(rs.getString("message")), column(rs.getString("exception_type")),
					column(rs.getString("user_ident")), rs.getString("trace_id"), status, Map.of(), null, caveats), payload);
		}, id)
			.stream()
			.findFirst()
			.orElseThrow(() -> new RefusedInputException("no Event with id " + id
					+ ". Events are bounded by the retention policy while the Issues that group them are not, "
					+ "so an Event named by an older result may already have been deleted."));
		Map<String, JsonNode> data = data(stored.payload(), keys);
		return data.size() == 1 ? cutToFit(stored.event(), data) : keysThatFit(stored.event(), data);
	}

	private static String column(String text) {
		return ResponseBudget.cutOfWhatAnotherToolReturns(text, LONGEST_COLUMN_CHARS);
	}

	private EventRawResult keysThatFit(EventRawResult event, Map<String, JsonNode> data) {
		Map<String, Integer> bytes = new LinkedHashMap<>();
		data.forEach((key, value) -> bytes.put(key, support.budget().bytes(value)));
		List<String> smallestFirst = data.keySet().stream().sorted(Comparator.comparing(bytes::get)).toList();
		IntFunction<EventRawResult> holdingSmallest = count -> {
			Map<String, JsonNode> kept = new LinkedHashMap<>(data);
			kept.keySet().retainAll(Set.copyOf(smallestFirst.subList(0, count)));
			Map<String, Integer> omitted = new LinkedHashMap<>();
			smallestFirst.stream().skip(count).limit(MOST_OMITTED_KEYS_LISTED).forEach(key -> omitted.put(key, bytes.get(key)));
			return event.holding(kept, omitted, omissions(data.size() - count, data.size()));
		};
		return holdingSmallest.apply(support.budget().most(0, data.size(), holdingSmallest));
	}

	private static List<String> omissions(int omitted, int all) {
		if (omitted == 0) {
			return List.of();
		}
		return List.of(omitted + " of " + all + " keys did not fit; omitted_keys gives "
				+ (omitted > MOST_OMITTED_KEYS_LISTED ? "the " + MOST_OMITTED_KEYS_LISTED + " smallest of them"
						: "them")
				+ " with their size in bytes. Name them in keys, one at a time if they are large.");
	}

	private EventRawResult cutToFit(EventRawResult event, Map<String, JsonNode> data) {
		EventRawResult whole = event.holding(data, Map.of(), List.of());
		if (support.budget().holds(whole)) {
			return whole;
		}
		Map.Entry<String, JsonNode> only = data.entrySet().iterator().next();
		String text = mapper.writeValueAsString(only.getValue());
		IntFunction<EventRawResult> longStringsCut = chars -> event.holding(
				Map.of(only.getKey(), ResponseBudget.cutStrings(only.getValue(), chars)), Map.of(), List.of());
		EventRawResult readable = longStringsCut
			.apply(support.budget().most(ResponseBudget.READABLE_CHARS, text.length(), longStringsCut));
		if (support.budget().holds(readable)) {
			return readable;
		}
		IntFunction<EventRawResult> asText = chars -> event.holding(
				Map.of(only.getKey(), JsonNodeFactory.instance.stringNode(ResponseBudget.cut(text, chars))), Map.of(),
				List.of(only.getKey() + " was too large to return as JSON, so it is the start of its JSON text."));
		return asText.apply(support.budget().most(0, text.length(), asText));
	}

	private static Map<String, JsonNode> data(JsonNode stored, @Nullable List<String> keys) {
		Map<String, JsonNode> data = new LinkedHashMap<>();
		stored.properties().forEach(entry -> data.put(entry.getKey(), entry.getValue()));
		if (keys == null) {
			return data;
		}
		Map<String, JsonNode> chosen = new LinkedHashMap<>();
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
