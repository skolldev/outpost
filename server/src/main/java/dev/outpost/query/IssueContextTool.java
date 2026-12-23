package dev.outpost.query;

import com.fasterxml.jackson.annotation.JsonInclude;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import dev.outpost.symbolication.ExceptionChain;
import dev.outpost.symbolication.Symbolicator;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.function.IntFunction;
import org.jspecify.annotations.Nullable;
import org.springframework.core.annotation.Order;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

@Component
@Order(3)
class IssueContextTool implements Tool {

	@JsonInclude(JsonInclude.Include.NON_NULL)
	public record IssueContextResult(IssuePayload issue, @Nullable EventPayload latest_event,
			@Nullable ExceptionPayload exception, List<BreadcrumbPayload> breadcrumbs,
			@Nullable LogWindowPayload log_window, List<LogRecordPayload> log_records,
			@Nullable TracePayload trace, EventFrequencyPayload event_frequency, List<String> caveats) {
	}

	@JsonInclude(JsonInclude.Include.NON_NULL)
	public record IssuePayload(long id, String project_slug, String title, @Nullable String culprit, String level,
			String status, String first_seen, String last_seen, long events_received_all_time,
			long application_users_affected, @Nullable Boolean drops_new_events,
			@Nullable Long events_dropped, @Nullable String last_dropped, @Nullable String first_release,
			@Nullable String last_release) {

		IssuePayload withEdgeReleases(IssueActivityService.EdgeReleases releases) {
			return new IssuePayload(id, project_slug, title, culprit, level, status, first_seen, last_seen,
					events_received_all_time, application_users_affected, drops_new_events, events_dropped, last_dropped,
					releases.first(), releases.last());
		}
	}

	public record EventFrequencyPayload(ToolSupport.Window window, long bucket_seconds,
			List<FrequencyBucketPayload> buckets) {
	}

	public record FrequencyBucketPayload(String start, long events_stored) {
	}

	@JsonInclude(JsonInclude.Include.NON_NULL)
	public record EventPayload(String id, String timestamp, String environment, @Nullable String release,
			@Nullable String level, @Nullable String message, @Nullable String application_user, @Nullable String trace_id,
			@Nullable String symbolication_status) {
	}

	@JsonInclude(JsonInclude.Include.NON_NULL)
	public record ExceptionPayload(@Nullable String type, @Nullable String value, @Nullable String module,
			int chained_exception_count, int frames_total, List<FramePayload> frames) {
	}

	@JsonInclude(JsonInclude.Include.NON_NULL)
	public record FramePayload(@Nullable String function, @Nullable String module, @Nullable String filename,
			@Nullable String abs_path, @Nullable Long lineno, @Nullable Long colno,
			@Nullable Boolean in_app, @Nullable List<String> pre_context,
			@Nullable String context_line, @Nullable List<String> post_context) {
	}

	@JsonInclude(JsonInclude.Include.NON_NULL)
	public record BreadcrumbPayload(@Nullable String timestamp, @Nullable String type, @Nullable String category,
			@Nullable String level, @Nullable String message) {
	}

	public record LogWindowPayload(String from, String to, int minutes_before_event) {
	}

	@JsonInclude(JsonInclude.Include.NON_NULL)
	public record LogRecordPayload(String timestamp, String environment, String level, String body,
			@Nullable String trace_id, @Nullable String span_id) {
	}

	@JsonInclude(JsonInclude.Include.NON_NULL)
	public record TracePayload(String trace_id, RootTransactionPayload root_transaction, long transactions_received,
			long spans_received, long error_events_received) {
	}

	@JsonInclude(JsonInclude.Include.NON_NULL)
	public record RootTransactionPayload(String name, @Nullable String op, @Nullable String project_slug,
			@Nullable String span_status, String start_ts, String end_ts, double duration_ms) {
	}

	static final int DEFAULT_LOG_WINDOW_MINUTES = 5;

	static final int MAX_LOG_WINDOW_MINUTES = 60;

	static final int MAX_STACK_FRAMES = 40;

	private static final int APP_FRAMES_WITH_SOURCE_LINES = 5;

