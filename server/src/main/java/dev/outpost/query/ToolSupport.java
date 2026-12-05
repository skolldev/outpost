package dev.outpost.query;

import java.time.Duration;
import java.time.Instant;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import javax.sql.DataSource;
import org.jspecify.annotations.Nullable;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.QueryTimeoutException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.support.SQLExceptionTranslator;
import org.springframework.stereotype.Component;

@Component
class ToolSupport {

	static final int DEFAULT_WINDOW_DAYS = 14;

	static final String QUERY_CANCELLED = "the query was cancelled after running for ";

	private static final String POSTGRES_QUERY_CANCELED = "57014";

	private final JdbcTemplate jdbc;

	ToolSupport(DataSource dataSource, @Value("${outpost.mcp.query-timeout-seconds:15}") int queryTimeoutSeconds) {
		this.jdbc = new JdbcTemplate(dataSource);
		this.jdbc.setQueryTimeout(queryTimeoutSeconds);
		SQLExceptionTranslator translator = jdbc.getExceptionTranslator();
		this.jdbc.setExceptionTranslator((task, sql, e) -> POSTGRES_QUERY_CANCELED.equals(e.getSQLState())
				? new QueryTimeoutException(QUERY_CANCELLED + queryTimeoutSeconds + " seconds, the limit for Tools, "
						+ "because they share the database that receives telemetry. Narrow the request, for example "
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
				Long id = idBySlug.get(slug == null ? null : slug.trim());
				if (id == null) {
					throw new IllegalArgumentException("no Project has the slug '" + slug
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
			if (environment == null || !known.contains(environment)) {
				throw new IllegalArgumentException("no telemetry has arrived under an Environment named '" + environment
						+ "'. Environment Names are matched exactly; list_projects shows the names this "
						+ "installation has received.");
			}
		}
	}

	void requireKnownRelease(@Nullable String release) {
		if (release == null || release.isBlank()) {
			return;
		}
		SearchQuery search = ReleaseController.buildKnownReleaseQuery(release);
		Long matches = jdbc.queryForObject(search.sql(), Long.class, search.params().toArray());
		if (matches == null || matches == 0) {
			throw new IllegalArgumentException("no Project has received telemetry for a release '" + release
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

	static Window window(@Nullable String from, @Nullable String to, List<String> caveats) {
		Instant upper = blank(to) ? Instant.now() : parse(to, "to");
		boolean defaulted = blank(from);
		Instant lower = defaulted ? upper.minus(Duration.ofDays(DEFAULT_WINDOW_DAYS)) : lower(from, upper);
		if (!lower.isBefore(upper)) {
			throw new IllegalArgumentException("from (" + lower + ") must be before to (" + upper + ")");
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

	private static Instant lower(String from, Instant upper) {
		String value = from.trim();
		if (value.regionMatches(true, 0, "P", 0, 1)) {
			Duration back;
			try {
				back = Duration.parse(value);
			}
			catch (DateTimeParseException e) {
				throw new IllegalArgumentException("from must be an ISO-8601 instant in UTC, such as "
						+ "2026-08-29T14:30:00Z, or an ISO-8601 duration such as PT1H; got '" + from + "'");
			}
			if (back.isZero() || back.isNegative()) {
				throw new IllegalArgumentException("a duration for from must be positive; got '" + from + "'");
			}
			return upper.minus(back);
		}
		return parse(value, "from");
	}

	private static boolean blank(@Nullable String value) {
		return value == null || value.isBlank();
	}

	static int limit(@Nullable Integer requested, int fallback, int max, String rows, List<String> caveats) {
		if (requested == null) {
			caveats.add("limit was not supplied, so at most " + fallback + " " + rows + " are returned per call. "
					+ "Supply limit to return between 1 and " + max + ".");
			return fallback;
		}
		int applied = Math.max(1, Math.min(requested, max));
		if (applied != requested) {
			caveats.add("limit " + requested + " is outside the accepted range of 1 to " + max
					+ ", so it was clamped to " + applied + ".");
		}
		return applied;
	}

	@Nullable
	static String truncate(@Nullable String text, int max) {
		return text != null && text.length() > max ? text.substring(0, max) : text;
	}

	private static Instant parse(String value, String parameter) {
		try {
			return Instant.parse(value.trim());
		}
		catch (DateTimeParseException e) {
			throw new IllegalArgumentException(parameter + " must be an ISO-8601 instant in UTC, "
					+ "such as 2026-08-29T14:30:00Z; got '" + value + "'");
		}
	}

}
