package dev.outpost.bench;

import static org.assertj.core.api.Assertions.assertThat;

import dev.outpost.support.PlanFacts;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Locale;
import java.util.Map;
import org.junit.jupiter.api.Test;

class ReportWriterTest {

	private static final LoadDriver.Result LOAD = new LoadDriver.Result(200, 3000, 2999, 199.4, Map.of(200, 2900L),
			Map.of(), 0, 1.25, 9.5, 22.75, 190.5);

	private static final PlanFacts COMPILED_PLAN = PlanFacts.parse(fixture("plans/count-jit-compiled.json"));

	@Test
	void writesTheHeaderCaveatsAndConditionsInThatOrder() {
		String markdown = new ReportWriter("Outpost ingest benchmark", "ingest-benchmark").condition("queue_capacity",
				50_000).markdownHeader("Caveats go here.\n\n").toString();

		assertThat(markdown).startsWith("# Outpost ingest benchmark\n\n_Generated ");
		assertThat(markdown).contains("._\n\nCaveats go here.\n\n## Conditions\n\n");
		assertThat(markdown).endsWith("- `queue_capacity`: 50000\n");
	}

	@Test
	void alwaysRecordsTheHostAndRuntimeWithoutBeingAsked() {
		String markdown = new ReportWriter("t", "d").markdownHeader("").toString();

		assertThat(markdown).contains("- `host_cpus`: ").contains("- `max_heap_mb`: ").contains("- `java`: ");
	}

	@Test
	void opensTheJsonDocumentWithTheSameConditions() {
		String json = new ReportWriter("t", "d").condition("bench_scale", 0.1).jsonHeader().toString();

		assertThat(json).startsWith("{\n  \"title\": \"t\",\n  \"generated_at\": \"");
		assertThat(json).contains("\"bench_scale\": \"0.1\"");
		assertThat(json).endsWith("\n  },\n  \"rows\": [");
	}

	@Test
	void formatsNumbersLocaleIndependently() {
		Locale original = Locale.getDefault();
		try {
			Locale.setDefault(Locale.GERMANY);

			assertThat(ReportWriter.round(1.25)).isEqualTo("1.3");
			assertThat(ReportWriter.number(1.25)).isEqualTo("1.250");
		}
		finally {
			Locale.setDefault(original);
		}
	}

	@Test
	void distinguishesAnAbsentFigureFromZero() {
		assertThat(ReportWriter.round(Double.NaN)).isEqualTo("—");
		assertThat(ReportWriter.number(Double.NaN)).isEqualTo("null");
		assertThat(ReportWriter.round(0.0)).isEqualTo("0.0");
	}

	@Test
	void escapesQuotesAndBackslashesInJsonStrings() {
		assertThat(ReportWriter.quote("a\"b\\c")).isEqualTo("\"a\\\"b\\\\c\"");
	}

	@Test
	void escapesControlCharactersToo() {
		assertThat(ReportWriter.quote("a\nb\tc\rd")).isEqualTo("\"a\\nb\\tc\\rd\"");
		assertThat(ReportWriter.quote("a" + (char) 1 + "b")).isEqualTo("\"a\\u0001b\"");
	}

	@Test
	void keepsEachBenchmarksReportsInItsOwnDirectory() {
		assertThat(new ReportWriter("i", "ingest-benchmark").directory().getFileName())
			.hasToString("ingest-benchmark");
		assertThat(new ReportWriter("r", "retrieval-benchmark").directory().getFileName())
			.hasToString("retrieval-benchmark");
	}

