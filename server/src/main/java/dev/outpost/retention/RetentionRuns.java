package dev.outpost.retention;

import java.util.Optional;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.ObjectMapper;

@Service
public class RetentionRuns {

	private static final Logger log = LoggerFactory.getLogger(RetentionRuns.class);

	static final String LAST_RUN_KEY = "data_retention_last_run";

	private final JdbcClient jdbc;
	private final ObjectMapper mapper;

	public RetentionRuns(JdbcClient jdbc, ObjectMapper mapper) {
		this.jdbc = jdbc;
		this.mapper = mapper;
	}

	void record(RetentionRun run) {
		jdbc.sql("""
				INSERT INTO setting (key, value) VALUES (?, ?)
				ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()
				""").param(LAST_RUN_KEY).param(mapper.writeValueAsString(run)).update();
	}

	public Optional<RetentionRun> last() {
		Optional<String> json = jdbc.sql("SELECT value FROM setting WHERE key = ?")
			.param(LAST_RUN_KEY)
			.query(String.class)
			.optional();
		try {
			return json.map(value -> mapper.readValue(value, RetentionRun.class));
		}
		catch (JacksonException unreadable) {
			log.warn("ignoring the stored summary of the last data retention run: it cannot be read");
			return Optional.empty();
		}
	}
}
