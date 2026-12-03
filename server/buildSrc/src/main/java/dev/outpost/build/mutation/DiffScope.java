package dev.outpost.build.mutation;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.TreeSet;
import java.util.stream.Collectors;

final class DiffScope {

	record Result(List<Target> targets, boolean productionSourcesChanged) {
	}

	private DiffScope() {
	}

	static Result targets(Git git, Path root, String mergeBase) throws Exception {
		String sources = MutateDiff.MAIN_SOURCES;
		Set<String> added = new TreeSet<>(javaFiles(git.lines("diff", "--name-only", "--diff-filter=A", mergeBase, "--", sources)));
		added.addAll(javaFiles(git.lines("ls-files", "--others", "--exclude-standard", "--", sources)));
		List<String> renamed = javaFiles(git.lines("diff", "--name-only", "--diff-filter=R", mergeBase, "--", sources));
		Set<String> changed = new TreeSet<>(added);
		changed.addAll(renamed);
		changed.addAll(javaFiles(git.lines("diff", "--name-only", "--diff-filter=M", mergeBase, "--", sources)));

		List<Target> targets = new ArrayList<>();
		for (String path : changed) {
			SourcePath source = SourcePath.under(sources, path);
			List<SourceOutline.Type> types = SourceOutline.topLevelTypes(source.fileName(),
					Files.readString(root.resolve(path)));
			if (added.contains(path) || renamed.contains(path)) {
				String why = added.contains(path) ? "new file" : "renamed file";
				types.forEach(type -> targets
					.add(Target.wholeClass(source.className(type.name()), source, why, List.of(type.lines()))));
				continue;
			}
			List<SourceOutline.Type> typesBefore = SourceOutline.topLevelTypes(source.fileName(),
					git.run("show", mergeBase + ":" + path));
			DiffHunks.NonBlankLines changedLines = DiffHunks
				.nonBlankLines(git.run("diff", "-U0", "--no-color", mergeBase, "--", path));
			for (SourceOutline.Type type : types) {
				Optional<SourceOutline.Type> before = typesBefore.stream()
					.filter(candidate -> candidate.name().equals(type.name()))
					.findFirst();
				touched(type, before, changedLines, source).ifPresent(targets::add);
			}
		}
		return new Result(targets, !changed.isEmpty());
	}

	static List<String> javaFiles(List<String> paths) {
		return paths.stream().filter(path -> path.endsWith(".java")).toList();
	}

	private static Optional<Target> touched(SourceOutline.Type type, Optional<SourceOutline.Type> before,
			DiffHunks.NonBlankLines changedLines, SourcePath source) {
		Set<SourceOutline.Method> methods = new LinkedHashSet<>();
		List<String> outsideAMethod = new ArrayList<>();
		for (int line : changedLines.addedInTheNewSource()) {
			if (type.lines().contains(line)) {
				type.methodAt(line)
					.ifPresentOrElse(methods::add, () -> outsideAMethod.add("line " + line + " is outside a method"));
			}
		}
		for (int line : changedLines.removedFromTheOldSource()) {
			if (before.isEmpty() || !before.get().lines().contains(line)) {
				continue;
			}
			Optional<SourceOutline.Method> removedFrom = before.get().methodAt(line);
			if (removedFrom.isEmpty()) {
				outsideAMethod.add("a line outside a method was removed");
				continue;
			}
			List<SourceOutline.Method> stillThere = type.methodsNamed(removedFrom.get().name());
			if (stillThere.isEmpty()) {
				outsideAMethod.add(removedFrom.get().name() + " was removed");
			}
			methods.addAll(stillThere);
		}
		String className = source.className(type.name());
		if (!outsideAMethod.isEmpty()) {
			return Optional.of(Target.wholeClass(className, source, outsideAMethod.get(0), List.of(type.lines())));
		}
		if (methods.isEmpty()) {
			return Optional.empty();
		}
		List<SourceOutline.Method> inSourceOrder = type.methods().stream().filter(methods::contains).toList();
		String names = inSourceOrder.stream().map(SourceOutline.Method::name).distinct().collect(Collectors.joining(", "));
		return Optional
			.of(new Target(className, source, names, inSourceOrder.stream().map(SourceOutline.Method::lines).toList()));
	}
}
