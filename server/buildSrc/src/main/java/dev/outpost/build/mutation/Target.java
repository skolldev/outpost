package dev.outpost.build.mutation;

import java.util.List;

record Target(String className, String sourcePath, String scope, List<Span> ranges) {

	String packagePath() {
		int slash = sourcePath.lastIndexOf('/');
		return slash < 0 ? "" : sourcePath.substring(0, slash);
	}

	String describe() {
		return className + " (" + scope + ")";
	}
}
