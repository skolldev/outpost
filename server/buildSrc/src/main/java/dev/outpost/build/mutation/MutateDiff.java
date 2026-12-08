package dev.outpost.build.mutation;

import java.io.IOException;
import java.io.PrintStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.TreeSet;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import java.util.stream.Stream;

public final class MutateDiff {

	static final String MAIN_SOURCES = "server/src/main/java";

	static final String TEST_SOURCES = "server/src/test/java";

	private static final String USAGE = """
			Usage: mutate-diff.sh [--all-tests] [base-ref]
			       mutate-diff.sh [--all-tests] --class <name>[,<name>...]""";

	private static final String EVERY_TEST = "dev.outpost.*";

	private static final String SCOPE_FILE = "build/mutation-scope.txt";

	private static final String REPORT_DIRECTORY = "server/build/reports/pitest";

	private static final String LOG = "server/build/pitest.log";

	private static final String FIRST_ATTEMPT_LOG = "server/build/pitest-first-attempt.log";

	private static final Pattern RED_WITHOUT_MUTATION = Pattern
		.compile("testClass=([\\w.]+).* did not pass without mutation");

	private static final String ON_CHANGED_LINES = "On changed lines (must be killed):";

	private static final String ELSEWHERE_IN_SCOPE = "Elsewhere in scope (a baseline question):";

	private static final Pattern CAUSE_OF_A_PIT_FAILURE = Pattern
		.compile("SEVERE|did not pass without mutation|What went wrong");

	private static final Duration PROGRESS_INTERVAL = Duration
		.ofSeconds(Long.parseLong(System.getenv().getOrDefault("MUTATE_DIFF_PROGRESS_SECONDS", "60")));

	private final Path workingDirectory;

	private final PrintStream out;

	private final PrintStream err;

	private MutateDiff(Path workingDirectory, PrintStream out, PrintStream err) {
		this.workingDirectory = workingDirectory;
		this.out = out;
		this.err = err;
	}

	public static void main(String[] args) throws Exception {
		System.exit(new MutateDiff(Path.of("").toAbsolutePath(), System.out, System.err).run(args));
	}

	private record Arguments(String base, List<String> classes, boolean allTests) {

		static Arguments parse(String[] args) {
			String base = null;
			List<String> classes = new ArrayList<>();
			boolean allTests = false;
			for (int i = 0; i < args.length; i++) {
				if (args[i].equals("--all-tests")) {
					allTests = true;
				}
				else if (args[i].equals("--class") && i + 1 < args.length) {
					classes.addAll(List.of(args[++i].split(",")));
				}
				else if (args[i].startsWith("-") || base != null) {
					throw new Refused(USAGE);
				}
				else {
					base = args[i];
				}
			}
			if (base != null && !classes.isEmpty()) {
				throw new Refused(USAGE);
			}
			return new Arguments(base == null ? "origin/main" : base, classes, allTests);
		}
	}

	private int run(String[] args) throws Exception {
		try {
			Arguments arguments = Arguments.parse(args);
			Path root = Path.of(new Git(workingDirectory).run("rev-parse", "--show-toplevel").strip());
			List<Target> targets = arguments.classes().isEmpty() ? changedAgainst(arguments.base(), root)
					: NamedClasses.targets(root, arguments.classes());
			return targets.isEmpty() ? 0 : mutate(root, targets, arguments.allTests());
		}
		catch (Refused refusal) {
			err.println(refusal.getMessage());
			return 2;
		}
		catch (Git.Failed failure) {
			err.println(failure.getMessage());
			return 1;
		}
	}

	private List<Target> changedAgainst(String base, Path root) throws Exception {
		Git git = new Git(root);
		String mergeBase = git.run("merge-base", base, "HEAD").strip();
		DiffScope.Result diff = DiffScope.targets(git, root, mergeBase);
		if (!diff.targets().isEmpty()) {
			return diff.targets();
		}
		List<String> changedTests = new ArrayList<>(
				git.lines("diff", "--name-only", "--diff-filter=AMRD", mergeBase, "--", TEST_SOURCES));
		changedTests.addAll(git.lines("ls-files", "--others", "--exclude-standard", "--", TEST_SOURCES));
		NamedClasses.PinnedByTests pinned = NamedClasses.pinnedBy(root, DiffScope.javaFiles(changedTests));
		String namedAfterNoClass = String.join(", ", pinned.testsNamedAfterNoClass());
		if (pinned.targets().isEmpty() && namedAfterNoClass.isEmpty()) {
			out.println(diff.productionSourcesChanged()
					? "No production code changed against " + base + " beyond imports and blank lines."
					: "No production classes changed against " + base + ".");
		}
		else if (pinned.targets().isEmpty()) {
			out.println("Only tests changed against " + base + ", and they (" + namedAfterNoClass
					+ ") are named after no production class: pass the class they pin with --class.");
		}
		else {
			out.println("Only tests changed against " + base + ": mutating the classes they are named after.");
			if (!namedAfterNoClass.isEmpty()) {
				out.println("Changed tests named after no production class: " + namedAfterNoClass
						+ ". Pass the class they pin with --class.");
			}
		}
		return pinned.targets();
	}

