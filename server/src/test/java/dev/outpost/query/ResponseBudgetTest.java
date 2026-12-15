package dev.outpost.query;

import static org.assertj.core.api.Assertions.assertThat;

import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

class ResponseBudgetTest {

	private static final int CAP_IN_ADR_0056 = 20_000;

	private static final int BYTES_AROUND_THE_ROWS = "{\"rows\":[]}".length();

	private final JsonMapper mapper = JsonMapper.builder().build();

	private final ResponseBudget budget = new ResponseBudget(mapper);

	@Test
	void aPageHoldsRowsUpToTheLastByteOfTheBudget() {
		String half = "x".repeat((CAP_IN_ADR_0056 - BYTES_AROUND_THE_ROWS - "\"\",\"\"".length()) / 2);

		assertThat(rowsOn(budget.page(List.of(half, half), 50, ResponseBudgetTest::answer))).hasSize(2);
		assertThat(rowsOn(budget.page(List.of(half, half + "x"), 50, ResponseBudgetTest::answer))).hasSize(1);
	}

	@Test
	void aPageStopsAtItsLimitWhenTheRowsWouldFit() {
		assertThat(rowsOn(budget.page(List.of("a", "b", "c"), 2, ResponseBudgetTest::answer))).containsExactly("a", "b");
	}

	@Test
	void aPageHoldsOneRowEvenWhenThatRowAloneIsOverTheBudget() {
		String tooLong = "x".repeat(CAP_IN_ADR_0056);

		assertThat(rowsOn(budget.page(List.of(tooLong, "b"), 50, ResponseBudgetTest::answer))).containsExactly(tooLong);
	}

	@Test
	void aPageOfNoRowsIsAnswered() {
		assertThat(rowsOn(budget.page(List.of(), 50, ResponseBudgetTest::answer))).isEmpty();
	}

	@Test
	void whatFitsIsWrittenUntouched() {
		String fits = "x".repeat(CAP_IN_ADR_0056 - BYTES_AROUND_THE_ROWS - "\"\"".length());

		assertThat(budget.write(answer(List.of(fits)), Set.of())).hasSize(CAP_IN_ADR_0056).contains(fits);
		assertThat(budget.write(answer(List.of(fits + "x")), Set.of())).contains("…[+");
	}

	@Test
	void theLongestStringsAreCutAndSayHowManyCharactersWentMissing() {
		String longest = "é".repeat(30_000);

		String written = budget.write(Map.of("body", longest, "level", "y".repeat(500)), Set.of());

		assertThat(bytes(written)).isLessThanOrEqualTo(CAP_IN_ADR_0056).isGreaterThan(CAP_IN_ADR_0056 - 100);
		JsonNode cut = mapper.readTree(written);
		assertThat(cut.path("level").asString()).isEqualTo("y".repeat(500));
		String body = cut.path("body").asString();
		int kept = body.lastIndexOf('é') + 1;
		assertThat(body).isEqualTo("é".repeat(kept) + "…[+" + (30_000 - kept) + " chars, not retrievable]");
	}

	@Test
	void aFieldAnotherToolReturnsWholeIsNotCalledIrretrievable() {
		JsonNode cut = mapper.readTree(
				budget.write(Map.of("title", "t".repeat(30_000), "body", "b".repeat(30_000)), Set.of("title")));

		assertThat(cut.path("title").asString()).matches("t+…\\[\\+\\d+ chars]");
		assertThat(cut.path("body").asString()).matches("b+…\\[\\+\\d+ chars, not retrievable]");
	}

	@Test
	void aStringAlreadyCutIsCutAgainCountingEverythingMissing() {
		String cutOnce = ResponseBudget.cut("q".repeat(30_000), 25_000);

		String body = mapper.readTree(budget.write(Map.of("body", cutOnce), Set.of())).path("body").asString();

		int kept = body.lastIndexOf('q') + 1;
		assertThat(body).isEqualTo("q".repeat(kept) + "…[+" + (30_000 - kept) + " chars, not retrievable]");
	}

	@Test
	void whatNoToolReturnsStaysIrretrievableWhenItIsCutAgain() {
		String cutOnce = ResponseBudget.cut("q".repeat(30_000), 25_000);

		assertThat(mapper.readTree(budget.write(Map.of("body", cutOnce), Set.of("body"))).path("body").asString())
			.matches("q+…\\[\\+\\d+ chars, not retrievable]");
	}

	@Test
	void theNextCursorIsNeverCut() {
		Map<String, Object> answer = new LinkedHashMap<>();
		answer.put("title", "t".repeat(30_000));
		answer.put("next_cursor", "c".repeat(3_000));

		JsonNode cut = mapper.readTree(budget.write(answer, Set.of()));

		assertThat(cut.path("next_cursor").asString()).isEqualTo("c".repeat(3_000));
	}

	@Test
	void manyLongNamesOfFieldsAreCutToo() {
		Map<String, Object> attributes = new LinkedHashMap<>();
		for (int i = 0; i < 25; i++) {
			attributes.put(i + "k".repeat(3_000), i);
		}

		String written = budget.write(Map.of("attributes", attributes), Set.of());

		assertThat(bytes(written)).isLessThanOrEqualTo(CAP_IN_ADR_0056);
		assertThat(mapper.readTree(written).path("attributes").size()).isEqualTo(25);
	}

	@Test
	void aStringIsCutOnlyPastItsCapAndNeverInsideACharacter() {
		assertThat(ResponseBudget.cut("abcd", 4)).isEqualTo("abcd");
		assertThat(ResponseBudget.cut("abcde", 4)).isEqualTo("abcd…[+1 chars, not retrievable]");
		assertThat(ResponseBudget.cut("abc😀", 4)).isEqualTo("abc…[+2 chars, not retrievable]");
		assertThat(ResponseBudget.cut("abc", 0)).isEqualTo("…[+3 chars, not retrievable]");
		assertThat(ResponseBudget.cut(null, 4)).isNull();
	}

	@Test
	void theMostThatFitsIsFoundAndTheFewestAnsweredWhenNothingDoes() {
		assertThat(budget.most(0, 90, days -> Collections.nCopies(days, "x".repeat(997)))).isEqualTo(19);
		assertThat(budget.most(1, 90, days -> "x".repeat(30_000))).isEqualTo(1);
		assertThat(budget.most(0, 90, days -> "x")).isEqualTo(90);
	}

	private static Map<String, List<String>> answer(List<String> rows) {
		return Map.of("rows", rows);
	}

	private static List<String> rowsOn(Map<String, List<String>> answer) {
		return answer.get("rows");
	}

	private static int bytes(String text) {
		return text.getBytes(StandardCharsets.UTF_8).length;
	}

}
