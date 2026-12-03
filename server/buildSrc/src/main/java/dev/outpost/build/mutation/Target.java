package dev.outpost.build.mutation;

import java.util.List;

record Target(String className, SourcePath source, String scope, List<LineRange> lines) {

	static Target wholeClass(String className, SourcePath source, String why, List<LineRange> lines) {
		return new Target(className, source, why.isEmpty() ? "whole class" : "whole class: " + why, lines);
	}

	String describe() {
		return className + " (" + scope + ")";
	}
}
