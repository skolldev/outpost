package dev.outpost.bench;

import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

record PageWalk(Set<String> repeatedWithinPage, Set<String> sharedWithPreviousPage) {

	static PageWalk inspect(List<String> previousIds, List<String> ids) {
		Set<String> distinct = new LinkedHashSet<>();
		Set<String> repeated = new LinkedHashSet<>();
		for (String id : ids) {
			if (!distinct.add(id)) {
				repeated.add(id);
			}
		}
		Set<String> shared = new LinkedHashSet<>(distinct);
		shared.retainAll(previousIds);
		return new PageWalk(repeated, shared);
	}

	boolean advanced() {
		return repeatedWithinPage.isEmpty() && sharedWithPreviousPage.isEmpty();
	}

	String describe() {
		if (!repeatedWithinPage.isEmpty()) {
			return "the page repeats row ids " + repeatedWithinPage;
		}
		return "the page shares row ids " + sharedWithPreviousPage
				+ " with the one before it, so the cursor is not advancing and every "
				+ "'deep page' measurement is really page 1";
	}

}