	@Test
	void keepsTheIngestTableColumnsInPlace() {
		BenchReport report = new BenchReport("Outpost ingest benchmark");
		report.add(new BenchReport.Row("error", "200/s",
				new LoadDriver.Result(200, 3000, 2999, 199.4, Map.of(200, 2900L), Map.of(), 0, 1.25, 9.5, 22.75, 190.5),
				812.5, 1234, 44.25, 1_234_567_890L, new StoreLatencyProbe.Window(12, 85.5, 120.25)));

		String markdown = read(report.write());

		String header = "| scenario | step | offered/s | scheduled/s | dispatched/s | 200 | 429 | failed | shed "
				+ "| accepted/s | stored/s | p50 ms | p95 ms | p99 ms | max ms | queue depth | queue wait avg ms "
				+ "| alloc MB | alloc KB/env | store calls | store p99 ms | store max ms |";
		assertThat(markdown).contains(header);
		assertThat(markdown).contains("| error | 200/s | 200 | 199.4 |");
		assertThat(markdown).contains("| 12 | 85.5 | 120.3 |");
		assertThat(columnsOf(markdown, "| error |")).isEqualTo(columnsOf(header, "| scenario |"));
	}

	@Test
	void keepsTheRetrievalTableColumnsInPlace() {
		RetrievalReport report = new RetrievalReport("Outpost retrieval benchmark");
		report.add(new RetrievalReport.Row("traces", "page 1", LOAD, 11_000_000, 50, COMPILED_PLAN));
		report.add(new RetrievalReport.Row("uptime", "overview", LOAD, 11_000_000, 1, PlanFacts.NONE));

		String markdown = read(report.write());

		String header = "| scenario | step | requests | non-200 | p50 ms | p95 ms | p99 ms | max ms | rows "
				+ "| shared hit | shared read | parts | temp | planning ms | jit ms |";
		assertThat(markdown).contains(header);
		assertThat(markdown).contains("| traces | page 1 | 3000 @ 200/s | 100 | 1.3 | 9.5 | 22.8 | 190.5 | 50 "
				+ "| 1121 | 62 | 1 | 0 | 0.7 | 3.6 |");
		assertThat(markdown).contains("| uptime | overview | 3000 @ 200/s | 100 | 1.3 | 9.5 | 22.8 | 190.5 | 1 "
				+ "| — | — | — | — | — | — |");
		assertThat(columnsOf(markdown, "| traces |")).isEqualTo(columnsOf(header, "| scenario |"));
		assertThat(columnsOf(markdown, "|---|")).isEqualTo(columnsOf(header, "| scenario |"));
	}

	@Test
	void writesPlanningAndJitToTheRetrievalJsonAndNullWhereNoPlanWasRead() {
		RetrievalReport report = new RetrievalReport("Outpost retrieval benchmark");
		report.add(new RetrievalReport.Row("traces", "page 1", LOAD, 11_000_000, 50, COMPILED_PLAN));
		report.add(new RetrievalReport.Row("uptime", "overview", LOAD, 11_000_000, 1, PlanFacts.NONE));

		String json = read(jsonBeside(report.write()));

		assertThat(json).contains("\"temp_blocks\": 0, \"planning_ms\": 0.653, \"jit_functions\": 3, \"jit_ms\": 3.641}");
		assertThat(json)
			.contains("\"temp_blocks\": null, \"planning_ms\": null, \"jit_functions\": null, \"jit_ms\": null}");
	}

	private static Path jsonBeside(Path markdown) {
		return markdown.resolveSibling(markdown.getFileName().toString().replaceFirst("\\.md$", ".json"));
	}

	private static String fixture(String path) {
		try (var in = ReportWriterTest.class.getClassLoader().getResourceAsStream(path)) {
			return new String(in.readAllBytes(), StandardCharsets.UTF_8);
		}
		catch (IOException e) {
			throw new UncheckedIOException(e);
		}
	}

	private static int columnsOf(String markdown, String rowPrefix) {
		return markdown.lines()
			.filter(line -> line.startsWith(rowPrefix))
			.findFirst()
			.orElseThrow(() -> new AssertionError("no row starting " + rowPrefix))
			.split("\\|", -1).length;
	}

	private static String read(Path path) {
		try {
			return Files.readString(path);
		}
		catch (IOException e) {
			throw new UncheckedIOException(e);
		}
	}

}