	private int mutate(Path root, List<Target> targets, boolean allTests) throws Exception {
		TreeSet<String> packagePaths = targets.stream()
			.map(target -> target.source().packagePath())
			.collect(Collectors.toCollection(TreeSet::new));
		List<String> tests = new ArrayList<>(allTests ? List.of(EVERY_TEST) : testClasses(root, packagePaths));
		Map<String, String> added = allTests ? Map.of() : ReferencingTests.find(root, targets, tests);
		tests.addAll(added.keySet());

		out.println("Mutating: " + targets.stream().map(Target::describe).collect(Collectors.joining(", ")));
		out.println("Tests in: " + (allTests ? "the whole suite"
				: packagePaths.stream().map(path -> path.replace('/', '.')).collect(Collectors.joining(" "))));
		if (!added.isEmpty()) {
			out.println("Tests added: " + added.entrySet()
				.stream()
				.map(test -> test.getKey() + " (" + test.getValue() + ")")
				.collect(Collectors.joining(", ")));
		}
		if (tests.isEmpty()) {
			out.println("No tests sit in the packages of the changed classes, and no other test names them.");
			return 0;
		}

		Path server = root.resolve("server");
		Path report = root.resolve(REPORT_DIRECTORY).resolve("mutations.xml");
		Files.deleteIfExists(report);
		String classes = targets.stream()
			.map(target -> target.className() + "," + target.className() + "$*")
			.collect(Collectors.joining(","));
		List<String> command = new ArrayList<>(
				List.of("./gradlew", "pitest", "-Ppit.classes=" + classes, "-Ppit.tests=" + String.join(",", tests)));
		if (writeScope(server.resolve(SCOPE_FILE), targets)) {
			command.add("-Ppit.scope=" + SCOPE_FILE);
		}
		Path log = root.resolve(LOG);
		Files.createDirectories(log.getParent());
		out.println("PIT log: " + LOG);
		int exitValue = pit(command, server, log);
		List<String> red = exitValue == 0 ? List.of() : testClassesRedWithoutMutation(Files.readAllLines(log));
		if (!red.isEmpty()) {
			Files.copy(log, root.resolve(FIRST_ATTEMPT_LOG), StandardCopyOption.REPLACE_EXISTING);
			out.println("Left out of this run, red without mutation: " + String.join(", ", red)
					+ ". PIT needs every test it runs green, so it runs again without them, and they kill nothing."
					+ " Run them on their own to tell a broken test from a busy machine. First log: "
					+ FIRST_ATTEMPT_LOG);
			List<String> withoutThem = new ArrayList<>(command);
			withoutThem.add("-Ppit.excludedTests="
					+ red.stream().map(test -> test + "," + test + "$*").collect(Collectors.joining(",")));
			exitValue = pit(withoutThem, server, log);
		}
		if (exitValue != 0) {
			err.println("PIT failed. Full log: " + LOG);
			causeOfFailure(Files.readAllLines(log)).forEach(err::println);
			return 1;
		}
		if (!Files.exists(report)) {
			err.println("PIT wrote no report. Full log: " + LOG);
			return 1;
		}

		MutationReport mutations = MutationReport.read(report);
		if (mutations.isEmpty()) {
			out.println("PIT found nothing to mutate in the code in scope.");
			return 0;
		}
		out.println();
		out.println(mutations.statusCounts());
		out.println();
		if (targets.stream().anyMatch(Target::reportsChangedLines)) {
			reportByChangedLines(mutations, targets);
		}
		else {
			List<MutationReport.Mutant> unkilled = mutations.notKilledByATestMethod();
			if (unkilled.isEmpty()) {
				out.println("Every mutant was killed.");
			}
			else {
				unkilled.forEach(out::println);
			}
		}
		out.println();
		out.println("HTML report: " + REPORT_DIRECTORY + "/index.html");
		return 0;
	}

