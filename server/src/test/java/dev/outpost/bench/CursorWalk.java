package dev.outpost.bench;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;

record CursorWalk(String cursor, int depth, boolean pageIsFull) {

	record Page(List<String> ids, String nextCursor) {
	}

	@FunctionalInterface
	interface Pages {

		Page at(String cursor) throws Exception;

	}

	static CursorWalk to(int target, Pages pages) throws Exception {
		String cursor = null;
		String openedBy = null;
		List<String> previousIds = List.of();
		int depth = 0;
		boolean pageIsFull = false;

		while (depth < target) {
			Page page = pages.at(cursor);
			openedBy = cursor;
			depth++;

			PageWalk overlap = PageWalk.inspect(previousIds, page.ids());
			assertThat(overlap.advanced()).as("page %d of the walk: %s", depth, overlap.describe()).isTrue();

			pageIsFull = page.nextCursor() != null;
			if (page.nextCursor() == null) {
				break;
			}
			cursor = page.nextCursor();
			previousIds = page.ids();
		}

		assertThat(depth).as("pages available — a deep-pagination scenario needs somewhere to go")
			.isGreaterThanOrEqualTo(2);
		return new CursorWalk(openedBy, depth, pageIsFull);
	}

}
