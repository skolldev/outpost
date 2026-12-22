package dev.outpost.query;

import dev.outpost.support.PlanFacts;
import dev.outpost.uptime.UptimeStatusService;
import java.sql.ResultSetMetaData;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Stream;
import org.springframework.jdbc.core.simple.JdbcClient;

public final class QueryPlans {

	private QueryPlans() {
	}

	public record Built(String sql, List<Object> params) {

		public PlanFacts explain(JdbcClient jdbc) {
			return PlanFacts.explain(jdbc, sql, params);
		}

		public List<Map<String, Object>> rows(JdbcClient jdbc) {
			return jdbc.sql(sql).params(params).query((rs, i) -> {
				ResultSetMetaData metadata = rs.getMetaData();
				Map<String, Object> row = new LinkedHashMap<>();
				for (int column = 1; column <= metadata.getColumnCount(); column++) {
					Object value = rs.getObject(column);
					row.put(metadata.getColumnLabel(column),
							value instanceof Timestamp timestamp ? timestamp.toInstant() : value);
				}
				return row;
			}).list();
		}

		static Built of(SearchQuery query) {
			return new Built(query.sql(), query.params());
		}
	}

	public static Built issueList(List<Long> project, List<String> environment, String status, String release,
			Instant from, Instant to, String query, String sort, String cursor) {
		return Built.of(IssueController.buildIssueQuery(project, environment, status, release, from, to, query, sort,
				cursor));
	}

	public static Built issueListWithEventIn(String status, Instant from, Instant to) {
		IssueFilter filter = new IssueFilter(null, null, status, null, null, null, null)
			.withEventIn(TimeWindow.between(from, to));
		return Built.of(IssueController.buildIssueQuery(filter, "last_seen", null));
	}

	public static Built sparkline(List<Long> issueIds, Instant since) {
		return Built.of(IssueController.buildSparklineQuery(issueIds, since));
	}

	public static Built issueFrequency(long issueId, List<String> environment, Instant from, Instant to) {
		Duration bucket = TimeBuckets.widthWithin(from, to, IssueActivityService.FREQUENCY_MAX_BUCKETS);
		return Built.of(IssueActivityService.buildFrequencyQuery(issueId, environment, from, to, bucket));
	}

	public static Built edgeReleases(long issueId) {
		return new Built(IssueActivityService.EDGE_RELEASES, List.of(issueId));
	}

	public static Built environmentRollup(List<Long> issueIds) {
		return Built.of(IssueController.buildEnvironmentRollupQuery(issueIds));
	}

	public static Instant sparklineSince() {
		return IssueController.sparklineSince();
	}

	public static List<Long> issueIdsOnPage(JdbcClient jdbc, Built list) {
		return list.rows(jdbc).stream().map(row -> (Long) row.get("id")).limit(IssueController.pageSize()).toList();
	}

	public static String issueCursorAtPage(JdbcClient jdbc, String sort, int pages) {
		return walk(jdbc, IssueController.issuePage(sort),
				cursor -> issueList(null, null, null, null, null, null, null, sort, cursor), pages);
	}

	public static Built logs(List<Long> project, List<String> environment, List<String> level, String traceId,
			String release, String query, List<String> attr, Instant from, Instant to, String cursor) {
		return logs(project, environment, level, traceId, release, query, attr, null, from, to, cursor);
	}

	public static Built logs(List<Long> project, List<String> environment, List<String> level, String traceId,
			String release, String query, List<String> attr, List<String> attrNot, Instant from, Instant to,
			String cursor) {
		return Built.of(LogController.buildLogQuery(LogRecordFilter.of(project, environment, level, traceId, release,
				query, attr, attrNot, TimeWindow.between(from, to)), cursor));
	}

	public static Built logAttributeKeys(List<Long> project, Instant since) {
		return Built.of(LogAttributeSuggestions.buildAttributeKeysQuery(project, since));
	}

	public static Built logAttributeValues(String key, List<Long> project, List<String> attr, Instant from) {
		return Built.of(LogAttributeSuggestions.buildAttributeValuesQuery(key,
				LogRecordFilter.of(project, null, null, null, null, null, attr, null, TimeWindow.between(from, null))));
	}