	private static final int SOURCE_LINES_EACH_SIDE = 5;

	static final int MAX_BREADCRUMBS = 20;

	static final int MAX_LOG_RECORDS = 25;

	private static final List<String> PROJECTED_EVENT_DATA_KEYS = List.of("exception", "breadcrumbs");

	private static final List<String> MIRRORED_EVENT_DATA_KEYS = List.of("event_id", "timestamp", "level",
			"environment", "release", "message", "logentry");

	private static final ToolInput<Long> ISSUE_ID = ToolInput.id("issue_id")
		.describedAs("From list_issues or an Issue URL.")
		.required("an Issue id from list_issues");

	private static final ToolInput<String> ENVIRONMENT = ToolInput.text("environment")
		.describedAs("Environment Name; use the latest Event from it.");

	private static final ToolInput<Integer> LOG_WINDOW_MINUTES = ToolInput
		.between("log_window_minutes", 1, MAX_LOG_WINDOW_MINUTES)
		.describedAs("Minutes of Log Records before the Event.")
		.withDefault(DEFAULT_LOG_WINDOW_MINUTES);

	private static final ToolInput<String> FROM = ToolInput.text("from")
		.describedAs("Start of the occurrence counts: ISO-8601 instant, or a duration back from `to` such as P2D.")
		.withDefault(ToolSupport.DEFAULT_FROM);

	private static final ToolDeclaration DECLARATION = ToolDeclaration.of("get_issue", """
			Get one Issue with what debugging it needs: its latest Event's exception and stack, the breadcrumbs, \
			the Project's Log Records just before that Event, a summary of its Trace and its Event counts over time. \
			get_event_payload returns the Event fields this leaves out.""",
			ISSUE_ID, ENVIRONMENT, LOG_WINDOW_MINUTES, FROM, CommonInputs.TO);

	private final JdbcTemplate jdbc;

	private final ToolSupport support;

	private final ObjectMapper mapper;

	private final IssueActivityService activity;

	IssueContextTool(ToolSupport support, ObjectMapper mapper) {
		this.jdbc = support.jdbc();
		this.support = support;
		this.mapper = mapper;
		this.activity = new IssueActivityService(support.jdbc());
	}

	@Override
	public ToolDeclaration declaration() {
		return DECLARATION;
	}

	@Override
	public boolean canBeNarrowed() {
		return false;
	}

	@Override
	public IssueContextResult call(ToolArguments arguments) {
		long issueId = arguments.get(ISSUE_ID);
		String environment = arguments.get(ENVIRONMENT);
		ToolSupport.Window requested = ToolSupport.window(arguments, FROM, CommonInputs.TO, Instant.now());
		if (environment != null) {
			support.requireKnownEnvironments(List.of(environment));
		}
		SearchQuery search = buildIssueContextQuery(issueId, environment);
		Context context = jdbc.query(search.sql(), this::mapContext, search.params().toArray())
			.stream()
			.findFirst()
			.orElseThrow(() -> new RefusedInputException("No Issue has the id " + issueId
					+ ". list_issues lists them; retention may have removed it."));

		IssuePayload issue = context.issue().withEdgeReleases(activity.edgeReleases(issueId));
		EventFrequencyPayload frequency = frequency(issueId, environment, requested);
		if (context.eventId() == null) {
			return new IssueContextResult(issue, null, null, List.of(), null, List.of(), null, frequency,
					List.of(whyNoEvent(environment)));
		}

		int minutes = arguments.get(LOG_WINDOW_MINUTES);
		Instant logsFrom = context.eventTimestamp().minus(Duration.ofMinutes(minutes));
		LogWindowPayload logWindow = new LogWindowPayload(logsFrom.toString(), context.eventTimestamp().toString(),
				minutes);
		EventFieldReader reader = new EventFieldReader();
		Evidence evidence = new Evidence(framesNearestTheThrowSite(context, reader), newestBreadcrumbs(context, reader),
				newestLogRecords(context, logsFrom));
		TracePayload trace = trace(context.traceId());

		IntFunction<IssueContextResult> holding = percent -> {
			Evidence kept = evidence.share(percent);
			return new IssueContextResult(issue, context.event(), exception(context.data(), kept.frames()),
					kept.breadcrumbs().rows().reversed(), logWindow, kept.logRecords().rows().reversed(), trace, frequency,
					caveats(context, environment, kept, trace, reader.unreadable()));
		};
		ResponseBudget budget = support.budget();
		return holding.apply(budget.most(1, 100, percent -> budget.withReadableText(holding.apply(percent))));
	}

