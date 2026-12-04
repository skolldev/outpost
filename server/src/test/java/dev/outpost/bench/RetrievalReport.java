package dev.outpost.bench;

import static dev.outpost.bench.ReportWriter.number;
import static dev.outpost.bench.ReportWriter.quote;
import static dev.outpost.bench.ReportWriter.round;

import dev.outpost.support.PlanFacts;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;

public final class RetrievalReport {

	public record Row(String scenario, String step, LoadDriver.Result load, long datasetRows, long rowsReturned,
			PlanFacts plan) {
	}

	private final ReportWriter writer;

	private final List<Row> rows = new ArrayList<>();

	public RetrievalReport(String title) {
		this.writer = new ReportWriter(title, "retrieval-benchmark");
	}

	public RetrievalReport condition(String key, Object value) {
		writer.condition(key, value);
		return this;
	}

	public void add(Row row) {
		rows.add(row);
	}

	public Path write() {
		return writer.write(markdown(), json());
	}

	private String markdown() {
		StringBuilder out = writer.markdownHeader("""
				**The latency columns are a same-machine before/after, not a capacity statement.** The
				load driver shares a JVM and a machine with the server and with Postgres, so its virtual
				threads compete with Tomcat for CPU and its page cache competes with the dataset. Nothing
				here has a pass/fail threshold: the run asserts correctness and run validity — status,
				page size, well-formed cursors, no row repeated across adjacent pages — and reports the
				timing.

				**The plan columns do not move when the machine is busy**, which is what makes them worth
				more than the latency beside them. Read a slow row by its plan first:

				- `shared hit` + `shared read` far above the page size → an O(rows) plan, not a slow disk.
				- `parts` (weekly partitions read) climbing with retention on a time-bounded query →
				  pruning is not happening.
				- `temp` above zero on a normal page → a sort or hash that did not fit in `work_mem`.
				- high `shared read` with low `shared hit` → cold cache, and only that.
				- `jit ms` above zero → some branch of the plan, executed or not, is estimated above
				  `jit_above_cost`, and every request pays that compile whatever the page then reads.

				`planning ms` and `jit ms` are the two plan columns that are timings, summed over the
				endpoint's statements from the one `EXPLAIN` that produced the other columns. They move
				with the machine like any latency; whether `jit ms` is zero does not. Neither shows in
				the block counts, and an `Execution Time` quoted alone leaves planning out.

				`rows` is what the last response actually returned. A deep-pagination scenario that
				quietly ran out of rows would otherwise report the fastest numbers in the table. A `—`
				in the plan columns means the endpoint has no single statement behind it, not that it
				read nothing.

				Each scenario's offered rate is derived from its own measured latency to hold a small
				fixed concurrency, so a three-second endpoint is not buried under a backlog it never
				had a chance to serve. The rate is in the `step` column of the saturation rows and in
				the JSON; everywhere else it is whatever kept the endpoint unhurried.

				""");
		out.append("\n## Results\n\n");
		out.append("| scenario | step | requests | non-200 | p50 ms | p95 ms | p99 ms | max ms | rows "
				+ "| shared hit | shared read | parts | temp | planning ms | jit ms |\n");
		out.append("|---|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|\n");
		for (Row row : rows) {
			LoadDriver.Result load = row.load();
			PlanFacts plan = row.plan();
			out.append("| ").append(row.scenario()).append(" | ").append(row.step());
			out.append(" | ").append(load.offered()).append(" @ ").append(load.targetRate()).append("/s");
			out.append(" | ").append(nonSuccess(load));
			out.append(" | ").append(round(load.p50Millis()));
			out.append(" | ").append(round(load.p95Millis()));
			out.append(" | ").append(round(load.p99Millis()));
			out.append(" | ").append(round(load.maxMillis()));
			out.append(" | ").append(row.rowsReturned());
			boolean known = !plan.equals(PlanFacts.NONE);
			out.append(" | ").append(known ? plan.sharedHits() : "—");
			out.append(" | ").append(known ? plan.sharedReads() : "—");
			out.append(" | ").append(known ? partitionsScanned(plan) : "—");
			out.append(" | ").append(known ? plan.tempBlocks() : "—");
			out.append(" | ").append(known ? round(plan.planningMillis()) : "—");
			out.append(" | ").append(known ? round(plan.jitMillis()) : "—");
			out.append(" |\n");
		}
		out.append("\nDataset: ").append(rows.isEmpty() ? 0 : rows.get(0).datasetRows()).append(" telemetry rows.\n");
		return out.toString();
	}

	private String json() {
		StringBuilder out = writer.jsonHeader();
		String separator = "";
		for (Row row : rows) {
			LoadDriver.Result load = row.load();
			PlanFacts plan = row.plan();
			out.append(separator).append("\n    {");
			out.append("\"scenario\": ").append(quote(row.scenario()));
			out.append(", \"step\": ").append(quote(row.step()));
			out.append(", \"requests\": ").append(load.offered());
			out.append(", \"offered_per_second\": ").append(load.targetRate());
			out.append(", \"non_success\": ").append(nonSuccess(load));
			out.append(", \"p50_ms\": ").append(number(load.p50Millis()));
			out.append(", \"p95_ms\": ").append(number(load.p95Millis()));
			out.append(", \"p99_ms\": ").append(number(load.p99Millis()));
			out.append(", \"max_ms\": ").append(number(load.maxMillis()));
			out.append(", \"dataset_rows\": ").append(row.datasetRows());
			out.append(", \"rows_returned\": ").append(row.rowsReturned());
			boolean known = !plan.equals(PlanFacts.NONE);
			out.append(", \"shared_hit_blocks\": ").append(known ? plan.sharedHits() : "null");
			out.append(", \"shared_read_blocks\": ").append(known ? plan.sharedReads() : "null");
			out.append(", \"partitions_scanned\": ").append(known ? partitionsScanned(plan) : "null");
			out.append(", \"temp_blocks\": ").append(known ? plan.tempBlocks() : "null");
			out.append(", \"planning_ms\": ").append(known ? number(plan.planningMillis()) : "null");
			out.append(", \"jit_functions\": ").append(known ? plan.jitFunctions() : "null");
			out.append(", \"jit_ms\": ").append(known ? number(plan.jitMillis()) : "null");
			out.append('}');
			separator = ",";
		}
		out.append("\n  ]\n}\n");
		return out.toString();
	}

	private static long nonSuccess(LoadDriver.Result load) {
		return load.offered() - load.status(200);
	}

	private static long partitionsScanned(PlanFacts plan) {
		return plan.relationsScanned().stream().filter(relation -> relation.matches(".*_p\\d{8}$")).count();
	}

}
