package dev.outpost.query;

import java.math.BigDecimal;
import java.time.DateTimeException;
import java.time.Duration;
import java.time.Instant;
import java.time.Period;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.function.Function;
import javax.sql.DataSource;
import org.jspecify.annotations.Nullable;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.support.SQLExceptionTranslator;
import org.springframework.stereotype.Component;
import tools.jackson.databind.ObjectMapper;

@Component
class ToolSupport {

	static final int DEFAULT_WINDOW_DAYS = 14;

	static final String DEFAULT_FROM = "P" + DEFAULT_WINDOW_DAYS + "D";

	private static final Instant EARLIEST = Instant.EPOCH;

	private static final Instant AFTER_LATEST = Instant.parse("+10000-01-01T00:00:00Z");

	private static final int MOST_KNOWN_VALUES_LISTED = 20;

	private static final int MOST_VERSIONS_SUGGESTED = 10;

	private static final String POSTGRES_QUERY_CANCELED = "57014";

	private final JdbcTemplate jdbc;

	private final ResponseBudget budget;

	ToolSupport(DataSource dataSource, ObjectMapper mapper, @Value("${outpost.mcp.query-timeout-seconds:15}") int queryTimeoutSeconds) {
		this.jdbc = new JdbcTemplate(dataSource);
		this.budget = new ResponseBudget(mapper);
		this.jdbc.setQueryTimeout(queryTimeoutSeconds);
		SQLExceptionTranslator translator = jdbc.getExceptionTranslator();
		this.jdbc.setExceptionTranslator((task, sql, e) -> POSTGRES_QUERY_CANCELED.equals(e.getSQLState())
				? new StatementTimeoutException(queryTimeoutSeconds, e)
				: translator.translate(task, sql, e));
	}

	JdbcTemplate jdbc() {
		return jdbc;
	}

	JdbcClient jdbcClient() {
		return JdbcClient.create(jdbc);
	}

	ResponseBudget budget() {
		return budget;
	}