	@Override
	public Set<String> fieldsAnotherToolReturnsWhole() {
		return Set.of("message", "value", "type", "module", "function", "filename", "abs_path", "pre_context", "context_line", "post_context",
				"category", "application_user", "body");
	}

	private record Nearest<R>(List<R> rows, int available) {

		Nearest<R> share(int percent) {
			return new Nearest<>(ResponseBudget.share(rows, percent), available);
		}

		boolean incomplete() {
			return rows.size() < available;
		}
	}

	private record Evidence(Nearest<FramePayload> frames, Nearest<BreadcrumbPayload> breadcrumbs,
			Nearest<LogRecordPayload> logRecords) {

		Evidence share(int percent) {
			return new Evidence(frames.share(percent), breadcrumbs.share(percent), logRecords.share(percent));
		}
	}

	private static String whyNoEvent(@Nullable String environment) {
		return environment == null
				? "This Issue has no Event left in retention, so no Event, stack, breadcrumbs, Log Records or "
						+ "Trace are returned. The Issue's own counters are cumulative and still stand."
				: "This Issue has no Event in retention for Environment '" + environment + "'. It may "
						+ "never have occurred there, or those Events may have aged out. Omit environment for "
						+ "the Issue's latest Event overall.";
	}

	private static List<String> caveats(Context context, @Nullable String environment, Evidence kept,
			@Nullable TracePayload trace, Set<String> unreadable) {
		List<String> caveats = new ArrayList<>();
		if (environment != null) {
			caveats.add("latest_event is the latest Event received in Environment '" + environment
					+ "', not the Issue's latest overall, and event_frequency counts only that Environment. Omit "
					+ "environment for both.");
		}
		caveats.addAll(unsymbolicated(context));
		if (!unreadable.isEmpty()) {
			caveats.add("The Event carries these fields in a form that cannot be read, so they are left out: "
					+ String.join(", ", unreadable) + ". get_event_payload returns them as they were sent.");
		}
		if (kept.frames().incomplete()) {
			caveats.add("Only the " + kept.frames().rows().size() + " frames nearest the throw site are returned, of "
					+ kept.frames().available() + " in the stack.");
		}
		if (sourceLinesWereCut(context)) {
			caveats.add("Source lines around a frame are returned only for the " + APP_FRAMES_WITH_SOURCE_LINES
					+ " in_app frames nearest the throw site, at most " + SOURCE_LINES_EACH_SIDE
					+ " on each side. get_event_payload returns them all.");
		}
		if (kept.breadcrumbs().incomplete()) {
			caveats.add("Only the " + kept.breadcrumbs().rows().size() + " breadcrumbs immediately before the Event are "
					+ "returned, of " + kept.breadcrumbs().available() + " recorded.");
		}
		if (kept.logRecords().incomplete()) {
			caveats.add("Only the " + kept.logRecords().rows().size() + " Log Records closest to the Event are returned; "
					+ "more were received in log_window. list_log_records pages through them.");
		}
		if (trace == null) {
			caveats.add(context.hasTraceId() ? "The Event carries trace_id " + context.traceId()
					+ " but no Transaction has arrived for it, so no Trace summary is available."
					: "The Event carries no trace_id, so it cannot be placed in a Trace.");
		}
		caveats.addAll(omittedEventDataKeys(context.data()));
		return caveats;
	}

	private EventFrequencyPayload frequency(long issueId, @Nullable String environment, ToolSupport.Window window) {
		IssueActivityService.EventFrequency frequency = activity.eventFrequency(issueId,
				environment == null ? null : List.of(environment), window.fromInstant(), window.toInstant());
		return new EventFrequencyPayload(window, frequency.bucketSeconds(),
				frequency.buckets()
					.stream()
					.map(bucket -> new FrequencyBucketPayload(bucket.start().toString(), bucket.count()))
					.toList());
	}