	public static Built logsOldestFirst(List<Long> project, List<String> environment, Instant from, Instant to,
			String cursor) {
		return Built.of(LogController.buildLogQuery(
				LogRecordFilter.of(project, environment, null, null, null, null, null, null, TimeWindow.between(from, to)), cursor,
				LogController.oldestFirstLogPage()));
	}

	public static String oldestFirstLogCursorAtPage(JdbcClient jdbc, int pages, Function<String, Built> build) {
		return walk(jdbc, LogController.oldestFirstLogPage(), build, pages);
	}

	public static Built logTimeline(List<Long> project, List<String> environment, List<String> level, String traceId,
			String release, String query, List<String> attr, Instant from, Instant to) {
		return Built.of(LogController.buildTimelineQuery(
				LogRecordFilter.of(project, environment, level, traceId, release, query, attr, null, TimeWindow.between(from, to))));
	}

	public static Duration timelineBucket(Instant from, Instant to) {
		return TimeBuckets.width(from, to);
	}

	public static String logCursorAtPage(JdbcClient jdbc, int pages) {
		return logCursorAtPage(jdbc, pages, cursor -> logs(null, null, null, null, null, null, null, null, null, cursor));
	}

	public static String logCursorAtPage(JdbcClient jdbc, int pages, Function<String, Built> build) {
		return walk(jdbc, LogController.logPage(), build, pages);
	}

	public static Built transactionGroups(List<Long> project, List<String> environment, String release, String query,
			String sort, Instant from, Instant to) {
		return Built.of(TransactionGroupController.buildLeaderboardQuery(groups(project, environment, release, query, from, to),
				sort));
	}

	public static List<String> transactionGroupSorts() {
		return TransactionGroupController.sortKeys();
	}

	public static Built transactionGroupCardinality(List<Long> project, List<String> environment, String release,
			String query, Instant from, Instant to) {
		return Built.of(
				TransactionGroupController.buildGroupCountsQuery(groups(project, environment, release, query, from, to)));
	}

	public static Built transactionGroupDetail(long project, String name, String op, List<String> environment,
			String release, Instant from, Instant to) {
		return Built.of(TransactionGroupController.buildDetailQuery(group(project, name, op, environment, release, from, to)));
	}

	public static Built transactionGroupErrors(long project, String name, String op, List<String> environment,
			String release, Instant from, Instant to) {
		return Built.of(TransactionGroupController.buildErrorQuery(group(project, name, op, environment, release, from, to)));
	}

	public static Built transactionGroupTrend(long project, String name, String op, List<String> environment,
			String release, Instant from, Instant to) {
		return Built.of(TransactionGroupController.buildTrendQuery(group(project, name, op, environment, release, from, to)));
	}

	public static TimeWindow transactionGroupWindow(Instant from, Instant to) {
		return TransactionGroupController.statisticsWindow(TimeWindow.between(from, to));
	}

	private static TransactionFilter groups(List<Long> project, List<String> environment, String release, String query,
			Instant from, Instant to) {
		return TransactionFilter.of(project, environment, release, TimeWindow.between(from, to)).containing(query);
	}

	private static TransactionFilter group(long project, String name, String op, List<String> environment,
			String release, Instant from, Instant to) {
		return TransactionFilter.of(List.of(project), environment, release, TimeWindow.between(from, to))
			.inGroup(name, op);
	}

	public static Built issueContext(long issueId) {
		return Built.of(IssueContextTool.buildIssueContextQuery(issueId, null));
	}

	public static Built issueContext(long issueId, String environment) {
		return Built.of(IssueContextTool.buildIssueContextQuery(issueId, environment));
	}

	public static Built traceSummary(String traceId) {
		return Built.of(IssueContextTool.buildTraceSummaryQuery(traceId));
	}

	public static Built surroundingLogs(long projectId, String environment, Instant from, Instant to) {
		return Built.of(IssueContextTool.buildSurroundingLogQuery(projectId, environment, from, to));
	}

	public static List<Duration> surroundingLogWindows() {
		return List.of(Duration.ofMinutes(IssueContextTool.DEFAULT_LOG_WINDOW_MINUTES),
				Duration.ofMinutes(IssueContextTool.MAX_LOG_WINDOW_MINUTES));
	}

