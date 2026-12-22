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
import org.junit.jupiter.params.provider.CsvSource;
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

	@ParameterizedTest
	@CsvSource(delimiter = '|', nullValues = "none", value = { "{\"dsn\":\"http://k@h/1\"} | http://k@h/1",
			"{\"trace\":{\"dsn\":\"nested\"},\"list\":[{\"dsn\":\"nested\"}],\"dsn\":\"own\"} | own",
			"{\"trace\":{\"dsn\":\"nested\"}} | none", "{\"dsn\":7} | none", "{\"dsn\":null} | none", "{} | none" })
	void findsTheDsnOfTheEnvelopeHeader(String header, String dsn) throws Exception {
		assertThat(parser.dsn(stream(header + "\n{\"type\":\"event\"}\nnot read"))).isEqualTo(dsn);
	}

	@ParameterizedTest
	@ValueSource(strings = { "", "[]", "{\"dsn\":", "{\"dsn\":\"a\"", "not json" })
	void aHeaderThatIsNoJsonObjectIsMalformedWhenLookingForTheDsn(String header) {
		assertThatThrownBy(() -> parser.dsn(stream(header)))
			.isInstanceOf(EnvelopeParser.MalformedEnvelopeException.class)
			.hasMessageStartingWith("envelope header is not");
	}

	@Test
	void aLongHeaderIsOnlyReadOnceTheKeyIsKnown() throws Exception {
		int most = EnvelopeParser.MAX_HEADER_BYTES_BEFORE_THE_KEY_IS_KNOWN;
		String longest = "{\"dsn\":\"" + "d".repeat(most - 10) + "\"}";
		assertThat(longest).hasSize(most);

		assertThat(parser.dsn(stream(longest + "\n"))).hasSize(most - 10);
		assertThatThrownBy(() -> parser.dsn(stream(longest + " \n")))
			.isInstanceOf(EnvelopeParser.OversizeException.class)
			.hasMessage("envelope header exceeds 16384 bytes");
		assertThat(parser.parse(stream(longest + " \n"), item -> {
		}).path("dsn").asString()).hasSize(most - 10);
	}

	private static ByteArrayInputStream stream(String envelope) {
		return new ByteArrayInputStream(envelope.getBytes(StandardCharsets.UTF_8));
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