	static SearchQuery buildIssueContextQuery(long issueId, @Nullable String environment) {
		String environmentPredicate = environment == null ? "" : " AND environment = ?";
		List<Object> params = environment == null ? List.of(issueId) : List.of(environment, issueId);
		return new SearchQuery("""
				SELECT i.id, i.project_id, p.slug AS project_slug, i.title, i.culprit, i.level, i.status,
				       i.first_seen, i.last_seen, i.event_count, i.users_affected,
				       i.drops_new_events, i.dropped_event_count, i.last_dropped_at,
				       e.id AS event_id, e."timestamp" AS event_timestamp, e.environment, e.release,
				       e.level AS event_level, e.message, e.user_ident, e.trace_id,
				       e.symbolication_status, e.data
				FROM issue i
				JOIN project p ON p.id = i.project_id
				LEFT JOIN LATERAL (
				    SELECT id, "timestamp", environment, release, level, message, user_ident,
				           trace_id, symbolication_status, data
				    FROM event WHERE issue_id = i.id%s
				    ORDER BY "timestamp" DESC, id DESC
				    LIMIT 1
				) e ON true
				WHERE i.id = ?
				""".formatted(environmentPredicate), params);
	}

	static SearchQuery buildTraceSummaryQuery(String traceId) {
		return new SearchQuery("""
				SELECT t.project_id, t.trace_id, t.name AS root_name, t.op AS root_op, t.start_ts, t.end_ts,
				       t.duration_ms, t.status,
				       (SELECT count(*) FROM txn x WHERE x.trace_id = ?) AS transactions_received,
				       (SELECT count(*) FROM span s WHERE s.trace_id = ?) AS spans_received,
				       (SELECT count(*) FROM event v WHERE v.trace_id = ?) AS error_events_received
				FROM txn t WHERE t.trace_id = ?
				ORDER BY (t.parent_span_id IS NULL) DESC, t.start_ts
				LIMIT 1
				""", List.of(traceId, traceId, traceId, traceId));
	}

	static SearchQuery buildSurroundingLogQuery(long projectId, String environment, Instant from, Instant to) {
		return LogController.buildLogQuery(
				LogRecordFilter.inEnvironment(projectId, environment, TimeWindow.between(from, to)), null);
	}

	private static List<String> unsymbolicated(Context context) {
		String status = context.symbolicationStatus();
		if (!Symbolicator.STATUS_PARTIAL.equals(status) && !Symbolicator.STATUS_MISSING_SOURCEMAP.equals(status)) {
			return List.of();
		}
		String release = context.event().release();
		return List.of("The stack is not symbolicated (symbolication_status=" + status
				+ "). Frames may name generated files, minified function names and generated line numbers "
				+ "rather than source, so do not treat them as source locations. "
				+ (release == null || release.isBlank()
						? "The Event carries no release, and stored Events are re-symbolicated by release, so "
								+ "source maps uploaded later do not change this stack."
						: "This is recoverable: uploading source maps for release " + release
								+ " re-symbolicates the stored Events of that release."));
	}

	@Nullable
	private static ExceptionPayload exception(JsonNode data, Nearest<FramePayload> frames) {
		JsonNode exceptions = ExceptionChain.of(data);
		if (exceptions.isEmpty()) {
			return null;
		}
		JsonNode primary = exceptions.get(exceptions.size() - 1);
		return new ExceptionPayload(text(primary, "type"), text(primary, "value"), text(primary, "module"),
				exceptions.size() - 1, frames.available(), frames.rows());
	}

