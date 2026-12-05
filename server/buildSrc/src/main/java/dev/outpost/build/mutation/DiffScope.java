package dev.outpost.build.mutation;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import java.util.stream.Stream;

final class DiffScope {

	record Result(List<Target> targets, boolean productionSourcesChanged) {
	}

	private record ChangedMember(String packageName, List<String> ownerChain, String name, SourcePath declaredIn) {

		String ownerQualifiedName() {
			return (packageName.isEmpty() ? "" : packageName + ".") + String.join(".", ownerChain);
		}

		String describe() {
			return String.join(".", ownerChain) + "." + name;
		}
	}

	private DiffScope() {
	}

	static Result targets(Git git, Path root, String mergeBase) throws Exception {
		String sources = MutateDiff.MAIN_SOURCES;
		Set<String> added = new TreeSet<>(javaFiles(git.lines("diff", "--name-only", "--diff-filter=A", mergeBase, "--", sources)));
		added.addAll(javaFiles(git.lines("ls-files", "--others", "--exclude-standard", "--", sources)));
		Map<String, String> renamedFrom = new TreeMap<>();
		for (String line : git.lines("diff", "--name-status", "-M", "--diff-filter=R", mergeBase, "--", sources)) {
			String[] parts = line.split("\t");
			if (parts.length == 3 && parts[2].endsWith(".java")) {
				renamedFrom.put(parts[2], parts[1]);
			}
		}
		Set<String> changed = new TreeSet<>(added);
		changed.addAll(renamedFrom.keySet());
		changed.addAll(javaFiles(git.lines("diff", "--name-only", "--diff-filter=M", mergeBase, "--", sources)));

		List<Target> targets = new ArrayList<>();
		List<ChangedMember> changedMembers = new ArrayList<>();
		for (String path : changed) {
			SourcePath source = SourcePath.under(sources, path);
			SourceOutline.File now = SourceOutline.parse(source.fileName(), Files.readString(root.resolve(path)));
			if (added.contains(path)) {
				now.types()
					.forEach(type -> targets.add(Target.wholeClass(source.className(type.name()), source, "new file",
							List.of(type.lines()), List.of(type.lines()), Target.Origin.CHANGED)));
				continue;
			}
			if (renamedFrom.containsKey(path)) {
				List<Integer> addedLines = DiffHunks
					.nonBlankLines(git.run("diff", "-U0", "--no-color", "-M", mergeBase, "--", renamedFrom.get(path), path))
					.addedInTheNewSource();
				for (SourceOutline.Type type : now.types()) {
					List<LineRange> mustKill = addedLines.stream()
						.filter(type.lines()::contains)
						.map(line -> new LineRange(line, line))
						.toList();
					targets.add(Target.wholeClass(source.className(type.name()), source, "renamed file",
							List.of(type.lines()), mustKill, Target.Origin.CHANGED));
				}
				continue;
			}
			List<SourceOutline.Type> typesBefore = SourceOutline.topLevelTypes(source.fileName(),
					git.run("show", mergeBase + ":" + path));
			DiffHunks.NonBlankLines changedLines = DiffHunks
				.nonBlankLines(git.run("diff", "-U0", "--no-color", mergeBase, "--", path));
			for (SourceOutline.Type type : now.types()) {
				Optional<SourceOutline.Type> before = typesBefore.stream()
					.filter(candidate -> candidate.name().equals(type.name()))
					.findFirst();
				TypeChange change = new TypeChange(type, before, source);
				changedLines.addedInTheNewSource().forEach(change::added);
				changedLines.removedFromTheOldSource().forEach(change::removed);
				change.target().ifPresent(targets::add);
				for (String name : change.changedMembers) {
					type.membersNamed(name)
						.stream()
						.filter(SourceOutline.Member::isStatic)
						.map(member -> new ChangedMember(now.packageName(), ownerChain(type, member), name, source))
						.distinct()
						.forEach(changedMembers::add);
				}
			}
		}
		targets.addAll(usersElsewhere(root, changedMembers));
		return new Result(merged(targets), !changed.isEmpty());
	}

	static List<String> javaFiles(List<String> paths) {
		return paths.stream().filter(path -> path.endsWith(".java")).toList();
	}

	private static List<String> ownerChain(SourceOutline.Type type, SourceOutline.Member member) {
		List<String> chain = new ArrayList<>(List.of(type.name()));
		if (!member.owner().isEmpty()) {
			chain.addAll(List.of(member.owner().substring(0, member.owner().length() - 1).split("\\.")));
		}
		return chain;
	}

