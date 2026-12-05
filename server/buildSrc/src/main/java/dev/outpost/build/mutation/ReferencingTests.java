package dev.outpost.build.mutation;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.regex.Pattern;
import java.util.stream.Stream;

final class ReferencingTests {

	private record ChangedClass(String qualifiedName, String simpleName, Pattern imported, Pattern named) {

		static ChangedClass of(String qualifiedName) {
			String simpleName = qualifiedName.substring(qualifiedName.lastIndexOf('.') + 1);
			return new ChangedClass(qualifiedName, simpleName,
					Pattern.compile("(?m)^\\s*import\\s+(static\\s+)?" + Pattern.quote(qualifiedName) + "(\\.[\\w*]+)*\\s*;"),
					Pattern.compile("\\b" + Pattern.quote(simpleName) + "\\b"));
		}

		Optional<String> reachedFrom(String testSource) {
			if (imported.matcher(testSource).find()) {
				return Optional.of("imports " + qualifiedName);
			}
			return named.matcher(testSource).find() ? Optional.of("names " + simpleName) : Optional.empty();
		}
	}

	private ReferencingTests() {
	}

	static Map<String, String> find(Path root, List<Target> targets, Collection<String> alreadyRunning)
			throws IOException {
		List<ChangedClass> changed = targets.stream()
			.filter(target -> target.origin() == Target.Origin.CHANGED)
			.map(Target::className)
			.distinct()
			.map(ChangedClass::of)
			.toList();
		Path tests = root.resolve(MutateDiff.TEST_SOURCES);
		Map<String, String> added = new LinkedHashMap<>();
		if (changed.isEmpty() || !Files.isDirectory(tests)) {
			return added;
		}
		List<Path> files;
		try (Stream<Path> walk = Files.walk(tests)) {
			files = walk.filter(file -> {
				String name = file.getFileName().toString();
				return name.endsWith("Test.java") || name.endsWith("Tests.java");
			}).toList();
		}
		List<Map.Entry<String, String>> found = new ArrayList<>();
		for (Path file : files) {
			SourcePath test = new SourcePath(tests.relativize(file).toString().replace('\\', '/'));
			String testClass = test.className(test.typeNamedAfterFile());
			if (alreadyRunning.contains(testClass)) {
				continue;
			}
			String source = Files.readString(file);
			changed.stream()
				.map(changedClass -> changedClass.reachedFrom(source))
				.flatMap(Optional::stream)
				.findFirst()
				.ifPresent(why -> found.add(Map.entry(testClass, why)));
		}
		found.stream().sorted(Map.Entry.comparingByKey()).forEach(entry -> added.put(entry.getKey(), entry.getValue()));
		return added;
	}
}
