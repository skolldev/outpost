package dev.outpost.build.mutation;

import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import javax.xml.parsers.DocumentBuilderFactory;
import org.w3c.dom.Element;
import org.w3c.dom.NodeList;

record MutationReport(List<MutationReport.Mutant> mutants) {

	private static final Pattern KILLED_BY_A_TEST_CLASS_NOT_A_TEST_METHOD = Pattern
		.compile(".*\\[(nested-)?class:[^\\]]*\\]");

	private static final Pattern TEST_IDENTIFIER_SEGMENT = Pattern.compile("\\[([a-z-]+):([^\\]]*)\\]");

	record Mutant(String status, String path, int line, String method, String description, String killer) {

		boolean killedByATestMethod() {
			return status.equals("KILLED");
		}

		String withKiller() {
			return killer.isEmpty() ? toString() : toString() + " (killed by " + killer + ")";
		}

		@Override
		public String toString() {
			return "%s %s:%d %s: %s".formatted(status, path, line, method, description);
		}
	}

	static MutationReport read(Path xml) throws Exception {
		NodeList nodes = DocumentBuilderFactory.newInstance()
			.newDocumentBuilder()
			.parse(xml.toFile())
			.getElementsByTagName("mutation");
		List<Mutant> mutants = new ArrayList<>();
		for (int i = 0; i < nodes.getLength(); i++) {
			Element mutation = (Element) nodes.item(i);
			String mutatedClass = text(mutation, "mutatedClass");
			int lastDot = mutatedClass.lastIndexOf('.');
			String packagePath = lastDot < 0 ? "" : mutatedClass.substring(0, lastDot).replace('.', '/') + "/";
			mutants.add(new Mutant(status(mutation), MutateDiff.MAIN_SOURCES + "/" + packagePath + text(mutation, "sourceFile"),
					Integer.parseInt(text(mutation, "lineNumber")), text(mutation, "mutatedMethod"),
					text(mutation, "description"), killer(text(mutation, "killingTest"))));
		}
		mutants.sort(Comparator.comparing(Mutant::path).thenComparingInt(Mutant::line));
		return new MutationReport(mutants);
	}

	boolean isEmpty() {
		return mutants.isEmpty();
	}

	String statusCounts() {
		Map<String, Long> counts = mutants.stream()
			.collect(Collectors.groupingBy(Mutant::status, TreeMap::new, Collectors.counting()));
		return counts.entrySet()
			.stream()
			.map(count -> count.getValue() + " " + count.getKey())
			.collect(Collectors.joining(", "));
	}

	List<Mutant> notKilledByATestMethod() {
		return mutants.stream().filter(mutant -> !mutant.killedByATestMethod()).toList();
	}

	static String killer(String killingTest) {
		StringBuilder killer = new StringBuilder();
		Matcher segments = TEST_IDENTIFIER_SEGMENT.matcher(killingTest);
		while (segments.find()) {
			String value = segments.group(2);
			switch (segments.group(1)) {
				case "class" -> killer.setLength(0);
				case "nested-class", "method", "test-template", "test-factory" -> killer.append('.');
				default -> {
					continue;
				}
			}
			int parameters = value.indexOf('(');
			killer.append(parameters < 0 ? value : value.substring(0, parameters));
		}
		return killer.isEmpty() ? killingTest.strip() : killer.toString();
	}

	private static String status(Element mutation) {
		String status = mutation.getAttribute("status");
		boolean inSetup = status.equals("KILLED")
				&& KILLED_BY_A_TEST_CLASS_NOT_A_TEST_METHOD.matcher(text(mutation, "killingTest")).matches();
		return inSetup ? "KILLED_IN_SETUP" : status;
	}

	private static String text(Element mutation, String tag) {
		NodeList children = mutation.getElementsByTagName(tag);
		return children.getLength() == 0 ? "" : children.item(0).getTextContent();
	}
}