	BoundedCount matched(SearchQuery count) {
		return BoundedCount.of(jdbc.queryForObject(count.sql(), Long.class, count.params().toArray()));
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
					throw new RefusedInputException("No Project has the slug '" + slug + "'. Slugs: "
							+ allIfFew(idBySlug.keySet()) + ".");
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
		Set<String> known = new TreeSet<>();
		jdbc.query(search.sql(), rs -> {
			known.add(rs.getString("name"));
		}, search.params().toArray());
		for (String environment : environments) {
			if (!known.contains(environment)) {
				throw new RefusedInputException("No telemetry has arrived under the Environment Name '" + environment
						+ "'. Names: " + allIfFew(known) + ".");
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
			String start = beforeTheLastDigits(release);
			SearchQuery similar = ReleaseController.buildNewestVersionsStartingWithQuery(start, MOST_VERSIONS_SUGGESTED);
			List<String> versions = jdbc.queryForList(similar.sql(), String.class, similar.params().toArray());
			throw new RefusedInputException("No telemetry has arrived for the Release '" + release
					+ "'. Known versions" + (start.isEmpty() ? "" : " starting with '" + start + "'") + ": "
					+ (versions.isEmpty() ? "list_projects lists each Project's recent ones" : String.join(", ", versions))
					+ ".");
		}
	}

	private static String allIfFew(Collection<String> known) {
		return known.isEmpty() || known.size() > MOST_KNOWN_VALUES_LISTED ? "list_projects lists them"
				: String.join(", ", known);
	}

	private static String beforeTheLastDigits(String version) {
		int end = version.length();
		while (end > 0 && !isDigit(version.charAt(end - 1))) {
			end--;
		}
		if (end == 0) {
			return version;
		}
		int start = end;
		while (start > 0 && isDigit(version.charAt(start - 1))) {
			start--;
		}
		return version.substring(0, start);
	}

	private static boolean isDigit(char character) {
		return character >= '0' && character <= '9';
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

	record Window(String from, String to) {

		static Window of(TimeWindow window) {
			return new Window(window.from().toString(), window.to().toString());
		}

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

	static Window window(ToolArguments arguments, ToolInput<String> from, ToolInput<String> to, Instant now) {
		Instant upper = windowEnd(arguments, to, now);
		return new Window(windowStart(arguments, from, upper).toString(), upper.toString());
	}

	static Instant windowEnd(ToolArguments arguments, ToolInput<String> to, Instant now) {
		return arguments.omits(to) ? now : time("to", arguments.get(to), now);
	}

	static Instant windowStart(ToolArguments arguments, ToolInput<String> from, Instant upper) {
		Instant lower = time("from", arguments.get(from), upper);
		if (!lower.isBefore(upper)) {
			throw new RefusedInputException("from (" + lower + ") must be before to (" + upper + ").");
		}
		return lower;
	}

	static TimeWindow statisticsWindow(Window requested, List<String> caveats) {
		TimeWindow window = TransactionGroupController.statisticsWindow(requested.timeWindow());
		if (window.clamped()) {
			caveats.add("The window was clamped to the 30 days before " + window.to()
					+ ", which is the widest span Transaction Group statistics are computed over.");
		}
		return window;
	}

	private static Instant time(String input, String value, Instant durationsCountBackFrom) {
		if (!value.regionMatches(true, 0, "P", 0, 1)) {
			return instant(input, value);
		}
		try {
			return storable(input, value, durationsCountBackFrom.minus(duration(input, value)));
		}
		catch (DateTimeException | ArithmeticException e) {
			throw outOfRange(input, value);
		}
	}

	private static Duration duration(String input, String value) {
		int time = value.toUpperCase(Locale.ROOT).indexOf('T');
		Period days;
		Duration clock;
		try {
			days = time == 1 ? Period.ZERO : Period.parse(time < 0 ? value : value.substring(0, time));
			clock = time < 0 ? Duration.ZERO : Duration.parse("P" + value.substring(time));
		}
		catch (DateTimeParseException e) {
			throw e.getCause() == null ? unreadable(input, value) : outOfRange(input, value);
		}
		if (days.getYears() != 0 || days.getMonths() != 0) {
			throw new RefusedInputException(input + " takes weeks, days, hours, minutes or seconds, such as P30D; got '"
					+ value + "'.");
		}
		return clock.plusDays(days.getDays());
	}

	@Nullable
	static <R> String sharedByEveryRow(List<R> rows, Function<R, @Nullable String> field) {
		if (rows.size() < 2) {
			return null;
		}
		String first = field.apply(rows.getFirst());
		return first != null && rows.stream().allMatch(row -> first.equals(field.apply(row))) ? first : null;
	}

	private static Instant instant(String input, String value) {
		Instant instant;
		try {
			instant = Instant.parse(value);
		}
		catch (DateTimeParseException e) {
			throw unreadable(input, value);
		}
		return storable(input, value, instant);
	}

	private static Instant storable(String input, String value, Instant instant) {
		if (!isStorable(instant)) {
			throw outOfRange(input, value);
		}
		return instant;
	}

	static String epochSeconds(BigDecimal seconds) {
		Instant instant = Instant.ofEpochMilli(Math.round(seconds.doubleValue() * 1000));
		return isStorable(instant) ? instant.toString() : seconds.toPlainString();
	}

	private static boolean isStorable(Instant instant) {
		return !instant.isBefore(EARLIEST) && instant.isBefore(AFTER_LATEST);
	}

	private static RefusedInputException outOfRange(String input, String value) {
		return new RefusedInputException(
				input + " is out of range; use a time between 1970 and 9999; got '" + value + "'.");
	}

	private static RefusedInputException unreadable(String input, String value) {
		return new RefusedInputException(input + " must be an ISO-8601 instant such as 2026-12-01T00:00:00Z"
				+ ", or a duration such as PT1H, P7D or P2W; got '" + value + "'.");
	}

}
