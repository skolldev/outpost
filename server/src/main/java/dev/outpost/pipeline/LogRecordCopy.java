package dev.outpost.pipeline;

import java.io.DataOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.sql.Connection;
import java.sql.SQLException;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import org.postgresql.PGConnection;
import org.postgresql.copy.PGCopyOutputStream;
import tools.jackson.databind.ObjectMapper;

final class LogRecordCopy {

	private static final String COPY = """
			COPY log_record (id, project_id, environment, "timestamp", trace_id, span_id, level,
			                 severity_number, body, attributes, release) FROM STDIN BINARY
			""";

	private static final byte[] SIGNATURE = "PGCOPY\n\377\r\n\0".getBytes(StandardCharsets.ISO_8859_1);
	private static final Instant POSTGRES_EPOCH = Instant.parse("2000-01-01T00:00:00Z");
	private static final int JSONB_VERSION = 1;
	private static final int NULL_LENGTH = -1;

	private LogRecordCopy() {
	}

	static long write(Connection connection, List<ProcessedLog> records, ObjectMapper mapper) throws SQLException {
		PGCopyOutputStream copy = new PGCopyOutputStream(connection.unwrap(PGConnection.class), COPY);
		try {
			DataOutputStream out = new DataOutputStream(copy);
			out.write(SIGNATURE);
			out.writeInt(0);
			out.writeInt(0);
			for (ProcessedLog record : records) {
				writeRow(out, record, mapper);
			}
			out.writeShort(-1);
			return copy.endCopy();
		}
		catch (IOException e) {
			throw new SQLException("Could not stream log records", e);
		}
		finally {
			if (copy.isActive()) {
				copy.cancelCopy();
			}
		}
	}

	private static void writeRow(DataOutputStream out, ProcessedLog record, ObjectMapper mapper) throws IOException {
		out.writeShort(11);
		out.writeInt(2 * Long.BYTES);
		out.writeLong(record.id().getMostSignificantBits());
		out.writeLong(record.id().getLeastSignificantBits());
		out.writeInt(Long.BYTES);
		out.writeLong(record.projectId());
		text(out, record.environment());
		out.writeInt(Long.BYTES);
		out.writeLong(ChronoUnit.MICROS.between(POSTGRES_EPOCH, record.timestamp()));
		text(out, record.traceId());
		text(out, record.spanId());
		text(out, record.level());
		if (record.severityNumber() == null) {
			out.writeInt(NULL_LENGTH);
		}
		else {
			out.writeInt(Integer.BYTES);
			out.writeInt(record.severityNumber());
		}
		text(out, record.body());
		byte[] attributes = mapper.writeValueAsBytes(record.attributes());
		out.writeInt(attributes.length + 1);
		out.writeByte(JSONB_VERSION);
		out.write(attributes);
		text(out, record.release());
	}

	private static void text(DataOutputStream out, String value) throws IOException {
		if (value == null) {
			out.writeInt(NULL_LENGTH);
			return;
		}
		byte[] bytes = value.getBytes(StandardCharsets.UTF_8);
		out.writeInt(bytes.length);
		out.write(bytes);
	}
}