	private static List<Target> merged(List<Target> targets) {
		Map<String, Target> byClass = new LinkedHashMap<>();
		for (Target target : targets) {
			byClass.merge(target.className(), target, Target::mergedWith);
		}
		return List.copyOf(byClass.values());
	}

	private static List<Target> usersElsewhere(Path root, List<ChangedMember> members) throws IOException {
		if (members.isEmpty()) {
			return List.of();
		}
		Path sources = root.resolve(MutateDiff.MAIN_SOURCES);
		List<Path> files;
		try (Stream<Path> walk = Files.walk(sources)) {
			files = walk.filter(file -> file.getFileName().toString().endsWith(".java")).sorted().toList();
		}
		List<Target> targets = new ArrayList<>();
		for (Path file : files) {
			SourcePath source = new SourcePath(sources.relativize(file).toString().replace('\\', '/'));
			String text = Files.readString(file);
			List<ChangedMember> named = members.stream()
				.filter(member -> !member.declaredIn().equals(source))
				.filter(member -> Pattern.compile("\\b" + Pattern.quote(member.name()) + "\\b").matcher(text).find())
				.toList();
			if (named.isEmpty()) {
				continue;
			}
			SourceOutline.File outline = SourceOutline.parse(source.fileName(), text);
			for (ChangedMember member : named) {
				Set<String> spellings = spellingsVisibleIn(outline, member);
				for (SourceOutline.Type type : outline.types()) {
					List<SourceOutline.Method> users = new ArrayList<>();
					List<LineRange> mustKill = new ArrayList<>();
					for (SourceOutline.Method method : type.methods()) {
						List<Integer> lines = method.references()
							.stream()
							.filter(reference -> spellings.contains(reference.text()))
							.map(SourceOutline.Reference::line)
							.toList();
						if (!lines.isEmpty()) {
							users.add(method);
							lines.forEach(line -> mustKill.add(new LineRange(line, line)));
						}
					}
					if (!users.isEmpty()) {
						targets.add(new Target(source.className(type.name()), source,
								"users of " + member.describe() + ": " + names(users),
								Target.inLineOrder(users.stream().map(SourceOutline.Method::lines).toList()),
								Target.inLineOrder(mustKill), Target.Origin.USES_A_CHANGED_MEMBER));
					}
				}
			}
		}
		return targets;
	}

	private static Set<String> spellingsVisibleIn(SourceOutline.File file, ChangedMember member) {
		Set<String> spellings = new HashSet<>();
		String owner = member.ownerQualifiedName();
		spellings.add(owner + "." + member.name());
		String enclosing = member.packageName();
		List<String> chain = member.ownerChain();
		for (int i = 0; i < chain.size(); i++) {
			String head = (enclosing.isEmpty() ? "" : enclosing + ".") + chain.get(i);
			boolean visible = file.sees(head) || (i == 0 && file.packageName().equals(member.packageName()));
			if (visible) {
				spellings.add(String.join(".", chain.subList(i, chain.size())) + "." + member.name());
			}
			enclosing = head;
		}
		boolean staticallyImported = file.imports()
			.stream()
			.filter(SourceOutline.Import::isStatic)
			.anyMatch(candidate -> candidate.name().equals(owner + "." + member.name())
					|| candidate.name().equals(owner + ".*"));
		if (staticallyImported) {
			spellings.add(member.name());
		}
		return spellings;
	}

	private static String names(List<SourceOutline.Method> methods) {
		return methods.stream().map(SourceOutline.Method::name).distinct().collect(Collectors.joining(", "));
	}

	private static final class TypeChange {

		private final SourceOutline.Type type;

		private final Optional<SourceOutline.Type> before;

		private final SourcePath source;

		private final Set<SourceOutline.Method> touched = new LinkedHashSet<>();

		private final Set<SourceOutline.Method> withAddedLines = new HashSet<>();

		private final Set<String> changedMembers = new LinkedHashSet<>();

		private final List<String> widenedBecause = new ArrayList<>();

		private final List<LineRange> mustKill = new ArrayList<>();

		TypeChange(SourceOutline.Type type, Optional<SourceOutline.Type> before, SourcePath source) {
			this.type = type;
			this.before = before;
			this.source = source;
		}

