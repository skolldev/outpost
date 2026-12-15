package dev.outpost.query;

import java.time.DateTimeException;
import java.time.Duration;
import java.time.Instant;
import java.time.Period;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.function.Supplier;
import javax.sql.DataSource;
import org.jspecify.annotations.Nullable;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.support.SQLExceptionTranslator;
import org.springframework.stereotype.Component;

@Component
class ToolSupport {

	static final int DEFAULT_WINDOW_DAYS = 14;

	static final String DEFAULT_FROM = "P" + DEFAULT_WINDOW_DAYS + "D";

	private static final Instant EARLIEST = Instant.EPOCH;

	private static final Instant AFTER_LATEST = Instant.parse("+10000-01-01T00:00:00Z");

	private static final String POSTGRES_QUERY_CANCELED = "57014";

	private final JdbcTemplate jdbc;

	ToolSupport(DataSource dataSource, @Value("${outpost.mcp.query-timeout-seconds:15}") int queryTimeoutSeconds) {
		this.jdbc = new JdbcTemplate(dataSource);
		this.jdbc.setQueryTimeout(queryTimeoutSeconds);
		SQLExceptionTranslator translator = jdbc.getExceptionTranslator();
		this.jdbc.setExceptionTranslator((task, sql, e) -> POSTGRES_QUERY_CANCELED.equals(e.getSQLState())
				? new StatementTimeoutException("the query was cancelled after running for " + queryTimeoutSeconds + " seconds, the limit for Tools, because they share the database that receives telemetry. Narrow the request, for example "
						+ "with a shorter window or fewer Projects, and call again.")
				: translator.translate(task, sql, e));
	}

	JdbcTemplate jdbc() {
		return jdbc;
	}

	JdbcClient jdbcClient() {
		return JdbcClient.create(jdbc);
	}

	record Projects(Map<String, Long> idBySlug, Map<Long, String> slugById, Map<Long, String> nameById) {

		List<Long> resolve(@Nullable List<String> slugs) {
			if (slugs == null || slugs.isEmpty()) {
				return List.of();
			}
			List<Long> ids = new ArrayList<>();
			for (String slug : slugs) {
				Long id = idBySlug.get(slug);
				if (id == null) {
					throw new RefusedInputException("no Project has the slug '" + slug
							+ "'; call list_projects for the slugs this installation has");
				}
				ids.add(id);
			}
			return ids;
		}

		@Nullable
		String slug(long id) {
			return slugById.get(id);
		}
	}

	void requireKnownEnvironments(@Nullable List<String> environments) {
		if (environments == null || environments.isEmpty()) {
			return;
		}
		SearchQuery search = ProjectController.buildEnvironmentsQuery(List.of());
		Set<String> known = new HashSet<>();
		jdbc.query(search.sql(), rs -> {
			known.add(rs.getString("name"));
		}, search.params().toArray());
		for (String environment : environments) {
			if (!known.contains(environment)) {
				throw new RefusedInputException("no telemetry has arrived under an Environment named '" + environment
						+ "'. Environment Names are matched exactly; list_projects shows the names this "
						+ "installation has received.");
			}
		}
	}

	void requireKnownRelease(@Nullable String release) {
		if (release == null) {
			return;
		}
		SearchQuery search = ReleaseController.buildKnownReleaseQuery(release);
		Long matches = jdbc.queryForObject(search.sql(), Long.class, search.params().toArray());
		if (matches == null || matches == 0) {
			throw new RefusedInputException("no Project has received telemetry for a release '" + release
					+ "'. Release versions are matched exactly, e.g. shop@1.4.2; list_projects shows each "
					+ "Project's most recent versions.");
		}
	}

	Projects projects() {
		SearchQuery search = ProjectController.buildProjectListQuery();
		Map<String, Long> idBySlug = new LinkedHashMap<>();
		Map<Long, String> slugById = new LinkedHashMap<>();
		Map<Long, String> nameById = new LinkedHashMap<>();
		jdbc.query(search.sql(), rs -> {
			long id = rs.getLong("id");
			String slug = rs.getString("slug");
			idBySlug.put(slug, id);
			slugById.put(id, slug);
			nameById.put(id, rs.getString("name"));
		}, search.params().toArray());
		return new Projects(idBySlug, slugById, nameById);
	}

	record Window(String from, String to, boolean defaulted) {

		Instant fromInstant() {
			return Instant.parse(from);
		}

		Instant toInstant() {
			return Instant.parse(to);
		}

