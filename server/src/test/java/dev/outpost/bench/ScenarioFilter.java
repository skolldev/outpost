package dev.outpost.bench;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

final class ScenarioFilter {

	static final String ISSUES = "issues";

	static final String LOGS = "logs";

	static final String TRACES = "traces";

	static final String TRACE_DETAIL = "trace detail";

	static final String RELEASES = "releases";

	static final String UPTIME = "uptime";

	static final String EVENT_DETAIL = "event detail";

	static final String ISSUES_SATURATION = "issues saturation";

	static final String LOG_TIMELINE_INDEX = "log timeline index";

	static final List<String> RETRIEVAL_SCENARIOS = List.of(ISSUES, LOGS, TRACES, TRACE_DETAIL, RELEASES, UPTIME,
			EVENT_DETAIL, ISSUES_SATURATION, LOG_TIMELINE_INDEX);

	private final List<String> selected;

	private final boolean everything;

	private ScenarioFilter(List<String> selected, boolean everything) {
		this.selected = selected;
		this.everything = everything;
	}

	static ScenarioFilter ofRetrievalBenchmark() {
		return parse(System.getProperty("outpost.bench.scenario"), RETRIEVAL_SCENARIOS);
	}

	static ScenarioFilter parse(String requested, List<String> known) {
		if (requested == null || requested.isBlank()) {
			return new ScenarioFilter(known, true);
		}
		List<String> selected = new ArrayList<>();
		for (String name : requested.split(",")) {
			String scenario = normalise(name);
			if (!known.contains(scenario)) {
				throw new IllegalArgumentException("-Pbench.scenario names no scenario called \"" + name.strip()
						+ "\"; the scenarios are " + String.join(", ", known.stream().map(ScenarioFilter::flag).toList()));
			}
			if (!selected.contains(scenario)) {
				selected.add(scenario);
			}
		}
		return new ScenarioFilter(selected, false);
	}

	boolean selects(String scenario) {
		return selected.contains(scenario);
	}

	String describe() {
		return everything ? "all" : String.join(", ", selected);
	}

	private static String normalise(String name) {
		return name.strip().toLowerCase(Locale.ROOT).replace('-', ' ');
	}

	private static String flag(String scenario) {
		return scenario.replace(' ', '-');
	}

}
