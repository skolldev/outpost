package dev.outpost.support;

import java.sql.SQLException;
import java.sql.SQLWarning;
import java.sql.Statement;
import java.util.ArrayList;
import java.util.List;
import javax.sql.DataSource;
import org.springframework.boot.jdbc.autoconfigure.JdbcConnectionDetails;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SingleConnectionDataSource;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

public final class PlanRecorder implements AutoCloseable {

	private record RecordedPlan(String operation, String table, PlanFacts facts) {
	}

	private static final ObjectMapper MAPPER = new ObjectMapper();

	private static final List<String> REPORT_EVERY_PLAN_TO_THE_CLIENT = List.of("LOAD 'auto_explain'",
			"SET auto_explain.log_min_duration = 0", "SET auto_explain.log_analyze = on",
			"SET auto_explain.log_format = 'json'", "SET auto_explain.log_level = 'notice'");

	private final SingleConnectionDataSource connection;

	private final JdbcTemplate jdbc;

	private final List<RecordedPlan> plans = new ArrayList<>();

	public PlanRecorder(JdbcConnectionDetails database) {
		connection = new SingleConnectionDataSource(database.getJdbcUrl(), database.getUsername(),
				database.getPassword(), true);
		jdbc = new JdbcTemplate(connection) {
			@Override
			protected void handleWarnings(Statement statement) throws SQLException {
				for (SQLWarning notice = statement.getWarnings(); notice != null; notice = notice.getNextWarning()) {
					record(notice.getMessage());
				}
			}
		};
		REPORT_EVERY_PLAN_TO_THE_CLIENT.forEach(jdbc::execute);
	}

	public JdbcTemplate jdbc() {
		return jdbc;
	}

	public DataSource dataSource() {
		return connection;
	}

	public List<PlanFacts> deletesFrom(String table) {
		return plans.stream()
			.filter(plan -> plan.operation().equals("Delete") && plan.table().equals(table))
			.map(RecordedPlan::facts)
			.toList();
	}

	@Override
	public void close() {
		connection.destroy();
	}

	private void record(String notice) {
		int json = notice.indexOf('{');
		if (!notice.contains("plan:") || json < 0) {
			return;
		}
		String plan = notice.substring(json);
		JsonNode root = MAPPER.readTree(plan).path("Plan");
		plans.add(new RecordedPlan(root.path("Operation").asString(""), root.path("Relation Name").asString(""),
				PlanFacts.parse(plan)));
	}
}
