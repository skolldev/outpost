package dev.outpost.ingest;

import dev.outpost.logging.LogThrottle;
import tools.jackson.databind.JsonNode;
import java.net.URI;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.Supplier;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

@Component
public class IngestAuthenticator {

	private static final Logger log = LoggerFactory.getLogger(IngestAuthenticator.class);
	private static final Pattern SENTRY_KEY = Pattern.compile("sentry_key\\s*=\\s*([^,\\s]+)");
	private static final int KEY_CACHE_SIZE = 1_024;
	static final int LONGEST_KEY = 256;

	private final LogThrottle refusals = new LogThrottle(Duration.ofMinutes(10));
	private final JdbcClient jdbc;
	private final Set<Long> refusedProjects = ConcurrentHashMap.newKeySet();
	private final Map<ProjectKey, Boolean> keyValidityCache = new LinkedHashMap<>(KEY_CACHE_SIZE, 0.75f, true) {
		@Override
		protected boolean removeEldestEntry(Map.Entry<ProjectKey, Boolean> eldest) {
			return size() > KEY_CACHE_SIZE;
		}
	};

	public IngestAuthenticator(JdbcClient jdbc) {
		this.jdbc = jdbc;
	}

	public String extractKey(String sentryAuthHeader, String sentryKeyParam, JsonNode envelopeHeader) {
		if (sentryAuthHeader != null) {
			Matcher m = SENTRY_KEY.matcher(sentryAuthHeader);
			if (m.find()) {
				return m.group(1);
			}
		}
		if (sentryKeyParam != null && !sentryKeyParam.isBlank()) {
			return sentryKeyParam;
		}
		if (envelopeHeader != null && envelopeHeader.hasNonNull("dsn")) {
			try {
				String userInfo = URI.create(envelopeHeader.get("dsn").asString()).getUserInfo();
				if (userInfo != null) {
					int colon = userInfo.indexOf(':');
					return colon < 0 ? userInfo : userInfo.substring(0, colon);
				}
			}
			catch (IllegalArgumentException unparseableDsnMeansNoKey) {
			}
		}
		return null;
	}

	public boolean isValidKey(long projectId, String publicKey) {
		boolean valid = isActiveKey(projectId, publicKey);
		if (!valid) {
			refusals.suppressedSinceLastLine("refused")
				.ifPresent(suppressed -> log.info(
						"refused ingest for project {}: no active Project Key ({} other refusals since the last line)",
						projectId, suppressed));
		}
		return valid;
	}

	private boolean isActiveKey(long projectId, String publicKey) {
		if (publicKey == null || publicKey.length() > LONGEST_KEY || refusedProjects.contains(projectId)) {
			return false;
		}
		synchronized (keyValidityCache) {
			return keyValidityCache.computeIfAbsent(new ProjectKey(projectId, publicKey),
					key -> jdbc.sql("SELECT count(*) FROM project_key WHERE project_id = ? AND public_key = ? AND is_active")
						.param(key.projectId())
						.param(key.publicKey())
						.query(Long.class)
						.single() > 0);
		}
	}

	public <T> T whileRefusing(long projectId, Supplier<T> work) {
		refusedProjects.add(projectId);
		try {
			return work.get();
		}
		finally {
			invalidateProjectKeys(projectId);
			refusedProjects.remove(projectId);
		}
	}

	public void invalidateProjectKeys(long projectId) {
		synchronized (keyValidityCache) {
			keyValidityCache.keySet().removeIf(key -> key.projectId() == projectId);
		}
	}

	private record ProjectKey(long projectId, String publicKey) {
	}
}
