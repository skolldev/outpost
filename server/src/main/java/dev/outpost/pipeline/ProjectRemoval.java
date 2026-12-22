package dev.outpost.pipeline;

import dev.outpost.db.PartitionManager;
import dev.outpost.ingest.IngestAuthenticator;
import java.util.Objects;
import java.util.Optional;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

@Service
public class ProjectRemoval {

	public record RemovedTelemetry(long events, long logs, long transactions, long spans) {

		private RemovedTelemetry plus(RemovedTelemetry later) {
			return new RemovedTelemetry(events + later.events, logs + later.logs, transactions + later.transactions,
					spans + later.spans);
		}

		private boolean isEmpty() {
			return events + logs + transactions + spans == 0;
		}
	}

	private final JdbcClient jdbc;
	private final PartitionManager partitions;
	private final EventStore eventStore;
	private final IngestAuthenticator ingestAuthenticator;
	private final TransactionTemplate chunkTransaction;
	private final TransactionTemplate lastTransaction;
	private final int eventChunkSize;

	public ProjectRemoval(JdbcClient jdbc, PartitionManager partitions, EventStore eventStore,
			IngestAuthenticator ingestAuthenticator, PlatformTransactionManager transactionManager,
			@Value("${outpost.retention.event-chunk-size:10000}") int eventChunkSize,
			@Value("${outpost.retention.chunk-timeout-seconds:30}") int chunkTimeoutSeconds) {
		this.jdbc = jdbc;
		this.partitions = partitions;
		this.eventStore = eventStore;
		this.ingestAuthenticator = ingestAuthenticator;
		this.chunkTransaction = new TransactionTemplate(transactionManager);
		this.chunkTransaction.setTimeout(chunkTimeoutSeconds);
		this.lastTransaction = new TransactionTemplate(transactionManager);
		this.eventChunkSize = eventChunkSize;
	}

	public Optional<RemovedTelemetry> remove(long projectId) {
		try {
			return ingestAuthenticator.whileRefusing(projectId, () -> removeAll(projectId));
		}
		catch (RuntimeException e) {
			throw new IllegalStateException(
					"deleting project " + projectId + " stopped partway; delete it again to finish", e);
		}
	}

	private Optional<RemovedTelemetry> removeAll(long projectId) {
		RemovedTelemetry removed = removeAllButEvents(projectId);
		long events = 0;
		int chunk;
		do {
			chunk = Objects.requireNonNull(chunkTransaction.execute(status -> removeEventChunk(projectId)));
			events += chunk;
		}
		while (chunk > 0);
		LastRows last = Objects.requireNonNull(lastTransaction.execute(status -> removeLastEventsAndProject(projectId)));
		removed = removed.plus(new RemovedTelemetry(events + last.events(), 0, 0, 0));
		if (last.projects() > 0) {
			return Optional.of(removed.plus(removeAllButEvents(projectId)));
		}
		return removed.isEmpty() ? Optional.empty() : Optional.of(removed);
	}

	private record LastRows(long events, int projects) {
	}

	private LastRows removeLastEventsAndProject(long projectId) {
		long events = 0;
		int chunk;
		do {
			chunk = removeEventChunk(projectId);
			events += chunk;
		}
		while (chunk > 0);
		return new LastRows(events, jdbc.sql("DELETE FROM project WHERE id = ?").param(projectId).update());
	}

	private int removeEventChunk(long projectId) {
		return eventStore.removeEvents(projectId, eventChunkSize);
	}

	private RemovedTelemetry removeAllButEvents(long projectId) {
		return new RemovedTelemetry(0, removeFrom(PartitionManager.LOG_RECORD, projectId),
				removeFrom(PartitionManager.TXN, projectId), removeFrom(PartitionManager.SPAN, projectId));
	}

	private long removeFrom(String table, long projectId) {
		long rows = 0;
		for (String partition : partitions.partitionsOf(table)) {
			rows += jdbc.sql("DELETE FROM " + partition + " WHERE project_id = ?").param(projectId).update();
		}
		return rows;
	}
}
