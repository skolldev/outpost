package dev.outpost.build.mutation;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;

record Target(String className, SourcePath source, String scope, List<LineRange> lines, List<LineRange> mustKill,
		Origin origin) {

	enum Origin {

		CHANGED, USES_A_CHANGED_MEMBER, NAMED
	}

	static Target wholeClass(String className, SourcePath source, String why, List<LineRange> lines,
			List<LineRange> mustKill, Origin origin) {
		return new Target(className, source, why.isEmpty() ? "whole class" : "whole class: " + why, lines, mustKill,
				origin);
	}

	boolean isWholeClass() {
		return scope.startsWith("whole class");
	}

	boolean reportsChangedLines() {
		return origin != Origin.NAMED;
	}

	Target mergedWith(Target other) {
		Target first = isWholeClass() || !other.isWholeClass() ? this : other;
		Target second = first == this ? other : this;
		List<LineRange> mergedLines = new ArrayList<>(first.lines);
		if (!first.isWholeClass()) {
			mergedLines.addAll(second.lines);
		}
		List<LineRange> mergedMustKill = new ArrayList<>(first.mustKill);
		mergedMustKill.addAll(second.mustKill);
		String mergedScope = first.isWholeClass() ? first.scope : first.scope + "; " + second.scope;
		Origin mergedOrigin = origin == Origin.CHANGED || other.origin == Origin.CHANGED ? Origin.CHANGED : origin;
		return new Target(className, source, mergedScope, inLineOrder(mergedLines), inLineOrder(mergedMustKill),
				mergedOrigin);
	}

	static List<LineRange> inLineOrder(List<LineRange> ranges) {
		return ranges.stream()
			.distinct()
			.sorted(Comparator.comparingInt(LineRange::first).thenComparingInt(LineRange::last))
			.toList();
	}

	String describe() {
		return className + " (" + scope + ")";
	}
}