	public static Duration toolWindow() {
		return Duration.ofDays(ToolSupport.DEFAULT_WINDOW_DAYS);
	}

	public static Built listIssues(List<Long> project, List<String> environment, String status, String release,
			Instant from, Instant to, String query, String sort, String cursor) {
		return Built.of(IssueSearchTool.buildIssueSearchQuery(project, environment, status, release, from, to, query,
				sort, cursor));
	}

	public static List<String> listIssuesSorts() {
		return IssueSearchTool.sortKeys().stream().map(IssueSearchTool::controllerSort).toList();
	}

	public static String toolIssueStatus() {
		return IssueSearchTool.DEFAULT_STATUS;
	}

	public static List<String> toolIssueStatuses() {
		return IssueSearchTool.STATUSES;
	}

	public static Built listLogRecords(List<Long> project, List<String> environment, List<String> level, String traceId,
			String release, String query, List<String> attr, Instant from, Instant to, String cursor) {
		return Built.of(LogSearchTool.buildLogSearchQuery(
				LogRecordFilter.of(project, environment, level, traceId, release, query, attr, null, TimeWindow.between(from, to)),
				cursor));
	}

	public static Built listIssuesCount(String status, String query, Instant from, Instant to) {
		return Built.of(IssueController.buildIssueCountQuery(
				new IssueFilter(List.of(), null, IssueSearchTool.statuses(status), null, from, to, query)));
	}

	public static Built listIssuesReceivingEventsSince(String status, Instant from, Instant to, Instant since) {
		return Built.of(IssueController.buildIssuesReceivingEventsSinceQuery(
				new IssueFilter(List.of(), null, IssueSearchTool.statuses(status), null, from, to, null), since));
	}

	public static Built listLogRecordsCount(String traceId, String query, Instant from, Instant to) {
		return Built.of(LogController.buildLogCountQuery(LogRecordFilter.of(List.of(), null, null, traceId, null, query, null,
				null, TimeWindow.between(from, to))));
	}

	public static Built listLogRecordsLevels(String traceId, Instant from, Instant to) {
		return Built.of(LogController.buildNewestLevelsQuery(LogRecordFilter.of(List.of(), null, null, traceId, null, null,
				null, null, TimeWindow.between(from, to))));
	}

	public static Built listLogAttributeValues(String key, String traceId, Instant from, Instant to) {
		return Built.of(LogAttributeSuggestions.buildAttributeValuesQuery(key, LogRecordFilter.of(List.of(), null, null,
				traceId, null, null, null, null, TimeWindow.between(from, to))));
	}

	public static String spanCursorAt(Instant start) {
		return TraceController.spanPage().cursorAfter(Map.of("start_ts", start, "id", new UUID(0, 0)));
	}

	public static int mostRowsCounted() {
		return (int) BoundedCount.CEILING + 1;
	}

	public static List<Built> getTrace(String traceId, String spanCursor) {
		return List.of(new Built(TraceController.TRACE_COUNTS, List.of(traceId, traceId, traceId, traceId)),
				Built.of(TraceController.buildSpanPageQuery(traceId, spanCursor)),
				new Built(TraceController.TRANSACTIONS_BY_TRACE, List.of(traceId)),
				new Built(TraceController.EVENTS_BY_TRACE, List.of(traceId)));
	}

	public static Built eventPayload(UUID id) {
		return new Built(IssueController.EVENT_BY_ID, List.of(id));
	}

	public static Built performanceOverview(List<Long> project, List<String> environment, String release, String query,
			String sort, Instant from, Instant to) {
		return Built.of(PerformanceOverviewTool
			.buildPerformanceOverviewQuery(groups(project, environment, release, query, from, to), sort, null));
	}

	public static Built performanceOverviewAfter(long project, String name, String op, double sortValue, String sort,
			Instant from, Instant to) {
		return Built.of(PerformanceOverviewTool.buildPerformanceOverviewQuery(groups(List.of(), null, null, null, from, to),
				sort, new TransactionGroupController.GroupPosition(sortValue, project, name, op)));
	}

