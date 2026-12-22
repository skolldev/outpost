package dev.outpost.pipeline;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

class HeapSizeTest {

	private final ObjectMapper mapper = new ObjectMapper();

	@Test
	void nothingTakesNoHeap() {
		assertThat(HeapSize.of((String) null)).isZero();
		assertThat(HeapSize.of((JsonNode) null)).isZero();
	}

	@Test
	void textTakesItsLengthPlusTheObjectsAroundIt() {
		assertThat(HeapSize.of("x".repeat(1_000))).isEqualTo(1_056);
		assertThat(HeapSize.of(mapper.readTree("\"abcd\""))).isEqualTo(60);
	}

	@Test
	void aTreeTakesFarMoreThanItsJson() {
		String json = "{\"a\":{\"b\":1},\"c\":[true,\"abcd\"]}";

		long bytes = HeapSize.of(mapper.readTree(json));

		long objects = (160 + 48 + 48) + (160 + 48 + 24);
		long array = 160 + (8 + 24) + (8 + 60);
		assertThat(bytes).isEqualTo(objects + array).isGreaterThan(20L * json.length());
	}

}