	private static Nearest<FramePayload> framesNearestTheThrowSite(Context context, EventFieldReader reader) {
		JsonNode exceptions = reader.values(context.data(), "exception");
		JsonNode frames = reader.list(exceptions.path(exceptions.size() - 1).path("stacktrace"), "frames");
		List<FramePayload> nearest = new ArrayList<>();
		int withSourceLines = 0;
		for (int i = frames.size() - 1; i >= 0 && nearest.size() < MAX_STACK_FRAMES; i--) {
			JsonNode frame = frames.get(i);
			Boolean inApp = reader.flag(frame, "in_app");
			boolean sourceLines = Boolean.TRUE.equals(inApp) && withSourceLines < APP_FRAMES_WITH_SOURCE_LINES;
			withSourceLines += sourceLines ? 1 : 0;
			nearest.add(new FramePayload(text(frame, "function"), text(frame, "module"), text(frame, "filename"),
					text(frame, "abs_path"), reader.number(frame, "lineno"), reader.number(frame, "colno"),
					inApp, sourceLines ? linesBefore(frame, reader) : null, text(frame, "context_line"),
					sourceLines ? linesAfter(frame, reader) : null));
		}
		return new Nearest<>(nearest, frames.size());
	}

	private static boolean sourceLinesWereCut(Context context) {
		JsonNode exceptions = ExceptionChain.of(context.data());
		JsonNode frames = EventFieldReader
			.listOrEmpty(exceptions.path(exceptions.size() - 1).path("stacktrace").path("frames"));
		int withSourceLines = 0;
		for (int i = frames.size() - 1; i >= Math.max(0, frames.size() - MAX_STACK_FRAMES); i--) {
			JsonNode frame = frames.get(i);
			int longestSide = Math.max(EventFieldReader.listOrEmpty(frame.path("pre_context")).size(),
					EventFieldReader.listOrEmpty(frame.path("post_context")).size());
			boolean returned = frame.path("in_app").asBoolean(false) && withSourceLines++ < APP_FRAMES_WITH_SOURCE_LINES;
			if (longestSide > (returned ? SOURCE_LINES_EACH_SIDE : 0)) {
				return true;
			}
		}
		return false;
	}

	@Nullable
	private static List<String> linesBefore(JsonNode frame, EventFieldReader reader) {
		List<String> lines = lines(reader.list(frame, "pre_context"));
		return lines.isEmpty() ? null : lines.subList(Math.max(0, lines.size() - SOURCE_LINES_EACH_SIDE), lines.size());
	}

	@Nullable
	private static List<String> linesAfter(JsonNode frame, EventFieldReader reader) {
		List<String> lines = lines(reader.list(frame, "post_context"));
		return lines.isEmpty() ? null : lines.subList(0, Math.min(SOURCE_LINES_EACH_SIDE, lines.size()));
	}

	private static List<String> lines(JsonNode sourceLines) {
		return sourceLines.valueStream().map(line -> line.asString("")).toList();
	}

	private static Nearest<BreadcrumbPayload> newestBreadcrumbs(Context context, EventFieldReader reader) {
		JsonNode values = reader.values(context.data(), "breadcrumbs");
		List<BreadcrumbPayload> newest = new ArrayList<>();
		for (int i = values.size() - 1; i >= 0 && newest.size() < MAX_BREADCRUMBS; i--) {
			JsonNode crumb = values.get(i);
			newest.add(new BreadcrumbPayload(time(crumb, "timestamp"), text(crumb, "type"), text(crumb, "category"),
					text(crumb, "level"), text(crumb, "message")));
		}
		return new Nearest<>(newest, values.size());
	}

	private Nearest<LogRecordPayload> newestLogRecords(Context context, Instant from) {
		SearchQuery search = buildSurroundingLogQuery(context.projectId(), context.event().environment(), from,
				exclusiveLogWindowEnd(context.eventTimestamp()));
		List<LogRecordPayload> newest = jdbc.query(search.sql(),
				(rs, i) -> new LogRecordPayload(rs.getTimestamp("timestamp").toInstant().toString(),
						rs.getString("environment"), rs.getString("level"),
						ResponseBudget.cut(rs.getString("body"), LogSearchTool.MAX_BODY_CHARS), rs.getString("trace_id"),
						rs.getString("span_id")),
				search.params().toArray());
		return new Nearest<>(newest.subList(0, Math.min(newest.size(), MAX_LOG_RECORDS)), newest.size());
	}

