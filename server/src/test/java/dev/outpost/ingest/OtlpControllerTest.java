package dev.outpost.ingest;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

class OtlpControllerTest {

	private static final String KEY = "0123456789abcdef0123456789abcdef";

	private final EnvelopeSpool spool = mock(EnvelopeSpool.class);
	private final IngestAuthenticator authenticator = mock(IngestAuthenticator.class);
	private final IngestQueue queue = mock(IngestQueue.class);
	private final SpoolFile spooled = new SpoolFile(Path.of("unreadable.spool"), true);

	private MockMvc mvc;

	@BeforeEach
	void setUp() throws IOException {
		when(authenticator.isValidKey(7, KEY)).thenReturn(true);
		when(spool.write(any())).thenReturn(spooled);
		when(spool.open(spooled)).thenThrow(new IOException("disk read failed"));
		mvc = MockMvcBuilders
			.standaloneSetup(new OtlpController(spool, authenticator, queue, new IngestMetrics(new SimpleMeterRegistry())))
			.build();
	}

	@Test
	void aSpooledBodyThatCannotBeReadBackIsAServerErrorInTheRequestsEncoding() throws Exception {
		mvc.perform(post("/api/7/integration/otlp/v1/traces").contentType("application/json")
			.header("Content-Encoding", "gzip")
			.header("Authorization", "Bearer " + KEY)
			.content(new byte[] { 0x1f, (byte) 0x8b }))
			.andExpect(status().isInternalServerError())
			.andExpect(content().json("{\"message\":\"unable to read spooled request body\"}"));

		verify(spool).delete(spooled);
	}

	@Test
	void aSpooledProtobufBodyThatCannotBeReadBackIsAServerErrorAsAProtobufStatus() throws Exception {
		mvc.perform(post("/api/7/integration/otlp/v1/logs").contentType("application/x-protobuf")
			.header("Content-Encoding", "gzip")
			.header("Authorization", "Bearer " + KEY)
			.content(new byte[] { 0x1f, (byte) 0x8b }))
			.andExpect(status().isInternalServerError())
			.andExpect(content().contentType("application/x-protobuf"))
			.andExpect(content().bytes(protobufStatus("unable to read spooled request body")));
	}

	private static byte[] protobufStatus(String message) {
		byte[] text = message.getBytes(StandardCharsets.UTF_8);
		byte[] status = new byte[text.length + 2];
		status[0] = (2 << 3) | 2;
		status[1] = (byte) text.length;
		System.arraycopy(text, 0, status, 2, text.length);
		return status;
	}
}
