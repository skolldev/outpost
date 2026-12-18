package dev.outpost.pipeline;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.Collection;
import java.util.Comparator;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;
import java.util.function.Function;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

@Component
public class TelemetryOrigins {

	private static final String ENVIRONMENT_UPSERT = """
			INSERT INTO environment (project_id, name) VALUES (?, ?)
			ON CONFLICT (project_id, name) DO NOTHING
			""";

	private static final String RELEASE_UPSERT = """
			INSERT INTO release (project_id, version) VALUES (?, ?)
			ON CONFLICT (project_id, version) DO NOTHING
			""";

	private static final String FIRST_SEEN_UPSERT = """
			INSERT INTO release_first_seen (project_id, release, environment, first_seen)
			SELECT seen.project_id, seen.release, seen.environment, seen.first_seen
			FROM (VALUES (?::bigint, ?::text, ?::text, ?::timestamptz))
			     AS seen (project_id, release, environment, first_seen)
			WHERE NOT EXISTS (
			    SELECT 1 FROM release_first_seen known
			    WHERE known.project_id = seen.project_id AND known.release = seen.release
			      AND known.environment = seen.environment AND known.first_seen <= seen.first_seen
			)
			AND NOT EXISTS (
			    SELECT 1 FROM release r
			    WHERE r.project_id = seen.project_id AND r.version = seen.release AND r.first_seen_not_retained
			)
			ON CONFLICT (project_id, release, environment) DO UPDATE SET first_seen = EXCLUDED.first_seen
			WHERE EXCLUDED.first_seen < release_first_seen.first_seen
			""";

	private record Ref(long projectId, String name) {
	}

	private record ReleaseInEnvironment(long projectId, String release, String environment) {
	}

	private static final Comparator<ReleaseInEnvironment> RELEASE_IN_ENVIRONMENT_ORDER = Comparator.comparingLong(ReleaseInEnvironment::projectId)
		.thenComparing(ReleaseInEnvironment::release)
		.thenComparing(ReleaseInEnvironment::environment);

	private static final Comparator<Ref> ORDER = Comparator.comparingLong(Ref::projectId).thenComparing(Ref::name);

	private final JdbcTemplate jdbc;

	public TelemetryOrigins(JdbcTemplate jdbc) {
		this.jdbc = jdbc;
	}

	public void ensure(Collection<? extends ProcessedTelemetry> batch) {
		for (Ref environment : distinct(batch, ProcessedTelemetry::environment)) {
			jdbc.update(ENVIRONMENT_UPSERT, environment.projectId(), environment.name());
		}
		for (Ref release : distinct(batch, ProcessedTelemetry::release)) {
			if (Releases.isNamed(release.name())) {
				jdbc.update(RELEASE_UPSERT, release.projectId(), release.name());
			}
		}
		earliest(batch).forEach((seen, at) -> jdbc.update(FIRST_SEEN_UPSERT, seen.projectId(), seen.release(),
				seen.environment(), Timestamp.from(at)));
	}

	private static Map<ReleaseInEnvironment, Instant> earliest(Collection<? extends ProcessedTelemetry> batch) {
		Map<ReleaseInEnvironment, Instant> earliest = new TreeMap<>(RELEASE_IN_ENVIRONMENT_ORDER);
		for (ProcessedTelemetry record : batch) {
			if (Releases.isNamed(record.release()) && record.environment() != null) {
				earliest.merge(new ReleaseInEnvironment(record.projectId(), record.release(), record.environment()),
						record.timestamp(), (known, seen) -> seen.isBefore(known) ? seen : known);
			}
		}
		return earliest;
	}

	private static Set<Ref> distinct(Collection<? extends ProcessedTelemetry> batch,
			Function<ProcessedTelemetry, String> field) {
		Set<Ref> refs = new TreeSet<>(ORDER);
		for (ProcessedTelemetry record : batch) {
			String name = field.apply(record);
			if (name != null) {
				refs.add(new Ref(record.projectId(), name));
			}
		}
		return refs;
	}
}
