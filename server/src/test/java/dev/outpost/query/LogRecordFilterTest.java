package dev.outpost.query;

import static org.assertj.core.api.Assertions.assertThat;

import dev.outpost.TestcontainersConfiguration;
import dev.outpost.pipeline.LogStore;
import dev.outpost.pipeline.ProcessedLog;
import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;
import tools.jackson.databind.node.JsonNodeFactory;
import tools.jackson.databind.node.ObjectNode;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
		properties = { "outpost.admin.email=admin@test.local", "outpost.admin.password=test-password" })
@Import(TestcontainersConfiguration.class)
class LogRecordFilterTest {

	private static final String TRACE = "f1e2d3c4b5a60718293a4b5c6d7e8f90";

	@Autowired
	JdbcClient jdbc;

	@Autowired
	LogStore store;

	final Instant start = Instant.now().truncatedTo(ChronoUnit.SECONDS).minus(Duration.ofHours(1));

	final List<ProcessedLog> records = new ArrayList<>();

	long project;

	@BeforeEach
	void seed() {
		String suffix = UUID.randomUUID().toString().substring(0, 8);
		project = jdbc.sql("INSERT INTO project (slug, name) VALUES (?, ?) RETURNING id")
			.params("log-filter-" + suffix, "Log filter " + suffix)
			.query(Long.class)
			.single();
		long otherProject = jdbc.sql("INSERT INTO project (slug, name) VALUES (?, ?) RETURNING id")
			.params("log-filter-other-" + suffix, "Log filter other " + suffix)
			.query(Long.class)
			.single();
		records.add(new ProcessedLog(UUID.randomUUID(), otherProject, "prod", "shop@1.0.0", at(0), TRACE, null, "error",
				null, "payment TIMEOUT elsewhere", attributes("order.id", 137)));
		records.add(log("checkout started", "prod", "shop@1.0.0", "info", null, 0, attributes("order.id", 137)));
		records.add(log("payment TIMEOUT", "prod", "shop@1.0.0", "error", TRACE, 1, attributes("order.id", 138)));
		records.add(log("retrying payment", "staging", "shop@1.1.0", "warn", TRACE, 2, attributes("attempt", 2)));
		records.add(log("checkout done", "staging", "shop@1.1.0", "info", null, 3, attributes()));
		store.store(records);
	}

	@Test
	void theListAndTheLiveTailSelectTheSameLogRecords() {
		assertSelects(filter(null, null, null, null, null, null, TimeWindow.ALL_TIME), "checkout started",
				"payment TIMEOUT", "retrying payment", "checkout done");
		assertSelects(filter(List.of("staging"), null, null, null, null, null, TimeWindow.ALL_TIME),
				"retrying payment", "checkout done");
		assertSelects(filter(null, List.of("error", "warn"), null, null, null, null, TimeWindow.ALL_TIME),
				"payment TIMEOUT", "retrying payment");
		assertSelects(filter(null, null, TRACE, null, null, null, TimeWindow.ALL_TIME), "payment TIMEOUT",
				"retrying payment");
		assertSelects(filter(null, null, null, "shop@1.0.0", null, null, TimeWindow.ALL_TIME), "checkout started",
				"payment TIMEOUT");
		assertSelects(filter(null, null, null, null, "timeout", null, TimeWindow.ALL_TIME), "payment TIMEOUT");
		assertSelects(filter(null, null, null, null, null, List.of("order.id=137"), TimeWindow.ALL_TIME),
				"checkout started");
		assertSelects(filter(null, null, null, null, null, List.of("attempt"), TimeWindow.ALL_TIME),
				"retrying payment");
		assertSelects(filter(null, null, null, null, null, List.of(" "), TimeWindow.ALL_TIME), "checkout started",
				"payment TIMEOUT", "retrying payment", "checkout done");
	}

	@Test
	void theListAndTheLiveTailShareAHalfOpenWindow() {
		assertSelects(filter(null, null, null, null, null, null, TimeWindow.between(at(1), at(3))), "payment TIMEOUT",
				"retrying payment");
	}

