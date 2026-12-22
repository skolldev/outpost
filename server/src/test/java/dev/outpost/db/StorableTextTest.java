package dev.outpost.db;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

class StorableTextTest {

	private final ObjectMapper mapper = new ObjectMapper();

	@Test
	void aNulInTextBecomesTheReplacementCharacter() {
		assertThat(StorableText.withoutNul("\0a\0b")).isEqualTo("\uFFFDa\uFFFDb");
	}

	@ParameterizedTest
	@CsvSource(delimiter = '|', quoteCharacter = '`', value = {
			"\"a\\u0000b\" | \"a\\uFFFDb\"",
			"{\"k\\u0000\":1,\"z\":null} | {\"k\\uFFFD\":1,\"z\":null}",
			"{\"only\":\"x\\u0000\"} | {\"only\":\"x\\uFFFD\"}",
			"[true,2.5,[\"\\u0000\"]] | [true,2.5,[\"\\uFFFD\"]]",
			"{\"a\":\"kept\",\"b\":[{\"c\":\"x\\u0000\"}]} | {\"a\":\"kept\",\"b\":[{\"c\":\"x\\uFFFD\"}]}" })
	void aNulAnywhereInATreeIsReplacedAndTheRestIsKept(String received, String storable) {
		assertThat(StorableText.withoutNul(mapper.readTree(received))).isEqualTo(mapper.readTree(storable));
	}

	@Test
	void theReceivedTreeIsNotChanged() {
		JsonNode received = mapper.readTree("{\"a\":[\"\\u0000\"]}");

		StorableText.withoutNul(received);

		assertThat(received).isEqualTo(mapper.readTree("{\"a\":[\"\\u0000\"]}"));
	}

	@ParameterizedTest
	@ValueSource(strings = { "null", "7", "\"text\"", "{\"a\":[\"b\",{\"c\":false}]}", "\"\\\\u0000\"" })
	void aTreeWithoutNulIsReturnedAsItIs(String received) {
		JsonNode node = mapper.readTree(received);

		assertThat(StorableText.withoutNul(node)).isSameAs(node);
	}

}