	private int pit(List<String> command, Path server, Path log) throws IOException, InterruptedException {
		Process pit = new ProcessBuilder(command).directory(server.toFile())
			.redirectErrorStream(true)
			.redirectOutput(log.toFile())
			.start();
		Instant started = Instant.now();
		while (!pit.waitFor(PROGRESS_INTERVAL.toMillis(), TimeUnit.MILLISECONDS)) {
			out.println(progress(Files.readAllLines(log), Duration.between(started, Instant.now())));
		}
		return pit.exitValue();
	}

	static List<String> testClassesRedWithoutMutation(List<String> log) {
		return log.stream()
			.map(RED_WITHOUT_MUTATION::matcher)
			.filter(Matcher::find)
			.map(match -> match.group(1))
			.distinct()
			.toList();
	}

	private void reportByChangedLines(MutationReport mutations, List<Target> targets) {
		Map<String, List<LineRange>> mustKill = new TreeMap<>();
		for (Target target : targets) {
			mustKill.computeIfAbsent(MAIN_SOURCES + "/" + target.source().path(), path -> new ArrayList<>())
				.addAll(target.mustKill());
		}
		List<MutationReport.Mutant> onChangedLines = new ArrayList<>();
		List<MutationReport.Mutant> elsewhere = new ArrayList<>();
		for (MutationReport.Mutant mutant : mutations.mutants()) {
			boolean onAChangedLine = mustKill.getOrDefault(mutant.path(), List.of())
				.stream()
				.anyMatch(range -> range.contains(mutant.line()));
			(onAChangedLine ? onChangedLines : elsewhere).add(mutant);
		}
		out.println(ON_CHANGED_LINES + (onChangedLines.isEmpty() ? " PIT made no mutant on them." : ""));
		onChangedLines.forEach(mutant -> out.println(mutant.withKiller()));
		out.println();
		List<MutationReport.Mutant> unkilledElsewhere = elsewhere.stream()
			.filter(mutant -> !mutant.killedByATestMethod())
			.toList();
		out.println(ELSEWHERE_IN_SCOPE + (elsewhere.isEmpty() ? " nothing else was mutated."
				: unkilledElsewhere.isEmpty() ? " every mutant was killed." : ""));
		unkilledElsewhere.forEach(out::println);
	}

	private static List<String> testClasses(Path root, TreeSet<String> packagePaths) throws IOException {
		List<String> tests = new ArrayList<>();
		for (String packagePath : packagePaths) {
			Path directory = root.resolve(TEST_SOURCES).resolve(packagePath);
			if (!Files.isDirectory(directory)) {
				continue;
			}
			try (Stream<Path> files = Files.list(directory)) {
				files.map(file -> file.getFileName().toString())
					.filter(name -> name.endsWith(".java"))
					.sorted()
					.map(name -> new SourcePath(packagePath.isEmpty() ? name : packagePath + "/" + name))
					.map(test -> test.className(test.typeNamedAfterFile()))
					.forEach(tests::add);
			}
		}
		return tests;
	}

	private static boolean writeScope(Path file, List<Target> targets) throws IOException {
		Map<String, List<LineRange>> linesBySourcePath = new TreeMap<>();
		for (Target target : targets) {
			if (!target.lines().isEmpty()) {
				linesBySourcePath.computeIfAbsent(target.source().path(), path -> new ArrayList<>()).addAll(target.lines());
			}
		}
		Files.deleteIfExists(file);
		if (linesBySourcePath.isEmpty()) {
			return false;
		}
		ScopeFile.write(file, linesBySourcePath);
		return true;
	}

	private static String progress(List<String> log, Duration elapsed) {
		long timedOut = log.stream().filter(line -> line.contains("TIMED_OUT")).count();
		String soFar = log.stream().noneMatch(line -> line.contains("Calculated coverage")) ? "calculating coverage"
				: timedOut == 0 ? "coverage calculated"
				: "coverage calculated, " + timedOut + (timedOut == 1 ? " mutant" : " mutants") + " timed out";
		return "PIT has run for %d min %02d s: %s.".formatted(elapsed.toMinutes(), elapsed.toSecondsPart(), soFar);
	}

	private static List<String> causeOfFailure(List<String> log) {
		List<String> excerpt = new ArrayList<>();
		int showUntil = -1;
		for (int i = 0; i < log.size(); i++) {
			if (CAUSE_OF_A_PIT_FAILURE.matcher(log.get(i)).find()) {
				showUntil = i + 3;
			}
			if (i <= showUntil) {
				String line = log.get(i);
				excerpt.add(line.length() > 400 ? line.substring(0, 400) : line);
			}
		}
		return excerpt.isEmpty() ? log.subList(Math.max(0, log.size() - 20), log.size()) : excerpt;
	}
}