		TimeWindow timeWindow() {
			return TimeWindow.between(fromInstant(), toInstant());
		}
	}

	static Window window(ToolArguments arguments, ToolInput<String> from, ToolInput<String> to, List<String> caveats) {
		Instant upper = arguments.omits(to) ? Instant.now() : instant("to", arguments.get(to));
		boolean defaulted = arguments.omits(from);
		Instant lower = from(arguments.get(from), upper);
		if (!lower.isBefore(upper)) {
			throw new RefusedInputException("from (" + lower + ") must be before to (" + upper + ")");
		}
		if (defaulted) {
			caveats.add("from was not supplied, so the default window of the last " + DEFAULT_WINDOW_DAYS
					+ " days was applied and nothing older than " + lower + " was read. The window actually used is "
					+ "reported in the window field. Supply from to read further back.");
		}
		return new Window(lower.toString(), upper.toString(), defaulted);
	}

	static TimeWindow statisticsWindow(Window requested, List<String> caveats) {
		TimeWindow window = TransactionGroupController.statisticsWindow(requested.timeWindow());
		if (window.clamped()) {
			caveats.add("The window was clamped to the 30 days before " + window.to()
					+ ", which is the widest span Transaction Group statistics are computed over. Percentiles are "
					+ "computed live from every Transaction in the window and are never pre-aggregated, so the cap "
					+ "is what keeps that affordable.");
		}
		return window;
	}

	private static Instant from(String value, Instant upper) {
		if (!value.regionMatches(true, 0, "P", 0, 1)) {
			return instant("from", value);
		}
		try {
			Duration back = duration(value);
			if (!back.isPositive()) {
				throw new RefusedInputException("a duration for from must be positive; got '" + value + "'");
			}
			return storable("from", value, upper.minus(back));
		}
		catch (DateTimeException | ArithmeticException e) {
			throw outOfRange("from", value);
		}
	}

	private static Duration duration(String value) {
		int time = value.toUpperCase(Locale.ROOT).indexOf('T');
		Period days;
		Duration clock;
		try {
			days = time == 1 ? Period.ZERO : Period.parse(time < 0 ? value : value.substring(0, time));
			clock = time < 0 ? Duration.ZERO : Duration.parse("P" + value.substring(time));
		}
		catch (DateTimeParseException e) {
			throw new RefusedInputException("from must be an ISO-8601 instant in UTC, such as 2026-08-29T14:30:00Z, "
					+ "or an ISO-8601 duration such as PT1H; got '" + value + "'");
		}
		if (days.getYears() != 0 || days.getMonths() != 0) {
			throw new RefusedInputException("from takes weeks, days, hours, minutes or seconds, such as P30D; got '"
					+ value + "'");
		}
		return clock.plusDays(days.getDays());
	}

	static int limit(ToolArguments arguments, ToolInput<Integer> limit, String rows, List<String> caveats) {
		int applied = arguments.get(limit);
		if (arguments.omits(limit)) {
			caveats.add("limit was not supplied, so at most " + applied + " " + rows + " are returned per call. "
					+ "Supply limit to return between " + limit.schema().get("minimum") + " and "
					+ limit.schema().get("maximum") + ".");
		}
		return applied;
	}

	static <T> T readingCursor(String cursor, Supplier<T> query) {
		try {
			return query.get();
		}
		catch (IllegalArgumentException | DateTimeException e) {
			throw refusedCursor(cursor);
		}
	}

	static RefusedInputException refusedCursor(String cursor) {
		return new RefusedInputException("cursor '" + cursor + "' is not a next_cursor this Tool returned; pass "
				+ "next_cursor back unchanged, or omit cursor for the first page");
	}

	@Nullable
	static String truncate(@Nullable String text, int max) {
		return text != null && text.length() > max ? text.substring(0, max) : text;
	}

	private static Instant instant(String input, String value) {
		Instant instant;
		try {
			instant = Instant.parse(value);
		}
		catch (DateTimeParseException e) {
			throw new RefusedInputException(input + " must be an ISO-8601 instant in UTC, such as "
					+ "2026-08-29T14:30:00Z; got '" + value + "'");
		}
		return storable(input, value, instant);
	}

	private static Instant storable(String input, String value, Instant instant) {
		if (instant.isBefore(EARLIEST) || !instant.isBefore(AFTER_LATEST)) {
			throw outOfRange(input, value);
		}
		return instant;
	}

	private static RefusedInputException outOfRange(String input, String value) {
		return new RefusedInputException(
				input + " is out of range; use a time between 1970 and 9999; got '" + value + "'");
	}

}
