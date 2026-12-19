package dev.outpost.symbolication;

import tools.jackson.databind.ObjectMapper;
import dev.outpost.artifacts.BundleAssembledEvent;
import dev.outpost.logging.LogThrottle;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.TimeUnit;
import java.util.function.Supplier;
import java.util.zip.GZIPInputStream;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.event.TransactionalEventListener;

@Repository
public class ArtifactRepository {

	private static final int CACHE_SIZE = 16;

	private static final Logger log = LoggerFactory.getLogger(ArtifactRepository.class);

	private static final long SLOW_LOAD_MILLIS = 1000;

	private record StoredMap(long artifactId, byte[] gzipped) {
	}

	private final JdbcClient jdbc;
	private final ObjectMapper mapper;

	private final LogThrottle slowLoadLines = new LogThrottle(Duration.ofMinutes(1));
	private final LogThrottle unreadableLines = new LogThrottle(Duration.ofHours(1));

	private final Map<String, Optional<SourceMapConsumer>> byDebugId = lruCache();
	private final Map<String, Optional<SourceMapConsumer>> byReleasePath = lruCache();

	public ArtifactRepository(JdbcClient jdbc, ObjectMapper mapper) {
		this.jdbc = jdbc;
		this.mapper = mapper;
	}

	public Optional<SourceMapConsumer> findByDebugId(String debugId) {
		synchronized (byDebugId) {
			return byDebugId.computeIfAbsent(debugId, id -> load(() -> jdbc
				.sql("SELECT id, content FROM artifact WHERE debug_id = ? AND artifact_type = 'source_map'")
				.param(id)
				.query(ArtifactRepository::storedMap)
				.optional()));
		}
	}

	public Optional<SourceMapConsumer> findByReleaseAndFileName(long projectId, String release, String fileName) {
		String key = projectId + "\n" + release + "\n" + fileName;
		synchronized (byReleasePath) {
			return byReleasePath.computeIfAbsent(key, k -> load(() -> jdbc.sql("""
					SELECT a.id, a.content FROM artifact a
					JOIN artifact_bundle_release abr ON abr.bundle_id = a.bundle_id
					WHERE abr.project_id = ? AND abr.release = ? AND a.artifact_type = 'source_map'
					  AND (a.file_path = ? OR a.file_path LIKE '%/' || ?)
					ORDER BY a.id DESC LIMIT 1
					""")
				.param(projectId)
				.param(release)
				.param("~/" + fileName + ".map")
				.param(fileName + ".map")
				.query(ArtifactRepository::storedMap)
				.optional()));
		}
	}

	@TransactionalEventListener(fallbackExecution = true)
	public void onBundleAssembled(BundleAssembledEvent event) {
		synchronized (byDebugId) {
			byDebugId.clear();
		}
		synchronized (byReleasePath) {
			byReleasePath.clear();
		}
		log.debug("source map cache cleared for artifact bundle {}", event.bundleId());
	}

	private static StoredMap storedMap(ResultSet rs, int rowNum) throws SQLException {
		return new StoredMap(rs.getLong("id"), rs.getBytes("content"));
	}

	private Optional<SourceMapConsumer> load(Supplier<Optional<StoredMap>> query) {
		long startedAt = System.nanoTime();
		return query.get().map(stored -> {
			SourceMapConsumer map = parseOrReport(stored);
			logLoad(stored, TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - startedAt));
			return map;
		});
	}

	private void logLoad(StoredMap stored, long tookMillis) {
		if (tookMillis < SLOW_LOAD_MILLIS) {
			log.debug("source map loaded: artifact {}, {} gzipped bytes, {} ms", stored.artifactId(),
					stored.gzipped().length, tookMillis);
			return;
		}
		slowLoadLines.suppressedSinceLastLine(stored.artifactId())
			.ifPresent(suppressed -> log.warn(
					"slow source map load: artifact {}, {} gzipped bytes, {} ms ({} more suppressed)",
					stored.artifactId(), stored.gzipped().length, tookMillis, suppressed));
	}

	private SourceMapConsumer parseOrReport(StoredMap stored) {
		try {
			return parse(stored.gzipped());
		}
		catch (RuntimeException e) {
			unreadableLines.suppressedSinceLastLine(stored.artifactId())
				.ifPresent(suppressed -> log.error(
						"source map unreadable: artifact {}, {} gzipped bytes, {} ({} more suppressed)",
						stored.artifactId(), stored.gzipped().length, e.getClass().getSimpleName(), suppressed));
			throw e;
		}
	}

	private SourceMapConsumer parse(byte[] gzippedContent) {
		try (GZIPInputStream in = new GZIPInputStream(new ByteArrayInputStream(gzippedContent))) {
			return SourceMapConsumer.parse(mapper.readTree(in));
		}
		catch (IOException e) {
			throw new UncheckedIOException(e);
		}
	}

	private static <V> Map<String, V> lruCache() {
		return new LinkedHashMap<>(32, 0.75f, true) {
			@Override
			protected boolean removeEldestEntry(Map.Entry<String, V> eldest) {
				return size() > CACHE_SIZE;
			}
		};
	}
}
