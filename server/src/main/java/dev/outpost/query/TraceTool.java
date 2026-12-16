package dev.outpost.query;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.springframework.core.annotation.Order;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

@Component
@Order(8)
class TraceTool implements Tool {

	@JsonInclude(JsonInclude.Include.NON_NULL)
	public record TraceResult(String trace_id, long transactions_received, long spans_received,
			long error_events_received, long log_records_received, @Nullable List<TransactionPayload> transactions,
			@Nullable List<ErrorEventPayload> error_events, List<SpanPayload> spans, @Nullable String next_cursor,
			List<String> caveats) {
	}

	private record SpanRow(UUID id, Instant startTs, SpanPayload span) {

		String position() {
			return TraceController.spanPage().cursorAfter(Map.of("start_ts", startTs, "id", id));
		}
	}

	private record Counts(long transactions, long spans, long errorEvents, long logRecords) {

		boolean nothingReceived() {
			return transactions + spans + errorEvents + logRecords == 0;
		}
	}

	@JsonInclude(JsonInclude.Include.NON_NULL)
	public record TransactionPayload(@Nullable String project_slug, String environment,
			@Nullable String release, String span_id, @Nullable String parent_span_id, String name,
			@Nullable String op, String start_ts, String end_ts, double duration_ms, @Nullable String span_status) {
	}

	@JsonInclude(JsonInclude.Include.NON_NULL)
	public record SpanPayload(@Nullable String project_slug, String span_id, @Nullable String parent_span_id,
			@Nullable String op, @Nullable String description, String start_ts, String end_ts, double duration_ms,
			@Nullable String span_status) {
	}

	@JsonInclude(JsonInclude.Include.NON_NULL)
	public record ErrorEventPayload(String id, long issue_id, @Nullable String project_slug, String environment,
			String timestamp, @Nullable String span_id, @Nullable String level, @Nullable String message,
			@Nullable String exception_type) {
	}

	static final int MAX_TRANSACTIONS = 100;

	static final int MAX_ERROR_EVENTS = 50;

	private static final int SPANS_KEPT_ON_THE_FIRST_PAGE = 10;

	private static final ToolInput<String> CURSOR = ToolInput.text("cursor")
		.describedAs("next_cursor from the previous call; pages the Spans.");

	private static final ToolInput<String> TRACE_ID = ToolInput.traceId()
		.describedAs("32 hex characters, from get_issue, list_log_records or list_transactions.")
		.required("a Trace ID from get_issue, list_log_records or list_transactions");

	private static final ToolDeclaration DECLARATION = ToolDeclaration.of("get_trace", """
			Get one Trace: its Transactions, Spans and error Events across all Projects. list_log_records with \
			trace_id lists its Log Records.""",
			TRACE_ID, CURSOR);

	private final JdbcTemplate jdbc;

	private final ToolSupport support;

