package dev.outpost.pipeline;

import java.util.Collection;
import java.util.Comparator;
import java.util.Set;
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

	private record Ref(long projectId, String name) {
	}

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
