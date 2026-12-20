package dev.outpost.ingest;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import tools.jackson.databind.ObjectMapper;
import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

class EnvelopeParserTest {

	private final EnvelopeParser parser = new EnvelopeParser(new ObjectMapper());

	@Test
	void readsNewlineDelimitedEventsAcrossBufferBoundariesWithoutSingleByteFileReads() throws Exception {
		String payload = "{\"message\":\"" + "x".repeat(8192) + "\"}";
		String envelope = "{}\n{\"type\":\"event\"}\n" + payload + "\n{\"type\":\"event\",\"length\":2}\n{}";
		var input = new ByteArrayInputStream(envelope.getBytes(StandardCharsets.UTF_8)) {
			@Override
			public int read() {
				throw new AssertionError("single-byte read from spool");
			}
		};
		List<Envelope.Item> items = new ArrayList<>();
		parser.parse(input, items::add);
		assertThat(items).extracting(item -> new String(item.payload(), StandardCharsets.UTF_8))
			.containsExactly(payload, "{}");
	}

	@ParameterizedTest
	@ValueSource(ints = { 0, 1, 1900, 2046, 2047, 2048, 2049, 4096, 8192 })
	void readsEveryItemWholeWhereverItFallsInTheReadBuffer(int size) throws Exception {
		String payload = "p".repeat(size);
		String envelope = "{}\n{\"type\":\"attachment\",\"length\":" + size + "}\n" + payload
				+ "\n{\"type\":\"attachment\"}\n" + payload + "\n{\"type\":\"attachment\",\"length\":" + (EnvelopeParser.MAX_ITEM_BYTES + 1)
				+ "}\n" + "s".repeat(EnvelopeParser.MAX_ITEM_BYTES + 1) + "\n{\"type\":\"event\"}\nlast";
		List<String> items = new ArrayList<>();
		parser.parse(new ByteArrayInputStream(envelope.getBytes(StandardCharsets.UTF_8)),
				item -> items.add(new String(item.payload(), StandardCharsets.UTF_8)));
		assertThat(items).containsExactly(payload, payload, "last");
	}

	@Test
	void rejectsFractionalItemLength() {
		assertMalformedLength("1.5");
	}

	@Test
	void rejectsItemLengthOutsideTheLongRange() {
		assertMalformedLength("9223372036854775808");
	}

	private void assertMalformedLength(String length) {
		String envelope = "{}\n{\"type\":\"event\",\"length\":" + length + "}\n{}";

		assertThatThrownBy(() -> parser.parse(
				new ByteArrayInputStream(envelope.getBytes(StandardCharsets.UTF_8)), item -> {
				}))
			.isInstanceOf(EnvelopeParser.MalformedEnvelopeException.class)
			.hasMessage("item length out of bounds");
	}
}
