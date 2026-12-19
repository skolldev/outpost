package dev.outpost.query;

import static org.assertj.core.api.Assertions.assertThat;

import dev.outpost.TestcontainersConfiguration;
import dev.outpost.db.PartitionManager;
import dev.outpost.support.GuardDataset;
import dev.outpost.support.PlanFacts;
import dev.outpost.support.TelemetrySeeder;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.NONE,
		properties = { "outpost.admin.email=admin@test.local", "outpost.admin.password=test-password" })
@Import(TestcontainersConfiguration.class)
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class ReleaseQueryPerformanceTest {

	private static final int FULL_SCANS_ALLOWED = 2;

	private static final int FULL_PAGE_COST_MULTIPLE = 10;

	private static final int PLAN_NODES_PER_NODE_OF_A_COUNT = 2;

	private static final int BUSY_PROJECT_ISSUES = 100;

	private static final int ARTIFACTS_PER_BUNDLE = 4;

	@Autowired
	JdbcClient jdbc;

	@Autowired
	PartitionManager partitions;

	TelemetrySeeder.Seeded seeded;

	long soloProjectId;

	long busyProjectId;

	@BeforeAll
	void seed() {
		seeded = GuardDataset.seedUnlessUnwrittenSinceLastSeed(jdbc, partitions);
		soloProjectId = seedRollupOnly("solo", 1, 1);
		busyProjectId = seedRollupOnly("busy", ReleaseController.pageSize(), BUSY_PROJECT_ISSUES);
		jdbc.sql("""
				VACUUM ANALYZE issue, issue_release_env_stats, release,
				               artifact, artifact_bundle, artifact_bundle_release
				""").update();
	}

	@Test
	void releaseListDoesNotOutcostReadingEventTwice() {
		long fullScan = QueryGuard.fullScanCost(jdbc, "event");
		PlanFacts facts = QueryPlans.releaseList(seeded.projectId()).explain(jdbc);

		assertThat(facts.logicalIo())
			.as("blocks for the release list against the %d a single full scan of event costs%n%s", fullScan,
					facts.plan())
			.isLessThan(FULL_SCANS_ALLOWED * fullScan);
	}

	@Test
	void releaseListStaysOffTheEventTable() {
		PlanFacts facts = QueryPlans.releaseList(seeded.projectId()).explain(jdbc);

		assertThat(facts.relationsScanned()).as("relations read by the release list%n%s", facts.plan())
			.noneMatch(relation -> relation.startsWith("event"));
	}

	@Test
	void releaseListDoesNotSpillToDisk() {
		QueryGuard.assertNoTempFiles(QueryPlans.releaseList(seeded.projectId()).explain(jdbc), "the release list");
		QueryGuard.assertNoTempFiles(QueryPlans.releaseList(busyProjectId).explain(jdbc), "a full page of releases");
	}

	@Test
	void noCountRunsOncePerReleaseRow() {
		PlanFacts facts = warm(QueryPlans.releaseList(busyProjectId));

		assertThat(facts.correlatedSubplans())
			.as("subqueries re-run per output row by a %d-release page%n%s", ReleaseController.pageSize(), facts.plan())
			.isEmpty();
	}

	@Test
	void fullPageCostsWhatAOneReleasePageCosts() {
		long oneReleaseBlocks = warm(QueryPlans.releaseList(soloProjectId)).logicalIo();
		QueryPlans.Built page = QueryPlans.releaseList(busyProjectId);
		PlanFacts facts = warm(page);

		List<Map<String, Object>> rows = page.rows(jdbc);
		assertThat(rows).as("rows on a full release page — a page that returns nothing is fast and meaningless")
			.hasSize(ReleaseController.pageSize());
		assertThat(rows).allSatisfy(row -> {
			assertThat(row.get("issue_count"))
				.as("issue_count on a full release page, each of whose releases carries every issue")
				.isEqualTo((long) BUSY_PROJECT_ISSUES);
			assertThat(row.get("bundle_count")).as("bundle_count — one uploaded bundle per release").isEqualTo(1L);
			assertThat(row.get("artifact_count")).as("artifact_count — the files in that bundle")
				.isEqualTo((long) ARTIFACTS_PER_BUNDLE);
		});
		assertThat(facts.logicalIo())
			.as("blocks for a %d-release page against the %d a 1-release page costs%n%s", ReleaseController.pageSize(),
					oneReleaseBlocks, facts.plan())
			.isLessThan(FULL_PAGE_COST_MULTIPLE * oneReleaseBlocks);
	}

	@Test
	void aOneReleasePageIgnoresOtherProjectsRollupRows() {
		QueryPlans.Built page = QueryPlans.releaseList(soloProjectId);
		List<Map<String, Object>> rows = page.rows(jdbc);

		assertThat(rows).as("the solo project's page").hasSize(1);
		assertThat(rows.getFirst().get("issue_count"))
			.as("issue_count for a version %d other issues carry in another project", BUSY_PROJECT_ISSUES)
			.isEqualTo(1L);

		long wholeRollup = warm(new QueryPlans.Built("SELECT count(event_count) FROM issue_release_env_stats", List.of()))
			.logicalIo();
		PlanFacts facts = warm(page);

		assertThat(facts.logicalIo())
			.as("blocks for a 1-release page against the %d reading every project's rollup rows costs%n%s", wholeRollup,
					facts.plan())
			.isLessThan(wholeRollup);
	}

	@Test
	void suggestingVersionsReadsTheReleaseTableOnceAndNothingElse() {
		long wholeTable = warm(new QueryPlans.Built("SELECT count(created_at) FROM release", List.of())).logicalIo();
		QueryPlans.Built suggestions = QueryPlans.newestVersionsStartingWith("app@1.0.", 10);
		PlanFacts facts = warm(suggestions);

		assertThat(suggestions.rows(jdbc)).as("versions suggested").hasSize(10);
		assertThat(facts.relationsScanned()).as("relations read%n%s", facts.plan()).containsExactly("release");
		assertThat(facts.logicalIo()).as("blocks against the %d the whole table holds%n%s", wholeTable, facts.plan())
			.isLessThanOrEqualTo(PLAN_NODES_PER_NODE_OF_A_COUNT * wholeTable);
		QueryGuard.assertNoTempFiles(facts, "the suggested versions");
	}

	private PlanFacts warm(QueryPlans.Built built) {
		built.explain(jdbc);
		return built.explain(jdbc);
	}

	private long seedRollupOnly(String slug, int releaseCount, int issueCount) {
		long projectId = jdbc.sql("INSERT INTO project (slug, name) VALUES (?, ?) RETURNING id")
			.param(slug)
			.param(slug)
			.query(Long.class)
			.single();
		jdbc.sql("""
				INSERT INTO release (project_id, version, created_at)
				SELECT ?, 'app@1.0.' || g, now() - make_interval(days => g)
				FROM generate_series(1, ?) g
				""").param(projectId).param(releaseCount).update();
		jdbc.sql("""
				INSERT INTO issue (project_id, fingerprint, title, culprit, level, status, first_seen, last_seen)
				SELECT ?, 'fp-' || g, 'seeded', 'seeded', 'error', 'unresolved', now(), now()
				FROM generate_series(1, ?) g
				""").param(projectId).param(issueCount).update();
		jdbc.sql("""
				INSERT INTO issue_release_env_stats (issue_id, project_id, release, environment, event_count, first_seen,
				                                     last_seen)
				SELECT i.id, i.project_id, r.version, 'production', 1, now(), now()
				FROM issue i JOIN release r ON r.project_id = i.project_id
				WHERE i.project_id = ?
				""").param(projectId).update();
		seedArtifacts(projectId);
		return projectId;
	}

	private void seedArtifacts(long projectId) {
		jdbc.sql("""
				INSERT INTO artifact_bundle (checksum, raw)
				SELECT ? || ':' || r.version, '\\x00'::bytea
				FROM release r WHERE r.project_id = ?
				""").param(projectId).param(projectId).update();
		jdbc.sql("""
				INSERT INTO artifact_bundle_release (bundle_id, project_id, release)
				SELECT b.id, ?, split_part(b.checksum, ':', 2)
				FROM artifact_bundle b WHERE b.checksum LIKE ? || ':%'
				""").param(projectId).param(projectId).update();
		jdbc.sql("""
				INSERT INTO artifact (bundle_id, debug_id, artifact_type, file_path, content)
				SELECT abr.bundle_id, gen_random_uuid()::text, 'source_map', 'main-' || g || '.js.map', '\\x00'::bytea
				FROM artifact_bundle_release abr CROSS JOIN generate_series(1, ?) g
				WHERE abr.project_id = ?
				""").param(ARTIFACTS_PER_BUNDLE).param(projectId).update();
	}

}
