package dev.outpost.support;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.TreeSet;
import org.springframework.jdbc.core.simple.JdbcClient;

public record PlanFacts(long sharedHits, long sharedReads, long tempReadBlocks, long tempWrittenBlocks,
		Set<String> relationsScanned, Set<String> sequentiallyScanned, Set<String> indexesUsed, Set<String> nodeTypes,
		Set<String> correlatedSubplans, double planningMillis, long jitFunctions, double jitMillis, String plan) {

	public static final PlanFacts NONE = new PlanFacts(0, 0, 0, 0, Set.of(), Set.of(), Set.of(), Set.of(), Set.of(), 0,
			0, 0, "");

	private static final ObjectMapper MAPPER = new ObjectMapper();

	public static PlanFacts explain(JdbcClient jdbc, String sql, List<Object> params) {
		String json = jdbc.sql("EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) " + sql)
			.params(params)
			.query((rs, i) -> rs.getString(1))
			.single();
		return parse(json);
	}

	public static PlanFacts parse(String planJson) {
		JsonNode root = MAPPER.readTree(planJson);
		Accumulator accumulator = new Accumulator(planJson);
		for (JsonNode statement : root.isArray() ? root : List.of(root)) {
			accumulator.addBuffers(statement.get("Planning"));
			accumulator.addPlanningTime(statement.get("Planning Time"));
			accumulator.addJit(statement.get("JIT"));
			accumulator.visit(statement.get("Plan"));
		}
		return accumulator.toFacts();
	}

	public PlanFacts merge(PlanFacts other) {
		Set<String> relations = new TreeSet<>(relationsScanned);
		relations.addAll(other.relationsScanned());
		Set<String> sequential = new TreeSet<>(sequentiallyScanned);
		sequential.addAll(other.sequentiallyScanned());
		Set<String> indexes = new TreeSet<>(indexesUsed);
		indexes.addAll(other.indexesUsed());
		Set<String> nodes = new TreeSet<>(nodeTypes);
		nodes.addAll(other.nodeTypes());
		Set<String> subplans = new TreeSet<>(correlatedSubplans);
		subplans.addAll(other.correlatedSubplans());
		return new PlanFacts(sharedHits + other.sharedHits(), sharedReads + other.sharedReads(),
				tempReadBlocks + other.tempReadBlocks(), tempWrittenBlocks + other.tempWrittenBlocks(), relations,
				sequential, indexes, nodes, subplans, planningMillis + other.planningMillis(),
				jitFunctions + other.jitFunctions(), jitMillis + other.jitMillis(),
				plan.isEmpty() ? other.plan() : plan + "\n" + other.plan());
	}

	public boolean jitRan() {
		return jitFunctions > 0;
	}

	public boolean ran(String nodeType) {
		return nodeTypes.contains(nodeType);
	}

	public long logicalIo() {
		return sharedHits + sharedReads;
	}

	public long tempBlocks() {
		return tempReadBlocks + tempWrittenBlocks;
	}

	public Set<String> partitionsScanned(String table) {
		Set<String> partitions = new TreeSet<>();
		for (String relation : relationsScanned) {
			if (relation.startsWith(table + "_p")) {
				partitions.add(relation);
			}
		}
		return partitions;
	}

	public Set<String> sequentialScansOf(String table) {
		Set<String> scans = new TreeSet<>();
		for (String relation : sequentiallyScanned) {
			if (relation.equals(table) || relation.startsWith(table + "_p")) {
				scans.add(relation);
			}
		}
		return scans;
	}

	private static final class Accumulator {

		private final String plan;

		private long sharedHits;

		private long sharedReads;

		private long tempReadBlocks;

		private long tempWrittenBlocks;

		private double planningMillis;

		private long jitFunctions;

		private double jitMillis;

		private final Set<String> relations = new LinkedHashSet<>();

		private final Set<String> sequential = new LinkedHashSet<>();

		private final Set<String> indexes = new LinkedHashSet<>();

		private final Set<String> nodes = new LinkedHashSet<>();

		private final Set<String> subplans = new LinkedHashSet<>();

		Accumulator(String plan) {
			this.plan = plan;
		}

		void visit(JsonNode node) {
			if (node == null || !node.isObject()) {
				return;
			}
			addBuffers(node);
			String nodeType = text(node, "Node Type");
			JsonNode relation = node.get("Relation Name");
			JsonNode index = node.get("Index Name");
			if (executed(node)) {
				if (nodeType != null) {
					nodes.add(nodeType);
				}
				if (relation != null) {
					relations.add(relation.asString());
					if ("Seq Scan".equals(nodeType)) {
						sequential.add(relation.asString());
					}
				}
				if (index != null) {
					indexes.add(index.asString());
				}
				String subplan = text(node, "Subplan Name");
				if (subplan != null && subplan.startsWith("SubPlan")) {
					subplans.add(subplan);
				}
			}
			JsonNode children = node.get("Plans");
			if (children != null) {
				for (JsonNode child : children) {
					visit(child);
				}
			}
		}

		void addBuffers(JsonNode node) {
			if (node == null || !node.isObject()) {
				return;
			}
			sharedHits += number(node, "Shared Hit Blocks");
			sharedReads += number(node, "Shared Read Blocks");
			tempReadBlocks += number(node, "Temp Read Blocks");
			tempWrittenBlocks += number(node, "Temp Written Blocks");
		}

		void addPlanningTime(JsonNode millis) {
			if (millis != null) {
				planningMillis += millis.asDouble();
			}
		}

		void addJit(JsonNode jit) {
			if (jit == null || !jit.isObject()) {
				return;
			}
			jitFunctions += number(jit, "Functions");
			JsonNode total = jit.path("Timing").get("Total");
			if (total != null) {
				jitMillis += total.asDouble();
			}
		}

		private static boolean executed(JsonNode node) {
			JsonNode loops = node.get("Actual Loops");
			return loops == null || loops.asLong() > 0;
		}

		private static long number(JsonNode node, String field) {
			JsonNode value = node.get(field);
			return value == null ? 0 : value.asLong();
		}

		private static String text(JsonNode node, String field) {
			JsonNode value = node.get(field);
			return value == null ? null : value.asString();
		}

		PlanFacts toFacts() {
			return new PlanFacts(sharedHits, sharedReads, tempReadBlocks, tempWrittenBlocks, new TreeSet<>(relations),
					new TreeSet<>(sequential), new TreeSet<>(indexes), new TreeSet<>(nodes), new TreeSet<>(subplans),
					planningMillis, jitFunctions, jitMillis, plan);
		}

	}

}