	public static Built performanceCardinality(List<Long> project, List<String> environment, String release,
			String query, Instant from, Instant to) {
		return Built.of(PerformanceOverviewTool
			.buildPerformanceCardinalityQuery(groups(project, environment, release, query, from, to)));
	}

	public static List<String> performanceSorts() {
		return PerformanceOverviewTool.sortKeys().stream().map(PerformanceOverviewTool::controllerSort).toList();
	}

	public static TimeWindow performanceWindow(Instant from, Instant to) {
		return TransactionGroupController.statisticsWindow(TimeWindow.between(from, to));
	}

	public static Built listTransactions(long project, String name, String op, List<String> environment,
			String release, String sort, Instant from, Instant to, String cursor) {
		return Built.of(TransactionSearchTool
			.buildTransactionSearchQuery(group(project, name, op, environment, release, from, to), sort, cursor));
	}

	public static String listTransactionsCursorAt(String sort, Instant start, double duration) {
		return TransactionSearchTool.pageSortedBy(sort)
			.cursorAfter(Map.of("start_ts", start, "duration_ms", duration, "id", new UUID(0, 0)));
	}

	public static Built listTransactionsCount(long project, String name, String op, Instant from, Instant to) {
		return Built.of(TransactionSearchTool.buildTransactionCountQuery(group(project, name, op, null, null, from, to)));
	}

	public static Built listTransactionsOps(long project, String name, Instant from, Instant to) {
		return Built.of(TransactionSearchTool.buildOpsOfNameQuery(project, name, TimeWindow.between(from, to)));
	}

	public static Built listTransactionsErrors(long project, String name, String op, Instant from, Instant to) {
		return Built.of(TransactionSearchTool.buildErrorCountQuery(group(project, name, op, null, null, from, to)));
	}

	public static List<String> listTransactionsSorts() {
		return TransactionSearchTool.sortKeys();
	}

	public static List<Built> listUptimeMonitors(List<Long> project, int days) {
		return Stream
			.of(UptimeStatusService.buildMonitorQuery(project, List.of(), null),
					UptimeStatusService.buildOpenIncidentQuery(project, List.of(), null),
					UptimeStatusService.buildDailyRollupQuery(project, List.of(), days, null),
					UptimeStatusService.buildLastCheckQuery(project, List.of(), null))
			.map(query -> new Built(query.sql(), query.params()))
			.toList();
	}

	public static Built uptimeDailyRollup(List<Long> project, int days) {
		UptimeStatusService.UptimeQuery query = UptimeStatusService.buildDailyRollupQuery(project, List.of(), days, null);
		return new Built(query.sql(), query.params());
	}

	public static Built uptimeLastCheck(List<Long> project) {
		UptimeStatusService.UptimeQuery query = UptimeStatusService.buildLastCheckQuery(project, List.of(), null);
		return new Built(query.sql(), query.params());
	}

	public static Built uptimeFailedChecks(long monitor, Long incident, String cursor, int pageSize) {
		UptimeStatusService.UptimeQuery query = UptimeStatusService.buildFailedCheckQuery(monitor, uptimeEarliest(), null,
				incident, cursor, pageSize);
		return new Built(query.sql(), query.params());
	}

	public static List<Integer> uptimeFailedChecksPageSizes() {
		return List.of(UptimeFailedChecksTool.DEFAULT_LIMIT, UptimeFailedChecksTool.MAX_LIMIT);
	}

	public static Built uptimeFailedChecksCount(long monitor, Long incident) {
		UptimeStatusService.UptimeQuery query = UptimeStatusService.buildFailedCheckCountQuery(monitor, uptimeEarliest(),
				null, incident);
		return new Built(query.sql(), query.params());
	}

	public static Built uptimeIncidentHistory(Long monitor) {
		UptimeStatusService.UptimeQuery query = UptimeStatusService.buildIncidentHistoryQuery(monitor, uptimeEarliest(),
				Instant.now());
		return new Built(query.sql(), query.params());
	}

