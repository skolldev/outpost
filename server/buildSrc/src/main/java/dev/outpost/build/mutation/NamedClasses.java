package dev.outpost.build.mutation;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Stream;

final class NamedClasses {

	private static final List<String> TEST_SUFFIXES = List.of("IntegrationTest", "PerformanceTest", "Tests", "Test");

	private NamedClasses() {
	}

	static List<Target> targets(Path root, String mainSources, List<String> names) throws IOException {
		List<Target> targets = new ArrayList<>();
		for (String name : names) {
			targets.add(wholeClass(sourcePath(root, mainSources, name), "whole class"));
		}
		return targets;
	}

	record PinnedByTests(List<Target> targets, List<String> testsNamedAfterNoClass) {
	}

	static PinnedByTests pinnedBy(Path root, String mainSources, String testSources, List<String> changedTestPaths) {
		Map<String, List<String>> testsBySourcePath = new LinkedHashMap<>();
		List<String> unmatched = new ArrayList<>();
		for (String testPath : changedTestPaths.stream().sorted().toList()) {
			String relative = testPath.substring(testSources.length() + 1);
			String test = relative.substring(relative.lastIndexOf('/') + 1, relative.length() - ".java".length());
			String packagePath = relative.contains("/") ? relative.substring(0, relative.lastIndexOf('/') + 1) : "";
			String sourcePath = TEST_SUFFIXES.stream()
				.filter(test::endsWith)
				.map(suffix -> packagePath + test.substring(0, test.length() - suffix.length()) + ".java")
				.filter(candidate -> Files.isRegularFile(root.resolve(mainSources).resolve(candidate)))
				.findFirst()
				.orElse(null);
			if (sourcePath == null) {
				unmatched.add(test);
			}
			else {
				testsBySourcePath.computeIfAbsent(sourcePath, path -> new ArrayList<>()).add(test);
			}
		}
		List<Target> targets = testsBySourcePath.entrySet()
			.stream()
			.map(entry -> wholeClass(entry.getKey(), "whole class: pinned by " + String.join(", ", entry.getValue())))
			.toList();
		return new PinnedByTests(targets, unmatched);
	}

	private static Target wholeClass(String sourcePath, String scope) {
		String typeName = sourcePath.substring(sourcePath.lastIndexOf('/') + 1, sourcePath.length() - ".java".length());
		return new Target(DiffScope.className(sourcePath, typeName), sourcePath, scope, List.of());
	}

	private static String sourcePath(Path root, String mainSources, String name) throws IOException {
		Path sources = root.resolve(mainSources);
		if (name.contains(".")) {
			String path = name.replace('.', '/') + ".java";
			if (!Files.isRegularFile(sources.resolve(path))) {
				throw new Refused("No class named " + name + " under " + mainSources + ".");
			}
			return path;
		}
		List<String> matches;
		try (Stream<Path> files = Files.walk(sources)) {
			matches = files.filter(file -> file.getFileName().toString().equals(name + ".java"))
				.map(file -> sources.relativize(file).toString().replace('\\', '/'))
				.sorted()
				.toList();
		}
		if (matches.isEmpty()) {
			throw new Refused("No class named " + name + " under " + mainSources + ".");
		}
		if (matches.size() > 1) {
			throw new Refused(name + " names more than one class: " + String.join(", ",
					matches.stream().map(path -> DiffScope.className(path, name)).toList()) + ".");
		}
		return matches.get(0);
	}
}
