package dev.outpost.query;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.Base64;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

class PageCursorTest {

	private static final String ANOTHER_QUERY = "This cursor belongs to a different query. Pass next_cursor with the same "
			+ "other inputs, or omit cursor for the first page.";

	private static final ToolDeclaration ISSUES = declaration("list_issues");

	private static final ToolDeclaration LOGS = declaration("list_log_records");

	@Test
	void theNextPageStartsFromThePositionAndTheTimeTheFirstPageWasRead() {
		Instant before = Instant.now();
		PageCursor first = open(ISSUES, Map.of());
		assertThat(first.position()).isNull();
		assertThat(first.isFirstPage()).isTrue();
		assertThat(first.firstReadAt()).isBetween(before, Instant.now());

		PageCursor second = open(ISSUES, Map.of("cursor", first.after("a|b")));
		assertThat(second.position()).isEqualTo("a|b");
		assertThat(second.isFirstPage()).isFalse();
		assertThat(second.firstReadAt()).isEqualTo(first.firstReadAt());

		PageCursor third = open(ISSUES, Map.of("cursor", second.after("c")));
		assertThat(third.position()).isEqualTo("c");
		assertThat(third.firstReadAt()).isEqualTo(first.firstReadAt());
	}

	@Test
	void theLimitMayChangeBetweenPagesAndADefaultMayBeSpelledOut() {
		String cursor = open(ISSUES, Map.of("project_slugs", List.of("a", "b"))).after("p");

		assertThat(open(ISSUES, Map.of("project_slugs", List.of("b", "a"), "sort", "last_seen", "limit", 5, "cursor",
				cursor))
			.position()).isEqualTo("p");
	}

	@Test
	void anotherSortOrFilterIsRefused() {
		String cursor = open(ISSUES, Map.of("project_slugs", "shop")).after("p");

		for (Map<String, Object> other : List.<Map<String, Object>>of(Map.of(), Map.of("project_slugs", "billing"),
				Map.of("project_slugs", "shop", "sort", "first_seen"),
				Map.of("project_slugs", List.of("shop", "billing")))) {
			Map<String, Object> arguments = new HashMap<>(other);
			arguments.put("cursor", cursor);
			assertThatThrownBy(() -> open(ISSUES, arguments)).as("%s", other)
				.isInstanceOf(RefusedInputException.class)
				.hasMessage(ANOTHER_QUERY);
		}
	}

	@Test
	void aCursorFromAnotherToolIsRefusedByName() {
		String cursor = open(ISSUES, Map.of()).after("p");

		assertThatThrownBy(() -> open(LOGS, Map.of("cursor", cursor))).isInstanceOf(RefusedInputException.class)
			.hasMessage("cursor is not a next_cursor from list_log_records; omit it for the first page.");
	}

	@Test
	void aCursorNoToolReturnedIsRefusedWithoutALibrarysWords() {
		String cursor = open(ISSUES, Map.of()).after("p");
		for (String garbage : List.of("%%%", "x", "übersicht", encoded("nope"), encoded("a|b|c|d"),
				cursor.substring(0, cursor.length() / 2), cursor.substring(4))) {
			assertThatThrownBy(() -> open(ISSUES, Map.of("cursor", garbage))).as(garbage)
				.isInstanceOf(RefusedInputException.class)
				.hasMessage("cursor is not a next_cursor from list_issues; omit it for the first page.");
		}
	}

	@Test
	void aPositionTheStatementCannotReadIsRefused() {
		PageCursor cursor = open(ISSUES, Map.of());

		assertThatThrownBy(() -> cursor.reading(() -> KeysetPage
			.of(KeysetPage.KeyColumn.longs("event_count"), KeysetPage.KeyColumn.longs("id"), 2)
			.build("garbage"))).isInstanceOf(RefusedInputException.class)
			.hasMessage("cursor is not a next_cursor from list_issues; omit it for the first page.");
	}

	@Test
	void aPositionNamingSomethingVeryLongStillMakesAShortCursor() {
		String position = "x".repeat(30_000);

		String cursor = open(ISSUES, Map.of()).after(position);

		assertThat(cursor).hasSizeLessThan(500);
		assertThat(open(ISSUES, Map.of("cursor", cursor)).position()).isEqualTo(position);
	}

	private static PageCursor open(ToolDeclaration declaration, Map<String, Object> arguments) {
		return PageCursor.open(declaration, declaration.read(arguments));
	}

	private static ToolDeclaration declaration(String name) {
		return ToolDeclaration.of(name, "", ToolInput.texts("project_slugs", ""),
				ToolInput.oneOf("sort", List.of("last_seen", "first_seen"), "").withDefault("last_seen"),
				ToolInput.between("limit", 1, 50, "").withDefault(25), PageCursor.INPUT);
	}

	private static String encoded(String text) {
		return Base64.getUrlEncoder().withoutPadding().encodeToString(text.getBytes(StandardCharsets.UTF_8));
	}

}
