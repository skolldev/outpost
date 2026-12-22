package dev.outpost.pipeline;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import dev.outpost.ingest.IngestItem;
import dev.outpost.symbolication.Symbolicator;
import java.time.Instant;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ObjectNode;

class ErrorPipelineTest {

	private static final Instant NOW = Instant.parse("2026-12-22T12:00:00Z");

	private final ObjectMapper mapper = new ObjectMapper();

	private final Symbolicator symbolicator = mock(Symbolicator.class);

	private final ErrorPipeline pipeline = new ErrorPipeline(mapper, symbolicator);

	@Test
	void theStoredDataIsTheSymbolicatedEventWithItsAttachments() {
		JsonNode event = mapper.readTree("{\"level\":\"error\",\"extra\":{\"order\":7}}");
		when(symbolicator.symbolicate(any(), anyLong())).thenAnswer(invocation -> {
			invocation.<ObjectNode>getArgument(0).put("symbolicated", true);
			return Symbolicator.STATUS_SYMBOLICATED;
		});
		IngestItem.Attachment attachment = new IngestItem.Attachment("log.txt", "text/plain", new byte[] { 1, 2, 3 });

		ProcessedEvent processed = pipeline
			.process(new IngestItem.ErrorEvent(1, NOW, event, List.of(attachment)));

		assertThat(mapper.readTree(processed.data())).isEqualTo(mapper.readTree("""
				{"level":"error","extra":{"order":7},"symbolicated":true,"_outpost_attachments":[
				{"filename":"log.txt","content_type":"text/plain","size":3,"data":"AQID"}]}"""));
	}

	@ParameterizedTest
	@ValueSource(strings = { "", " ", "\t" })
	void aBlankReleaseIsNoRelease(String release) {
		assertThat(process(release).release()).isNull();
	}

	@Test
	void aNamedReleaseIsKeptAsSent() {
		assertThat(process("shop@1.0.0").release()).isEqualTo("shop@1.0.0");
	}

	private ProcessedEvent process(String release) {
		ObjectNode event = mapper.createObjectNode().put("message", "boom").put("release", release);
		return pipeline.process(new IngestItem.ErrorEvent(1L, NOW, event, List.of()));
	}
}
