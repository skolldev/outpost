package dev.outpost.pipeline;

import tools.jackson.core.JacksonException;
import tools.jackson.databind.ObjectMapper;
import dev.outpost.db.PartitionManager;
import dev.outpost.ingest.IngestMetrics;
import java.sql.Timestamp;
import java.util.List;
import org.springframework.jdbc.core.ConnectionCallback;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

@Component
public class LogStore {

	private static final String LOG_INSERT = """
			INSERT INTO log_record (id, project_id, environment, "timestamp", trace_id, span_id, level,
			                        severity_number, body, attributes, release)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?::jsonb, ?)
			ON CONFLICT DO NOTHING
			""";

	private final JdbcTemplate jdbc;
	private final TransactionTemplate transaction;
	private final PartitionManager partitions;
	private final LogTail tail;
	private final ObjectMapper mapper;
	private final IngestMetrics metrics;
	private final TelemetryOrigins origins;
	private final AttributeKeyCatalog keyCatalog;

	public LogStore(JdbcTemplate jdbc, PlatformTransactionManager transactionManager, PartitionManager partitions,
			LogTail tail, ObjectMapper mapper, IngestMetrics metrics, TelemetryOrigins origins,
			AttributeKeyCatalog keyCatalog) {
		this.jdbc = jdbc;
		this.transaction = new TransactionTemplate(transactionManager);
		this.partitions = partitions;
		this.tail = tail;
		this.mapper = mapper;
		this.metrics = metrics;
		this.origins = origins;
		this.keyCatalog = keyCatalog;
	}

	public void store(List<ProcessedLog> batch) {
		if (batch.isEmpty()) {
			return;
		}
		partitions.ensurePartitions(PartitionManager.LOG_RECORD,
				batch.stream().map(ProcessedLog::timestamp).toList());
		storeWithPreparedPartitions(batch);
	}

	private void storeWithPreparedPartitions(List<ProcessedLog> batch) {
		PoisonIsolation.run(IngestMetrics.Signal.LOG, batch, ProcessedLog::projectId, records -> {
			transaction.executeWithoutResult(status -> storeAll(records));
			tail.publish(records);
			keyCatalog.record(records);
		}, (record, failure) -> metrics.dropped(IngestMetrics.DropStage.STORE));
	}

	private void storeAll(List<ProcessedLog> batch) {
		origins.ensure(batch);
		if (batch.size() == 1) {
			ProcessedLog record = batch.getFirst();
			jdbc.update(LOG_INSERT, record.id(), record.projectId(), record.environment(),
					Timestamp.from(record.timestamp()), record.traceId(), record.spanId(), record.level(),
					record.severityNumber(), record.body(), json(record), record.release());
			return;
		}
		long copied = jdbc.execute((ConnectionCallback<Long>) connection -> LogRecordCopy.write(connection, batch, mapper));
		if (copied != batch.size()) {
			throw new IllegalStateException("PostgreSQL copied " + copied + " of " + batch.size() + " log records");
		}
	}

	private String json(ProcessedLog record) {
		try {
			return mapper.writeValueAsString(record.attributes());
		}
		catch (JacksonException e) {
			throw new IllegalStateException("log attributes not serializable", e);
		}
	}
}
