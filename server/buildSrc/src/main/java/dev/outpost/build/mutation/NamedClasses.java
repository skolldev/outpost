package dev.outpost.build.mutation;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.stream.Stream;

final class NamedClasses {

	private static final List<String> TEST_SUFFIXES = List.of("IntegrationTest", "PerformanceTest", "Tests", "Test");

	record PinnedByTests(List<Target> targets, List<String> testsNamedAfterNoClass) {
	}

	private NamedClasses() {
	}

	static List<Target> targets(Path root, List<String> names) throws IOException {
		List<Target> targets = new ArrayList<>();
		for (String name : names) {
			targets.add(wholeClass(named(root.resolve(MutateDiff.MAIN_SOURCES), name), ""));
		}
		return targets;
	}

	static PinnedByTests pinnedBy(Path root, List<String> changedTestPaths) {
		Map<SourcePath, List<String>> testsByPinnedSource = new LinkedHashMap<>();
		List<String> namedAfterNoClass = new ArrayList<>();
		for (String testPath : changedTestPaths.stream().sorted().toList()) {
			SourcePath test = SourcePath.under(MutateDiff.TEST_SOURCES, testPath);
			String testName = test.typeNamedAfterFile();
			Optional<SourcePath> pinned = TEST_SUFFIXES.stream()
				.filter(testName::endsWith)
				.map(suffix -> test.sibling(testName.substring(0, testName.length() - suffix.length())))
				.filter(candidate -> Files.isRegularFile(root.resolve(MutateDiff.MAIN_SOURCES).resolve(candidate.path())))
				.findFirst();
			pinned.ifPresentOrElse(
					source -> testsByPinnedSource.computeIfAbsent(source, key -> new ArrayList<>()).add(testName),
					() -> namedAfterNoClass.add(testName));
		}
		List<Target> targets = testsByPinnedSource.entrySet()
			.stream()
			.map(entry -> wholeClass(entry.getKey(), "pinned by " + String.join(", ", entry.getValue())))
			.toList();
		return new PinnedByTests(targets, namedAfterNoClass);
	}

	private static Target wholeClass(SourcePath source, String why) {
		return Target.wholeClass(source.className(source.typeNamedAfterFile()), source, why, List.of(), List.of(),
				Target.Origin.NAMED);
	}

	private static SourcePath named(Path sources, String name) throws IOException {
		if (name.contains(".")) {
			SourcePath source = new SourcePath(name.replace('.', '/') + ".java");
			if (!Files.isRegularFile(sources.resolve(source.path()))) {
				throw new Refused("No class named " + name + " under " + MutateDiff.MAIN_SOURCES + ".");
			}
			return source;
		}
		List<SourcePath> matches;
		try (Stream<Path> files = Files.walk(sources)) {
			matches = files.filter(file -> file.getFileName().toString().equals(name + ".java"))
				.map(file -> sources.relativize(file).toString().replace('\\', '/'))
				.sorted()
				.map(SourcePath::new)
				.toList();
		}
		if (matches.isEmpty()) {
			throw new Refused("No class named " + name + " under " + MutateDiff.MAIN_SOURCES + ".");
		}
		if (matches.size() > 1) {
			throw new Refused(name + " names more than one class: "
					+ String.join(", ", matches.stream().map(match -> match.className(name)).toList()) + ".");
		}
		return matches.get(0);
	}
}