		void added(int line) {
			if (!type.lines().contains(line)) {
				return;
			}
			mustKill.add(new LineRange(line, line));
			Optional<SourceOutline.Member> member = type.memberAt(line);
			Optional<SourceOutline.Method> method = type.methodAt(line);
			if (member.isPresent() && member.get().isRecordComponent()) {
				widenedBecause.add("line " + line + " declares a record component");
			}
			else if (method.isPresent()) {
				touched.add(method.get());
				withAddedLines.add(method.get());
			}
			else if (member.isPresent()) {
				changedMembers.add(member.get().name());
			}
			else {
				widenedBecause.add("line " + line + " is outside a method or field");
			}
		}

		void removed(int line) {
			if (before.isEmpty() || !before.get().lines().contains(line)) {
				return;
			}
			Optional<SourceOutline.Member> member = before.get().memberAt(line);
			Optional<SourceOutline.Method> removedFrom = before.get().methodAt(line);
			if (member.isPresent() && member.get().isRecordComponent()) {
				widenedBecause.add("a record component was removed");
			}
			else if (removedFrom.isPresent()) {
				List<SourceOutline.Method> stillThere = type.methodsNamed(removedFrom.get().name());
				if (stillThere.isEmpty()) {
					widenedBecause.add(removedFrom.get().name() + " was removed");
				}
				touched.addAll(stillThere);
			}
			else if (member.isPresent()) {
				changedMembers.add(member.get().name());
			}
			else {
				widenedBecause.add("a line outside a method or field was removed");
			}
		}

		Optional<Target> target() {
			List<LineRange> lines = new ArrayList<>();
			List<String> scope = new ArrayList<>();
			for (SourceOutline.Method method : touched) {
				lines.add(method.lines());
				if (!withAddedLines.contains(method)) {
					mustKill.add(method.lines());
				}
			}
			if (!touched.isEmpty()) {
				scope.add(names(inSourceOrder(touched)));
			}
			for (String name : changedMembers) {
				Set<SourceOutline.Method> users = new LinkedHashSet<>();
				List<LineRange> initialisers = new ArrayList<>();
				List<SourceOutline.Member> declarations = new ArrayList<>(type.membersNamed(name));
				declarations.forEach(member -> lines.add(member.lines()));
				for (SourceOutline.Method method : type.methods()) {
					List<Integer> naming = method.linesNaming(name);
					if (!naming.isEmpty()) {
						users.add(method);
						naming.forEach(line -> mustKill.add(new LineRange(line, line)));
					}
				}
				before.ifPresent(old -> {
					for (SourceOutline.Method method : old.methods()) {
						if (!method.linesNaming(name).isEmpty()) {
							users.addAll(type.methodsNamed(method.name()));
						}
					}
					if (declarations.isEmpty()) {
						declarations.addAll(old.membersNamed(name));
					}
				});
				for (SourceOutline.Member member : declarations) {
					if (!member.isStatic()) {
						type.methods()
							.stream()
							.filter(method -> method.owner().equals(member.owner()) && method.isConstructor())
							.forEach(users::add);
					}
					type.initialisers()
						.stream()
						.filter(initialiser -> initialiser.owner().equals(member.owner())
								&& initialiser.isStatic() == member.isStatic())
						.forEach(initialiser -> initialisers.add(initialiser.lines()));
				}
				users.forEach(method -> lines.add(method.lines()));
				lines.addAll(initialisers);
				List<SourceOutline.Method> newUsers = inSourceOrder(users).stream()
					.filter(method -> !touched.contains(method))
					.toList();
				List<String> userNames = new ArrayList<>();
				if (!newUsers.isEmpty()) {
					userNames.add(names(newUsers));
				}
				if (!initialisers.isEmpty()) {
					userNames.add("initialisers");
				}
				if (!userNames.isEmpty() || users.isEmpty()) {
					scope.add("users of " + name + ": " + (userNames.isEmpty() ? "none" : String.join(", ", userNames)));
				}
			}
			String className = source.className(type.name());
			if (!widenedBecause.isEmpty()) {
				return Optional.of(Target.wholeClass(className, source, widenedBecause.get(0), List.of(type.lines()),
						Target.inLineOrder(mustKill), Target.Origin.CHANGED));
			}
			if (lines.isEmpty()) {
				return Optional.empty();
			}
			return Optional.of(new Target(className, source, String.join("; ", scope), Target.inLineOrder(lines),
					Target.inLineOrder(mustKill), Target.Origin.CHANGED));
		}

		private List<SourceOutline.Method> inSourceOrder(Set<SourceOutline.Method> methods) {
			return type.methods().stream().filter(methods::contains).toList();
		}
	}
}