	@Nullable
	private TracePayload trace(@Nullable String traceId) {
		if (traceId == null || traceId.isBlank()) {
			return null;
		}
		SearchQuery search = buildTraceSummaryQuery(traceId);
		ToolSupport.Projects projects = support.projects();
		List<TracePayload> rows = jdbc.query(search.sql(), (rs, i) -> new TracePayload(rs.getString("trace_id"),
				new RootTransactionPayload(rs.getString("root_name"), rs.getString("root_op"),
						projects.slug(rs.getLong("project_id")), rs.getString("status"),
						rs.getTimestamp("start_ts").toInstant().toString(),
						rs.getTimestamp("end_ts").toInstant().toString(), rs.getDouble("duration_ms")),
				rs.getLong("transactions_received"), rs.getLong("spans_received"),
				rs.getLong("error_events_received")), search.params().toArray());
		return rows.isEmpty() ? null : rows.getFirst();
	}

	private static List<String> omittedEventDataKeys(JsonNode data) {
		List<String> omitted = new ArrayList<>();
		data.propertyNames().forEach(key -> {
			if (!PROJECTED_EVENT_DATA_KEYS.contains(key) && !MIRRORED_EVENT_DATA_KEYS.contains(key)) {
				omitted.add(key);
			}
		});
		if (omitted.isEmpty()) {
			return List.of();
		}
		Collections.sort(omitted);
		return List.of("The raw event payload is not returned whole. Only its exception and breadcrumbs were "
				+ "projected; these keys were present and are not included: " + String.join(", ", omitted) + ".");
	}

	private static final Duration POSTGRES_TIMESTAMP_RESOLUTION = Duration.of(1, ChronoUnit.MICROS);

	static Instant exclusiveLogWindowEnd(Instant eventTimestamp) {
		return eventTimestamp.plus(POSTGRES_TIMESTAMP_RESOLUTION);
	}

	private record Context(IssuePayload issue, EventPayload event, long projectId, UUID eventId,
			Instant eventTimestamp, String traceId, String symbolicationStatus, JsonNode data) {

		boolean hasTraceId() {
			return traceId != null && !traceId.isBlank();
		}
	}

	private Context mapContext(ResultSet rs, int rowNum) throws SQLException {
		boolean muted = IssueController.MUTED.equals(rs.getString("status"));
		java.sql.Timestamp lastDropped = muted ? rs.getTimestamp("last_dropped_at") : null;
		IssuePayload issue = new IssuePayload(rs.getLong("id"), rs.getString("project_slug"),
				rs.getString("title"), rs.getString("culprit"), rs.getString("level"), rs.getString("status"),
				rs.getTimestamp("first_seen").toInstant().toString(), rs.getTimestamp("last_seen").toInstant().toString(),
				rs.getLong("event_count"), rs.getLong("users_affected"),
				muted ? rs.getBoolean("drops_new_events") : null, muted ? rs.getLong("dropped_event_count") : null,
				lastDropped == null ? null : lastDropped.toInstant().toString(), null, null);

		UUID eventId = rs.getObject("event_id", UUID.class);
		if (eventId == null) {
			return new Context(issue, null, rs.getLong("project_id"), null, null, null, null,
					mapper.createObjectNode());
		}
		Instant timestamp = rs.getTimestamp("event_timestamp").toInstant();
		EventPayload event = new EventPayload(eventId.toString(), timestamp.toString(), rs.getString("environment"),
				rs.getString("release"), rs.getString("event_level"), rs.getString("message"),
				rs.getString("user_ident"), rs.getString("trace_id"), rs.getString("symbolication_status"));
		return new Context(issue, event, rs.getLong("project_id"), eventId, timestamp, rs.getString("trace_id"),
				rs.getString("symbolication_status"), QuerySupport.parseJson(mapper, rs.getString("data")));
	}

	private static String text(JsonNode node, String field) {
		JsonNode value = node.path(field);
		if (!node.hasNonNull(field)) {
			return null;
		}
		return value.isValueNode() ? value.asString() : value.toString();
	}

	private static String time(JsonNode node, String field) {
		JsonNode value = node.path(field);
		return value.isNumber() ? ToolSupport.epochSeconds(value.decimalValue()) : text(node, field);
	}
}
