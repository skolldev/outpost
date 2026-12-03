package dev.outpost.build.mutation;

import java.io.IOException;
import java.io.PrintStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.TreeSet;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import java.util.stream.Stream;

public final class MutateDiff {

	private static final String USAGE = """
			Usage: mutate-diff.sh [--all-tests] [base-ref]
			       mutate-diff.sh [--all-tests] --class <name>[,<name>...]""";

	private static final String EVERY_TEST = "dev.outpost.*";

	private static final String MAIN_SOURCES = "server/src/main/java";

	private static final String TEST_SOURCES = "server/src/test/java";

	private static final String SCOPE_FILE = "build/mutation-scope.txt";

	private static final String REPORT_DIRECTORY = "server/build/reports/pitest";

	private static final String LOG = "server/build/pitest.log";

	private static final Pattern CAUSE_OF_A_PIT_FAILURE = Pattern
		.compile("SEVERE|did not pass without mutation|What went wrong");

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
					: NamedClasses.targets(root, MAIN_SOURCES, arguments.classes());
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
		DiffScope.Result diff = DiffScope.targets(git, root, MAIN_SOURCES, mergeBase);
		if (!diff.targets().isEmpty()) {
			return diff.targets();
		}
		if (diff.productionSourcesChanged()) {
			out.println("No production code changed against " + base + " beyond imports and blank lines.");
			return List.of();
		}
		List<String> changedTests = new ArrayList<>(
				git.lines("diff", "--name-only", "--diff-filter=AMRD", mergeBase, "--", TEST_SOURCES));
		changedTests.addAll(git.lines("ls-files", "--others", "--exclude-standard", "--", TEST_SOURCES));
		NamedClasses.PinnedByTests pinned = NamedClasses.pinnedBy(root, MAIN_SOURCES, TEST_SOURCES,
				DiffScope.javaFiles(changedTests));
		String nothingChanged = "No production classes changed against " + base + ".";
		String unmatched = String.join(", ", pinned.testsNamedAfterNoClass());
		if (pinned.targets().isEmpty()) {
			out.println(unmatched.isEmpty() ? nothingChanged
					: nothingChanged + " Its changed tests (" + unmatched
							+ ") are named after no production class: pass the class they pin with --class.");
			return List.of();
		}
		out.println(nothingChanged + " Mutating the classes its changed tests are named after.");
		if (!unmatched.isEmpty()) {
			out.println("Changed tests named after no production class: " + unmatched
					+ ". Pass the class they pin with --class.");
		}
		return pinned.targets();
	}

	private int mutate(Path root, List<Target> targets, boolean allTests) throws Exception {
		TreeSet<String> packagePaths = targets.stream().map(Target::packagePath).collect(Collectors.toCollection(TreeSet::new));
		List<String> tests = allTests ? List.of(EVERY_TEST) : testClasses(root, packagePaths);

		out.println("Mutating: " + targets.stream().map(Target::describe).collect(Collectors.joining(", ")));
		out.println("Tests in: " + (allTests ? "the whole suite"
				: packagePaths.stream().map(path -> path.replace('/', '.')).collect(Collectors.joining(" "))));
		if (tests.isEmpty()) {
			out.println("No tests sit in the packages of the changed classes.");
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
		Process pit = new ProcessBuilder(command).directory(server.toFile())
			.redirectErrorStream(true)
			.redirectOutput(log.toFile())
			.start();
		if (pit.waitFor() != 0) {
			err.println("PIT failed. Full log: " + LOG);
			causeOfFailure(Files.readAllLines(log)).forEach(err::println);
			return 1;
		}

		MutationReport mutations = Files.exists(report) ? MutationReport.read(report, MAIN_SOURCES) : null;
		if (mutations == null || mutations.isEmpty()) {
			out.println("PIT found nothing to mutate in the code in scope.");
			return 0;
		}
		out.println();
		out.println(mutations.statusCounts());
		out.println();
		List<MutationReport.Mutant> unkilled = mutations.notKilledByATestMethod();
		if (unkilled.isEmpty()) {
			out.println("Every mutant was killed.");
		}
		else {
			unkilled.forEach(out::println);
		}
		out.println();
		out.println("HTML report: " + REPORT_DIRECTORY + "/index.html");
		return 0;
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
					.map(name -> DiffScope.className(packagePath + "/" + name, name.substring(0, name.length() - 5)))
					.forEach(tests::add);
			}
		}
		return tests;
	}

	private static boolean writeScope(Path file, List<Target> targets) throws IOException {
		Map<String, List<Span>> rangesBySource = new TreeMap<>();
		for (Target target : targets) {
			if (!target.ranges().isEmpty()) {
				rangesBySource.computeIfAbsent(target.sourcePath(), path -> new ArrayList<>()).addAll(target.ranges());
			}
		}
		Files.deleteIfExists(file);
		if (rangesBySource.isEmpty()) {
			return false;
		}
		ScopeFile.write(file, rangesBySource);
		return true;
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
