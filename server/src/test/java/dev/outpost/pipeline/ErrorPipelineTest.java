package dev.outpost.pipeline;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;

import dev.outpost.ingest.IngestItem;
import dev.outpost.symbolication.Symbolicator;
import java.time.Instant;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ObjectNode;

class ErrorPipelineTest {

	private final ObjectMapper mapper = new ObjectMapper();

	private final ErrorPipeline pipeline = new ErrorPipeline(mapper, mock(Symbolicator.class));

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
		return pipeline.process(new IngestItem.ErrorEvent(1L, Instant.parse("2026-07-27T12:00:00Z"), event, List.of()));
	}
}