	@Test
	void searchTextMatchesWildcardCharactersLiterally() {
		List<ProcessedLog> disk = List.of(log("disk 100% full", "prod", "shop@1.0.0", "warn", null, 4, attributes()),
				log("disk 1000 MB free", "prod", "shop@1.0.0", "info", null, 5, attributes()),
				log("user_id missing", "prod", "shop@1.0.0", "warn", null, 6, attributes()),
				log("userXid missing", "prod", "shop@1.0.0", "warn", null, 7, attributes()),
				log("wrote C:\\temp\\report", "prod", "shop@1.0.0", "info", null, 8, attributes()),
				log("wrote C:temp", "prod", "shop@1.0.0", "info", null, 9, attributes()));
		store.store(disk);
		records.addAll(disk);

		assertSelects(filter(null, null, null, null, "100%", null, TimeWindow.ALL_TIME), "disk 100% full");
		assertSelects(filter(null, null, null, null, "user_id", null, TimeWindow.ALL_TIME), "user_id missing");
		assertSelects(filter(null, null, null, null, "C:\\temp", null, TimeWindow.ALL_TIME), "wrote C:\\temp\\report");
	}

	@Test
	void anExcludedAttributeValueDropsEveryRecordEqualToItAndKeepsRecordsWithoutTheKey() {
		List<ProcessedLog> users = List.of(
				log("user number 42", "prod", "shop@1.0.0", "info", null, 4, attributes("user.id", 42)),
				log("user string 42", "prod", "shop@1.0.0", "info", null, 5,
						JsonNodeFactory.instance.objectNode().put("user.id", "42")),
				log("user number 41", "prod", "shop@1.0.0", "info", null, 6, attributes("user.id", 41)),
				log("user without id", "prod", "shop@1.0.0", "info", null, 7, attributes("order.id", 42)));
		store.store(users);
		records.addAll(users);

		assertSelects(excluding("user ", List.of("user.id=42")), "user number 41", "user without id");
		assertSelects(excluding("user ", List.of("user.id=42", "user.id=41")), "user without id");
		assertSelects(excluding("user ", List.of("user.id=43")), "user number 42", "user string 42", "user number 41",
				"user without id");
	}

	@Test
	void anExcludedValueAndAnEqualityOnAnotherKeyCombine() {
		assertSelects(LogRecordFilter.of(List.of(project), null, null, null, null, null, List.of("order.id=137"),
				List.of("order.id=138"), TimeWindow.ALL_TIME), "checkout started");
		assertSelects(LogRecordFilter.of(List.of(project), null, null, TRACE, null, null, null,
				List.of("attempt=2"), TimeWindow.ALL_TIME), "payment TIMEOUT");
	}

	@Test
	void anExclusionWithoutAValueExcludesNothing() {
		assertSelects(excluding(null, List.of("attempt", "")), "checkout started", "payment TIMEOUT",
				"retrying payment", "checkout done");
	}

	@Test
	void anEmptyKeyIsFilteredLikeAnyOtherKey() {
		ProcessedLog emptyKey = log("empty key", "prod", "shop@1.0.0", "info", null, 4,
				JsonNodeFactory.instance.objectNode().put("", "v"));
		store.store(List.of(emptyKey));
		records.add(emptyKey);

		assertSelects(filter(null, null, null, null, null, List.of("=v"), TimeWindow.ALL_TIME), "empty key");
		assertSelects(excluding(null, List.of("=v")), "checkout started", "payment TIMEOUT", "retrying payment",
				"checkout done");
	}

	private LogRecordFilter excluding(String text, List<String> attrNot) {
		return LogRecordFilter.of(List.of(project), null, null, null, null, text, null, attrNot, TimeWindow.ALL_TIME);
	}

	private void assertSelects(LogRecordFilter filter, String... bodies) {
		StringBuilder sql = new StringBuilder("SELECT body FROM log_record WHERE 1=1");
		List<Object> params = new ArrayList<>();
		filter.appendTo(sql, params);

		assertThat(jdbc.sql(sql.toString()).params(params).query(String.class).list()).as("the list's SQL")
			.containsExactlyInAnyOrder(bodies);
		assertThat(records.stream().filter(filter::matches).map(ProcessedLog::body)).as("the live tail's predicate")
			.containsExactlyInAnyOrder(bodies);
	}

	private LogRecordFilter filter(List<String> environment, List<String> level, String traceId, String release,
			String text, List<String> attr, TimeWindow window) {
		return LogRecordFilter.of(List.of(project), environment, level, traceId, release, text, attr, null, window);
	}

	private ProcessedLog log(String body, String environment, String release, String level, String traceId,
			int minute, ObjectNode attributes) {
		return new ProcessedLog(UUID.randomUUID(), project, environment, release, at(minute), traceId, null, level, null,
				body, attributes);
	}

	private Instant at(int minute) {
		return start.plus(Duration.ofMinutes(minute));
	}

	private static ObjectNode attributes() {
		return JsonNodeFactory.instance.objectNode();
	}

	private static ObjectNode attributes(String key, int value) {
		return JsonNodeFactory.instance.objectNode().put(key, value);
	}
}