	TraceTool(ToolSupport support) {
		this.jdbc = support.jdbc();
		this.support = support;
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
	public TraceResult call(ToolArguments arguments) {
		PageCursor cursor = PageCursor.open(DECLARATION, arguments);
		String traceId = arguments.get(TRACE_ID);
		SearchQuery search = cursor.reading(() -> TraceController.buildSpanPageQuery(traceId, cursor.position()));
		Counts counts = jdbc.queryForObject(TraceController.TRACE_COUNTS,
				(rs, row) -> new Counts(rs.getLong("transactions_received"), rs.getLong("spans_received"),
						rs.getLong("error_events_received"), rs.getLong("log_records_received")),
				traceId, traceId, traceId, traceId);
		if (counts.nothingReceived()) {
			throw new RefusedInputException("Nothing received carries the Trace ID " + traceId
					+ ". It may not have been sampled, or retention may have removed it.");
		}

		ToolSupport.Projects projects = support.projects();
		List<SpanRow> spans = jdbc.query(search.sql(),
				(rs, row) -> new SpanRow(rs.getObject("id", UUID.class), rs.getTimestamp("start_ts").toInstant(),
						new SpanPayload(projects.slug(rs.getLong("project_id")), rs.getString("span_id"),
								rs.getString("parent_span_id"), rs.getString("op"), rs.getString("description"),
								rs.getTimestamp("start_ts").toInstant().toString(),
								rs.getTimestamp("end_ts").toInstant().toString(), rs.getDouble("duration_ms"),
								rs.getString("status"))),
				search.params().toArray());
		int pageSize = TraceController.spanPage().pageSize();
		if (!cursor.isFirstPage()) {
			return support.budget().page(spans, pageSize, shown -> answer(traceId, counts, null, null, spans, shown, cursor));
		}

		List<TransactionPayload> transactions = transactions(traceId, projects);
		List<ErrorEventPayload> errors = errorEvents(traceId, projects);
		List<SpanRow> spansToKeep = spans.subList(0, Math.min(spans.size(), SPANS_KEPT_ON_THE_FIRST_PAGE));
		int percent = support.budget().most(1, 100, share -> support.budget().withReadableText(answer(traceId, counts,
				ResponseBudget.share(transactions, share), ResponseBudget.share(errors, share), spans, spansToKeep, cursor)));
		return support.budget().page(spans, pageSize, shown -> answer(traceId, counts,
				ResponseBudget.share(transactions, percent), ResponseBudget.share(errors, percent), spans, shown, cursor));
	}

	@Override
	public Set<String> fieldsAnotherToolReturnsWhole() {
		return Set.of("message", "exception_type");
	}

	private static TraceResult answer(String traceId, Counts counts, @Nullable List<TransactionPayload> transactions,
			@Nullable List<ErrorEventPayload> errors, List<SpanRow> spans, List<SpanRow> shown,
			PageCursor cursor) {
		List<String> caveats = new ArrayList<>();
		if (transactions == null || errors == null) {
			caveats.add("The Transactions and error Events are on the first page only.");
		}
		else {
			if (transactions.isEmpty()) {
				caveats.add("No Transaction has arrived for this Trace, so it has no root and no duration.");
			}
			earliestOnly(counts.transactions(), transactions, "Transactions", caveats);
			earliestOnly(counts.errorEvents(), errors, "error Events", caveats);
		}
		if (!shown.isEmpty()) {
			caveats.add("Span Attributes were left out; no Tool returns them.");
		}
		return new TraceResult(traceId, counts.transactions(), counts.spans(), counts.errorEvents(), counts.logRecords(),
				transactions, errors, shown.stream().map(SpanRow::span).toList(),
				shown.size() < spans.size() ? cursor.after(shown.getLast().position()) : null,
				caveats);
	}

	private static void earliestOnly(long received, List<?> returned, String what, List<String> caveats) {
		if (returned.size() < received) {
			caveats.add("This Trace holds " + received + " " + what + " and only the earliest " + returned.size()
					+ " are returned.");
		}
	}

	private List<TransactionPayload> transactions(String traceId, ToolSupport.Projects projects) {
		return earliest(jdbc.query(TraceController.TRANSACTIONS_BY_TRACE,
				(rs, row) -> new TransactionPayload(projects.slug(rs.getLong("project_id")), rs.getString("environment"),
						rs.getString("release"), rs.getString("span_id"), rs.getString("parent_span_id"),
						rs.getString("name"), rs.getString("op"), rs.getTimestamp("start_ts").toInstant().toString(),
						rs.getTimestamp("end_ts").toInstant().toString(), rs.getDouble("duration_ms"),
						rs.getString("status")),
				traceId), MAX_TRANSACTIONS);
	}

	private List<ErrorEventPayload> errorEvents(String traceId, ToolSupport.Projects projects) {
		return earliest(jdbc.query(TraceController.EVENTS_BY_TRACE,
				(rs, row) -> new ErrorEventPayload(rs.getObject("id", UUID.class).toString(), rs.getLong("issue_id"),
						projects.slug(rs.getLong("project_id")), rs.getString("environment"),
						rs.getTimestamp("timestamp").toInstant().toString(), rs.getString("span_id"),
						rs.getString("level"), rs.getString("message"), rs.getString("exception_type")),
				traceId), MAX_ERROR_EVENTS);
	}

	private static <T> List<T> earliest(List<T> rows, int limit) {
		return rows.subList(0, Math.min(rows.size(), limit));
	}

}
