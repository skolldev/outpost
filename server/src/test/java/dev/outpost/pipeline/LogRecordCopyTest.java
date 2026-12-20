package dev.outpost.pipeline;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.startsWith;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.io.ByteArrayOutputStream;
import java.sql.Connection;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.postgresql.PGConnection;
import org.postgresql.copy.CopyIn;
import org.postgresql.copy.CopyManager;
import tools.jackson.databind.ObjectMapper;

class LogRecordCopyTest {

	private final Connection connection = mock(Connection.class);
	private final CopyIn operation = mock(CopyIn.class);
	private final ProcessedLog log = new ProcessedLog(UUID.randomUUID(), 1, "prod", "app@1", Instant.now(), null, null,
			"info", null, "hello", new ObjectMapper().createObjectNode());

	@BeforeEach
	void setUp() throws Exception {
		PGConnection postgres = mock(PGConnection.class);
		CopyManager manager = mock(CopyManager.class);
		when(connection.unwrap(PGConnection.class)).thenReturn(postgres);
		when(postgres.getCopyAPI()).thenReturn(manager);
		when(manager.copyIn(startsWith("COPY log_record"))).thenReturn(operation);
	}

	@Test
	void terminatesTheBinaryStreamWithTheEndOfDataMarker() throws Exception {
		ByteArrayOutputStream bytes = new ByteArrayOutputStream();
		doAnswer(call -> {
			bytes.write((byte[]) call.getArgument(0), (int) call.getArgument(1), (int) call.getArgument(2));
			return null;
		}).when(operation).writeToCopy(any(byte[].class), anyInt(), anyInt());

		LogRecordCopy.write(connection, List.of(log), new ObjectMapper());

		assertThat(bytes.toByteArray()).endsWith((byte) 0xff, (byte) 0xff);
		verify(operation).endCopy();
		verify(operation, never()).cancelCopy();
	}

	@Test
	void cancelsAnActiveCopyWhenSerializingAttributesFails() throws Exception {
		when(operation.isActive()).thenReturn(true);
		ObjectMapper mapper = mock(ObjectMapper.class);
		IllegalStateException failure = new IllegalStateException("serialization failed");
		when(mapper.writeValueAsBytes(log.attributes())).thenThrow(failure);

		assertThatThrownBy(() -> LogRecordCopy.write(connection, List.of(log), mapper)).isSameAs(failure);

		verify(operation).cancelCopy();
		verify(operation, never()).endCopy();
	}
}
