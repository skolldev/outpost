package dev.outpost.build.mutation;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.TreeSet;
import java.util.stream.Collectors;

final class DiffScope {

	private DiffScope() {
	}

	record Result(List<Target> targets, boolean productionSourcesChanged) {
	}

	static Result targets(Git git, Path root, String mainSources, String mergeBase) throws Exception {
		Set<String> added = new TreeSet<>(javaFiles(git.lines("diff", "--name-only", "--diff-filter=A", mergeBase, "--", mainSources)));
		added.addAll(javaFiles(git.lines("ls-files", "--others", "--exclude-standard", "--", mainSources)));
		Set<String> changed = new TreeSet<>(added);
		changed.addAll(javaFiles(git.lines("diff", "--name-only", "--diff-filter=MR", mergeBase, "--", mainSources)));

		List<Target> targets = new ArrayList<>();
		for (String path : changed) {
			String sourcePath = path.substring(mainSources.length() + 1);
			String source = Files.readString(root.resolve(path));
			List<Span> touches = added.contains(path) ? List.of()
					: DiffHunks.touches(git.run("diff", "-U0", "--no-color", mergeBase, "--", path));
			for (SourceOutline.Type type : SourceOutline.topLevelTypes(fileName(path), source)) {
				String className = className(sourcePath, type.name());
				if (added.contains(path)) {
					targets.add(new Target(className, sourcePath, "whole class: new file", List.of(type.span())));
				}
				else {
					touched(type, touches, className, sourcePath).ifPresent(targets::add);
				}
			}
		}
		return new Result(targets, !changed.isEmpty());
	}

	private static Optional<Target> touched(SourceOutline.Type type, List<Span> touches, String className,
			String sourcePath) {
		Map<String, Span> methods = new LinkedHashMap<>();
		for (Span touch : touches) {
			if (!type.span().contains(touch)) {
				continue;
			}
			List<SourceOutline.Method> enclosing = type.methods()
				.stream()
				.filter(method -> method.span().contains(touch))
				.toList();
			if (enclosing.isEmpty()) {
				String where = touch.first() == touch.last() ? "line " + touch.first() + " is outside a method"
						: "lines were removed after line " + touch.first() + ", outside a method";
				return Optional.of(new Target(className, sourcePath, "whole class: " + where, List.of(type.span())));
			}
			enclosing.forEach(method -> methods.putIfAbsent(method.name() + method.span(), method.span()));
		}
		if (methods.isEmpty()) {
			return Optional.empty();
		}
		List<SourceOutline.Method> inSourceOrder = type.methods()
			.stream()
			.filter(method -> methods.containsKey(method.name() + method.span()))
			.toList();
		String names = inSourceOrder.stream().map(SourceOutline.Method::name).distinct().collect(Collectors.joining(", "));
		return Optional.of(new Target(className, sourcePath, names,
				inSourceOrder.stream().map(SourceOutline.Method::span).toList()));
	}

	static String className(String sourcePath, String typeName) {
		int slash = sourcePath.lastIndexOf('/');
		return slash < 0 ? typeName : sourcePath.substring(0, slash).replace('/', '.') + "." + typeName;
	}

	static List<String> javaFiles(List<String> paths) {
		return paths.stream().filter(path -> path.endsWith(".java")).toList();
	}

	private static String fileName(String path) {
		return path.substring(path.lastIndexOf('/') + 1);
	}
}