	public static Built uptimeIncidentPage(Long monitor, String cursor) {
		UptimeStatusService.UptimeQuery query = UptimeStatusService.buildIncidentPageQuery(monitor, uptimeEarliest(),
				Instant.now(), cursor);
		return new Built(query.sql(), query.params());
	}

	public static String uptimeIncidentCursorAt(Instant opened) {
		return UptimeStatusService
			.cursorAfter(new UptimeStatusService.IncidentEntry(0, 0, opened, null, null, null, 0));
	}

	public static Built uptimeIncidentCount(Long monitor) {
		UptimeStatusService.UptimeQuery query = UptimeStatusService.buildIncidentCountQuery(monitor, uptimeEarliest(),
				Instant.now());
		return new Built(query.sql(), query.params());
	}

	public static Instant uptimeEarliest() {
		return Instant.now().minus(Duration.ofDays(UptimeStatusService.WINDOW_DAYS));
	}

	public static int uptimeDefaultDays() {
		return UptimeStatusTool.DEFAULT_DAYS;
	}

	public static int uptimeMaxDays() {
		return UptimeStatusService.WINDOW_DAYS;
	}

	public static Built traceSearch(List<Long> project, List<String> environment, String release, String query,
			Double minDuration, Double maxDuration, Boolean hasErrors, Instant from, Instant to, String cursor) {
		return Built.of(TraceController.buildSearchQuery(
				traceFilter(project, environment, release, query, minDuration, maxDuration, from, to), hasErrors,
				cursor));
	}

	public static List<Built> traceSearchStatements(JdbcClient jdbc, List<Long> project, List<String> environment,
			String release, String query, Double minDuration, Double maxDuration, Boolean hasErrors, Instant from,
			Instant to, String cursor) {
		List<Built> ran = new ArrayList<>();
		TraceController.search(traceFilter(project, environment, release, query, minDuration, maxDuration, from, to),
				hasErrors, cursor, statement -> {
					Built built = Built.of(statement);
					ran.add(built);
					return built.rows(jdbc);
				});
		return ran;
	}

	private static TransactionFilter traceFilter(List<Long> project, List<String> environment, String release,
			String query, Double minDuration, Double maxDuration, Instant from, Instant to) {
		return TransactionFilter.of(project, environment, release, TimeWindow.between(from, to))
			.containing(query)
			.lasting(minDuration, maxDuration);
	}

	public static String traceCursorAtPage(JdbcClient jdbc, int pages, Function<String, Built> build) {
		return walk(jdbc, TraceController.tracePage(), build, pages);
	}

	public static int tracePageSize() {
		return TraceController.pageSize();
	}

	public static Built releaseList(long project) {
		return Built.of(ReleaseController.buildReleaseListQuery(project));
	}

	public static Built newestVersionsStartingWith(String start, int limit) {
		return Built.of(ReleaseController.buildNewestVersionsStartingWithQuery(start, limit));
	}

	public static List<Built> traceDetail(String traceId) {
		return TraceController.traceDetailQueries()
			.stream()
			.map(sql -> new Built(sql, List.<Object>of(traceId)))
			.toList();
	}

	public static List<Built> eventDetail(UUID id, long issueId, Instant timestamp) {
		List<Object> neighbour = List.of(issueId, Timestamp.from(timestamp), id);
		return List.of(new Built(IssueController.EVENT_BY_ID, List.of(id)),
				new Built(IssueController.NEWER_EVENT_IN_ISSUE, neighbour),
				new Built(IssueController.OLDER_EVENT_IN_ISSUE, neighbour));
	}

	public static Built neighbour(long issueId, Instant timestamp, UUID id, boolean newer, List<String> environment) {
		return Built.of(IssueController.buildNeighbourQuery(issueId, timestamp, id, newer, environment));
	}

	private static String walk(JdbcClient jdbc, KeysetPage page, Function<String, Built> build, int pages) {
		String cursor = null;
		for (int i = 1; i < pages; i++) {
			KeysetPage.Page result = page.paginate(build.apply(cursor).rows(jdbc));
			if (result.nextCursor() == null) {
				throw new IllegalStateException(
						"ran out of rows walking to page " + pages + "; the dataset ended at page " + i);
			}
			cursor = result.nextCursor();
		}
		return cursor;
	}

}
