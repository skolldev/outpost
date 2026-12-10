package dev.outpost.query;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.within;

import dev.outpost.TestcontainersConfiguration;
import dev.outpost.auth.UserService;
import dev.outpost.db.PartitionManager;
import dev.outpost.support.HttpTestClient;
import dev.outpost.support.TestSessions;
import java.net.URI;
import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.HttpStatusCode;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.simple.JdbcClient;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
		properties = { "outpost.admin.email=admin@test.local", "outpost.admin.password=test-password" })
@Import(TestcontainersConfiguration.class)
class TransactionGroupIntegrationTest {

	private static final String GROUPS = "/api/internal/transaction-groups";

	private static final String GROUP = "/api/internal/transaction-groups/detail";

	private static final String CHECKOUT = "GET /api/checkout/{id}";

	private static final String SORT_FIXTURE = "sort-fixture";

	private static final String RELEASE_FIXTURE = "release-fixture";

	private static final String HOT = "GET /api/search";

	private static final String SLOW = "GET /api/reports";

	private static final String SPIKY = "POST /api/import";

	private static final String PRICING = "GET /api/pricing";

	private static final String FAST_RELEASE = "shop@1.0.0";

	private static final String SLOW_RELEASE = "shop@2.0.0";

	private static final int SAMPLE_FLOOR = 5;

	private static final org.assertj.core.data.Offset<Double> TOLERANCE = within(1e-6);

	private static final Instant ANCHOR = Instant.now().minus(2, ChronoUnit.DAYS).truncatedTo(ChronoUnit.SECONDS);

	private static final Instant TREND_ANCHOR = ANCHOR.truncatedTo(ChronoUnit.HOURS);

	private static final String TREND_FIXTURE = "trend-fixture";

	private static final String TRENDING = "GET /api/quote";

	@LocalServerPort
	int port;

	@Autowired
	JdbcClient jdbc;

	@Autowired
	UserService users;

	@Autowired
	PartitionManager partitions;

	final HttpTestClient rest = new HttpTestClient();

	long project;

	long otherProject;

	String adminCookie;

	@BeforeEach
	void setUp() {
		jdbc.sql("DELETE FROM txn").update();
		jdbc.sql("DELETE FROM event").update();
		jdbc.sql("DELETE FROM project").update();
		jdbc.sql("DELETE FROM app_user WHERE email <> 'admin@test.local'").update();
		project = jdbc.sql("INSERT INTO project (slug, name) VALUES ('shop', 'Shop') RETURNING id")
			.query(Long.class)
			.single();
		otherProject = jdbc.sql("INSERT INTO project (slug, name) VALUES ('admin-app', 'Admin') RETURNING id")
			.query(Long.class)
			.single();
		partitions.ensurePartition(PartitionManager.TXN, ANCHOR);
		partitions.ensurePartition(PartitionManager.EVENT, ANCHOR);

		for (int i = 1; i <= 10; i++) {
			seed(project, CHECKOUT, "http.server", "production", i * 100.0);
		}
		for (int i = 0; i < SAMPLE_FLOOR; i++) {
			seed(project, CHECKOUT, "navigation", "production", 50.0);
		}
		for (int i = 1; i <= SAMPLE_FLOOR; i++) {
			seed(project, "GET /api/cart", null, "production", i * 10.0);
		}
		seed(project, "GET /api/orders/98217", "http.server", "production", 30_000.0);
		for (int i = 0; i < SAMPLE_FLOOR; i++) {
			seed(otherProject, "GET /admin/users", "http.server", "production", 4000.0);
			seed(project, "GET /api/staging-only", "http.server", "staging", 3000.0);
		}

		adminCookie = login("admin@test.local", "test-password");
	}

	@Test
	void transactionsCollapseIntoGroupsRankedByTotalTime() {
		List<Map<String, Object>> groups = groups("&project=" + project + "&environment=production");

		assertThat(groups).extracting(g -> g.get("name") + " / " + g.get("op"))
			.containsExactly(CHECKOUT + " / http.server", CHECKOUT + " / navigation", "GET /api/cart / null");
	}

	@Test
	void eachGroupCarriesItsDurationStatistics() {
		Map<String, Object> checkout = groups("&project=" + project + "&environment=production").get(0);

		assertThat(checkout).containsEntry("project_id", (int) project)
			.containsEntry("count", 10)
			.containsEntry("total_ms", 5500.0)
			.containsEntry("avg_ms", 550.0)
			.containsEntry("max_ms", 1000.0);
		assertThat(ms(checkout, "p50_ms")).isCloseTo(550.0, TOLERANCE);
		assertThat(ms(checkout, "p95_ms")).isCloseTo(955.0, TOLERANCE);
		assertThat(ms(checkout, "p99_ms")).isCloseTo(991.0, TOLERANCE);
		assertThat(checkout).doesNotContainKey("min_ms");
	}

	@Test
	void groupsWithNoOpAreReturned() {
		Map<String, Object> cart = groups("&project=" + project + "&environment=production").get(2);

		assertThat(cart).containsEntry("op", null).containsEntry("count", 5).containsEntry("total_ms", 150.0);
	}

	@Test
	void aGroupBelowTheSampleFloorCannotOutrankRealOnesHoweverExtremeItIs() {
		List<String> ranked = names(leaderboard("&project=" + project + "&environment=production"));

		assertThat(ranked).doesNotContain("GET /api/orders/98217").startsWith(CHECKOUT);
	}

	@Test
	void aGroupThatReachesTheFloorExactlyIsRanked() {
		for (int i = 0; i < SAMPLE_FLOOR; i++) {
			seed(project, "GET /api/exactly-at-the-floor", "http.server", "production", 100.0);
		}

		assertThat(groups("&project=" + project + "&environment=production")).anySatisfy(
				group -> assertThat(group).containsEntry("name", "GET /api/exactly-at-the-floor")
					.containsEntry("count", SAMPLE_FLOOR));
	}

	@Test
	void theDistinctGroupCountIncludesGroupsTheFloorExcluded() {
		Map<String, Object> body = leaderboard("&project=" + project + "&environment=production");

		assertThat(body).containsEntry("distinct_groups", 4);
		assertThat(names(body)).hasSize(3);
	}

	@Test
	void eachSortRanksTheListAsItClaims() {
		seedSortFixture();
		String filter = "&project=" + project + "&environment=" + SORT_FIXTURE;

		assertThat(names(leaderboard(filter))).as("default").containsExactly(HOT, SLOW, SPIKY);
		assertThat(names(leaderboard(filter + "&sort=total_ms"))).as("total_ms").containsExactly(HOT, SLOW, SPIKY);
		assertThat(names(leaderboard(filter + "&sort=count"))).as("count").containsExactly(HOT, SPIKY, SLOW);
		assertThat(names(leaderboard(filter + "&sort=p50"))).as("p50").containsExactly(SLOW, HOT, SPIKY);
		assertThat(names(leaderboard(filter + "&sort=p95"))).as("p95").containsExactly(SPIKY, SLOW, HOT);
	}

	@Test
	void anUnrecognisedSortIsRejected() {
		ResponseEntity<Map> response = get(GROUPS + "?project=" + project + "&sort=worst", adminCookie);

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
		assertThat((String) response.getBody().get("detail")).contains("total_ms", "p95", "p50", "count");
	}

	@Test
	void aSortCarryingSqlIsRejectedRatherThanInterpolated() {
		String injection = "total_ms; DROP TABLE txn";

		ResponseEntity<Map> response = get(
				GROUPS + "?project=" + project + "&sort=" + java.net.URLEncoder
					.encode(injection, java.nio.charset.StandardCharsets.UTF_8),
				adminCookie);

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
		assertThat(names(leaderboard("&project=" + project + "&environment=production"))).startsWith(CHECKOUT);
	}

	@Test
	void theProjectFilterNarrowsTheList() {
		assertThat(groups("&project=" + otherProject)).extracting(g -> g.get("name"))
			.containsExactly("GET /admin/users");
	}

	@Test
	void theEnvironmentFilterNarrowsTheList() {
		assertThat(groups("&project=" + project + "&environment=staging")).extracting(g -> g.get("name"))
			.containsExactly("GET /api/staging-only");
	}

	@Test
	void theNameSearchNarrowsTheList() {
		assertThat(groups("&project=" + project + "&environment=production&query=CART"))
			.extracting(g -> g.get("name"))
			.containsExactly("GET /api/cart");
	}

	@Test
	void theNameSearchNarrowsTheCardinalityCountWithIt() {
		Map<String, Object> body = leaderboard("&project=" + project + "&environment=production&query=checkout");

		assertThat(body).containsEntry("distinct_groups", 2);
	}

	@Test
	void theReleaseFilterNarrowsTheTransactionsAGroupIsComputedFrom() {
		seedReleaseFixture();
		String filter = "&project=" + project + "&environment=" + RELEASE_FIXTURE;

		Map<String, Object> both = groups(filter).get(0);
		assertThat(both).containsEntry("name", PRICING).containsEntry("count", 10).containsEntry("avg_ms", 300.0);

		Map<String, Object> regressed = groups(filter + "&release=" + SLOW_RELEASE).get(0);
		assertThat(regressed).containsEntry("name", PRICING).containsEntry("count", 5).containsEntry("avg_ms", 500.0);

		Map<String, Object> before = groups(filter + "&release=" + FAST_RELEASE).get(0);
		assertThat(before).containsEntry("count", 5).containsEntry("avg_ms", 100.0);
	}

	@Test
	void theReleaseFilterExcludesGroupsThatNeverRanOnIt() {
		seedReleaseFixture();

		Map<String, Object> body = leaderboard("&project=" + project + "&release=" + SLOW_RELEASE);

		assertThat(names(body)).containsExactly(PRICING);
		assertThat(body).containsEntry("distinct_groups", 1);
	}

	@Test
	void anAllTimeRequestIsClampedToThirtyDaysAndSaysSo() {
		Map<String, Object> body = leaderboard("&project=" + project);

		assertThat(body.get("range_clamped")).isEqualTo(true);
		assertThat(window(body)).isEqualTo(30 * 24 * 60);
	}

	@Test
	void aWindowWiderThanTheCapIsClampedAndExcludesWhatFallsOutsideIt() {
		Instant old = ANCHOR.minus(60, ChronoUnit.DAYS);
		partitions.ensurePartition(PartitionManager.TXN, old);
		for (int i = 0; i < SAMPLE_FLOOR; i++) {
			seedAt(old, project, "GET /api/ancient", "http.server", "production", 9999.0);
		}

		Map<String, Object> body = leaderboard("&project=" + project + "&from=" + ANCHOR.minus(90, ChronoUnit.DAYS));

		assertThat(body.get("range_clamped")).isEqualTo(true);
		assertThat(window(body)).isEqualTo(30 * 24 * 60);
		assertThat(names(body)).doesNotContain("GET /api/ancient");
		assertThat(body).containsEntry("distinct_groups", 5);
	}

	@Test
	void aWindowSlightlyWiderThanThirtyDaysIsClamped() {
		Instant to = ANCHOR.plus(1, ChronoUnit.DAYS);
		Instant from = to.minus(30, ChronoUnit.DAYS).minusSeconds(1);

		Map<String, Object> body = leaderboard("&project=" + project + "&from=" + from + "&to=" + to);

		assertThat(body.get("range_clamped")).isEqualTo(true);
		assertThat(window(body)).isEqualTo(30 * 24 * 60);
	}

	@Test
	void aWindowInsideTheCapIsNotClamped() {
		Instant from = ANCHOR.minus(1, ChronoUnit.DAYS);
		Instant to = ANCHOR.plus(1, ChronoUnit.DAYS);

		Map<String, Object> body = leaderboard("&project=" + project + "&from=" + from + "&to=" + to);

		assertThat(body.get("range_clamped")).isEqualTo(false);
		assertThat(body.get("from")).isEqualTo(from.toString());
		assertThat(body.get("to")).isEqualTo(to.toString());
	}

	@Test
	void aBackwardsWindowIsClampedToAnEmptyOne() {
		Instant from = ANCHOR.plus(1, ChronoUnit.DAYS);
		Instant to = ANCHOR.minus(1, ChronoUnit.DAYS);

		Map<String, Object> body = leaderboard("&project=" + project + "&from=" + from + "&to=" + to);

		assertThat(body.get("from")).isEqualTo(to.toString());
		assertThat(body.get("to")).isEqualTo(to.toString());
		assertThat(body.get("range_clamped")).isEqualTo(false);
		assertThat((List<?>) body.get("groups")).isEmpty();
		assertThat(body.get("distinct_groups")).isEqualTo(0);
	}

	@Test
	void theListStopsAtOneHundredGroupsAndSaysItWasCut() {
		seedWideProject(120);

		Map<String, Object> body = leaderboard("&project=" + project);

		assertThat(names(body)).hasSize(100);
		assertThat(body).containsEntry("truncated", true);
		assertThat(body).doesNotContainKey("next_cursor");
		assertThat(body).containsEntry("distinct_groups", 125);
	}

	@Test
	void aListThatFitsIsNotMarkedTruncated() {
		Map<String, Object> body = leaderboard("&project=" + project + "&environment=production");

		assertThat(body).containsEntry("truncated", false);
		assertThat(names(body)).hasSizeLessThan(100);
	}

	@Test
	void exactlyOneHundredGroupsIsNotTruncated() {
		jdbc.sql("DELETE FROM txn").update();
		jdbc.sql("DELETE FROM event").update();
		seedWideProject(100);

		Map<String, Object> body = leaderboard("&project=" + project);

		assertThat(names(body)).hasSize(100);
		assertThat(body).containsEntry("truncated", false);
		assertThat(body).containsEntry("distinct_groups", 100);
	}

	@Test
	void theDetailViewCarriesTheSameStatisticsAsTheRow() {
		Map<String, Object> row = groups("&project=" + project + "&environment=production").get(0);

		Map<String, Object> group = detail("&project=" + project + "&name=" + encode(CHECKOUT)
				+ "&op=http.server&environment=production");

		assertThat(group).containsAllEntriesOf(row);
		assertThat(group).containsEntry("count", 10).containsEntry("total_ms", 5500.0);
		assertThat(ms(group, "p95_ms")).isCloseTo(955.0, TOLERANCE);
	}

	@Test
	void theDetailViewCountsTheTransactionsWhoseTraceRecordedAnError() {
		List<String> checkout = traceIds(CHECKOUT, "http.server");
		recordError(checkout.get(0));
		recordError(checkout.get(0));
		recordError(checkout.get(1));
		recordError(traceIds(CHECKOUT, "navigation").get(0));

		Map<String, Object> body = detailBody("&project=" + project + "&name=" + encode(CHECKOUT)
				+ "&op=http.server&environment=production");

		assertThat(body).containsEntry("transactions_with_errors", 2);
	}

	@Test
	void aGroupWhoseTracesRecordedNoErrorReportsNone() {
		recordError(traceIds(CHECKOUT, "http.server").get(0));

		Map<String, Object> body = detailBody("&project=" + project + "&name=" + encode("GET /api/cart"));

		assertThat(body).containsEntry("transactions_with_errors", 0);
	}

	@Test
	void anErrorSentByAnotherProjectInTheSameTraceCounts() {
		recordError(traceIds(CHECKOUT, "http.server").get(0), otherProject);

		Map<String, Object> body = detailBody("&project=" + project + "&name=" + encode(CHECKOUT)
				+ "&op=http.server&environment=production");

		assertThat(body).containsEntry("transactions_with_errors", 1);
	}

	@Test
	void eachGroupReportsTheStartOfItsMostRecentTransaction() {
		seedTrendFixture();
		Instant latest = TREND_ANCHOR.plus(20, ChronoUnit.MINUTES);

		Map<String, Object> row = groups("&environment=" + TREND_FIXTURE).get(0);

		assertThat(row).containsEntry("name", TRENDING);
		assertThat(Instant.parse((String) row.get("last_seen"))).isEqualTo(latest);
		assertThat(Instant.parse((String) detail(trendKey()).get("last_seen"))).isEqualTo(latest);
	}

	@Test
	void anAbsentOpResolvesToTheGroupWhoseOpIsNull() {
		Map<String, Object> group = detail(
				"&project=" + project + "&name=" + encode("GET /api/cart") + "&environment=production");

		assertThat(group).containsEntry("op", null).containsEntry("count", 5).containsEntry("total_ms", 150.0);
	}

	@Test
	void aNameCarriedByTwoOpsResolvesToTheOneAskedFor() {
		String key = "&project=" + project + "&name=" + encode(CHECKOUT) + "&environment=production";

		assertThat(detail(key + "&op=http.server")).containsEntry("count", 10).containsEntry("total_ms", 5500.0);
		assertThat(detail(key + "&op=navigation")).containsEntry("count", SAMPLE_FLOOR).containsEntry("total_ms", 250.0);
	}

	@Test
	void theNameMatchesExactlyRatherThanAsASubstring() {
		assertThat(detailStatus("&project=" + project + "&name=" + encode("checkout") + "&op=http.server"))
			.isEqualTo(HttpStatus.NOT_FOUND);
	}

	@Test
	void aGroupBelowTheSampleFloorStillHasADetailView() {
		Map<String, Object> group = detail(
				"&project=" + project + "&name=" + encode("GET /api/orders/98217") + "&op=http.server");

		assertThat(group).containsEntry("count", 1).containsEntry("max_ms", 30_000.0);
	}

	@Test
	void theDetailViewHonoursTheEnvironmentFilter() {
		String key = "&project=" + project + "&name=" + encode("GET /api/staging-only") + "&op=http.server";

		assertThat(detail(key + "&environment=staging")).containsEntry("count", SAMPLE_FLOOR);
		assertThat(detailStatus(key + "&environment=production")).isEqualTo(HttpStatus.NOT_FOUND);
	}

	@Test
	void theDetailViewHonoursTheReleaseFilter() {
		seedReleaseFixture();
		String key = "&project=" + project + "&name=" + encode(PRICING) + "&op=http.server&environment="
				+ RELEASE_FIXTURE;

		assertThat(detail(key)).containsEntry("count", 10).containsEntry("avg_ms", 300.0);
		assertThat(detail(key + "&release=" + SLOW_RELEASE)).containsEntry("count", 5).containsEntry("avg_ms", 500.0);
		assertThat(detail(key + "&release=" + FAST_RELEASE)).containsEntry("count", 5).containsEntry("avg_ms", 100.0);
	}

	@Test
	void anAllTimeDetailRequestIsClampedToThirtyDaysAndSaysSo() {
		Map<String, Object> body = detailBody("&project=" + project + "&name=" + encode(CHECKOUT) + "&op=http.server");

		assertThat(body.get("range_clamped")).isEqualTo(true);
		assertThat(window(body)).isEqualTo(30 * 24 * 60);
	}

	@Test
	void aDetailWindowWiderThanTheCapExcludesWhatFallsOutsideIt() {
		Instant old = ANCHOR.minus(60, ChronoUnit.DAYS);
		partitions.ensurePartition(PartitionManager.TXN, old);
		for (int i = 0; i < SAMPLE_FLOOR; i++) {
			seedAt(old, project, "GET /api/ancient", "http.server", "production", 9999.0);
		}

		String key = "&project=" + project + "&name=" + encode("GET /api/ancient") + "&op=http.server";

		ResponseEntity<Map> empty = get(
				GROUP + "?" + (key + "&from=" + ANCHOR.minus(90, ChronoUnit.DAYS)).replaceFirst("^&", ""),
				adminCookie);
		assertThat(empty.getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
		assertThat(empty.getBody()).containsEntry("range_clamped", true).containsKeys("from", "to");
		assertThat(window(empty.getBody())).isEqualTo(30 * 24 * 60);
		assertThat(detail(key + "&from=" + old.minus(1, ChronoUnit.DAYS) + "&to=" + old.plus(1, ChronoUnit.DAYS)))
			.containsEntry("count", SAMPLE_FLOOR);
	}

	@Test
	void aDetailWindowInsideTheCapIsNotClamped() {
		Instant from = ANCHOR.minus(1, ChronoUnit.DAYS);
		Instant to = ANCHOR.plus(1, ChronoUnit.DAYS);

		Map<String, Object> body = detailBody("&project=" + project + "&name=" + encode(CHECKOUT)
				+ "&op=http.server&from=" + from + "&to=" + to);

		assertThat(body.get("range_clamped")).isEqualTo(false);
		assertThat(body.get("from")).isEqualTo(from.toString());
		assertThat(body.get("to")).isEqualTo(to.toString());
	}

	@Test
	void aWindowStartingInTheFutureIsClampedToAnEmptyOneEndingNow() {
		Instant from = Instant.now().plus(1, ChronoUnit.DAYS);

		Map<String, Object> body = leaderboard("&project=" + project + "&from=" + from);

		assertThat(body.get("from")).isEqualTo(body.get("to"));
		assertThat(Instant.parse((String) body.get("to"))).isBefore(from);
		assertThat((List<?>) body.get("groups")).isEmpty();
	}

	@Test
	void aBlankDetailNameIsRejected() {
		ResponseEntity<Map> response = get(GROUP + "?project=" + project + "&name=%20", adminCookie);

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
		assertThat(response.getBody()).containsEntry("detail", "name is required");
	}

	@Test
	void aBackwardsDetailWindowIsClampedToAnEmptyOne() {
		Instant from = ANCHOR.plus(1, ChronoUnit.DAYS);
		Instant to = ANCHOR.minus(1, ChronoUnit.DAYS);

		ResponseEntity<Map> response = get(GROUP + "?project=" + project + "&name=" + encode(CHECKOUT)
				+ "&op=http.server&from=" + from + "&to=" + to, adminCookie);

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
		assertThat(response.getBody()).containsEntry("from", to.toString()).containsEntry("to", to.toString());
	}

	@Test
	void theProjectIsPartOfTheKeyRatherThanAFilterOverIt() {
		assertThat(detailStatus("&project=" + otherProject + "&name=" + encode(CHECKOUT) + "&op=http.server"))
			.isEqualTo(HttpStatus.NOT_FOUND);
	}

	@Test
	void aMemberCanReadTheDetailView() {
		createUser("detail-member@test.local", "member-password", "member");
		String memberCookie = login("detail-member@test.local", "member-password");

		ResponseEntity<Map> response = get(
				GROUP + "?project=" + project + "&name=" + encode(CHECKOUT) + "&op=http.server", memberCookie);

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
		assertThat(response.getBody()).containsKey("group");
	}

	@Test
	void theDetailViewRequiresASession() {
		assertThat(rest.getForEntity(url(GROUP + "?project=" + project + "&name=x"), String.class).getStatusCode())
			.isEqualTo(HttpStatus.UNAUTHORIZED);
	}

	@Test
	void theBucketWidthIsChosenByTheLadderForTheRequestedRange() {
		String key = "&project=" + project + "&name=" + encode(CHECKOUT) + "&op=http.server";

		assertThat(trend(key).get("bucket_seconds")).isEqualTo(6 * 60 * 60);
		assertThat(trend(key + over(TREND_ANCHOR, 24 * 60)).get("bucket_seconds")).isEqualTo(15 * 60);
		assertThat(trend(key + over(TREND_ANCHOR, 60)).get("bucket_seconds")).isEqualTo(60);
	}

	@Test
	void theTrendCarriesBucketedPercentilesAndCounts() {
		seedTrendFixture();

		Map<String, Object> body = detailBody(trendKey() + over(TREND_ANCHOR, 60));
		List<Map<String, Object>> points = points(body);

		assertThat(points).hasSize(3);
		assertThat(points).extracting(p -> p.get("start"))
			.containsExactly(TREND_ANCHOR.toString(), TREND_ANCHOR.plus(10, ChronoUnit.MINUTES).toString(),
					TREND_ANCHOR.plus(20, ChronoUnit.MINUTES).toString());
		assertThat(points).extracting(p -> p.get("count")).containsExactly(5, 5, 5);

		assertThat(ms(points.get(0), "p50_ms")).isCloseTo(100.0, TOLERANCE);
		assertThat(ms(points.get(0), "p95_ms")).isCloseTo(100.0, TOLERANCE);
		assertThat(ms(points.get(1), "p50_ms")).isCloseTo(100.0, TOLERANCE);
		assertThat(ms(points.get(1), "p95_ms")).isCloseTo(820.0, TOLERANCE);
		assertThat(ms(points.get(2), "p50_ms")).isCloseTo(500.0, TOLERANCE);
		assertThat(ms(points.get(2), "p95_ms")).isCloseTo(500.0, TOLERANCE);

		assertThat(points.get(0)).doesNotContainKey("p99_ms");
	}

	@Test
	void theTrendCoversExactlyTheTransactionsTheStatisticsDo() {
		seedTrendFixture();

		Map<String, Object> body = detailBody(trendKey() + over(TREND_ANCHOR, 60));
		List<Map<String, Object>> points = points(body);

		long bucketed = points.stream().mapToLong(p -> ((Number) p.get("count")).longValue()).sum();
		assertThat(bucketed).isEqualTo(((Number) group(body).get("count")).longValue());
	}

	@Test
	void theTrendReportsItsGridWithoutWideningTheWindow() {
		seedTrendFixture();
		Instant from = TREND_ANCHOR.plusSeconds(90);

		Map<String, Object> body = detailBody(
				trendKey() + "&from=" + from + "&to=" + TREND_ANCHOR.plus(1, ChronoUnit.HOURS));
		Map<String, Object> trend = cast(body.get("trend"));

		assertThat(body.get("from")).isEqualTo(from.toString());
		assertThat(trend.get("from")).isEqualTo(TREND_ANCHOR.plusSeconds(60).toString());
		assertThat(points(body)).hasSize(2);
		assertThat(group(body).get("count")).isEqualTo(10);
	}

	@Test
	void aMemberCanReadTheLeaderboard() {
		createUser("member@test.local", "member-password", "member");
		String memberCookie = login("member@test.local", "member-password");

		ResponseEntity<Map> response = get(GROUPS + "?project=" + project, memberCookie);

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
		assertThat(response.getBody()).containsKey("groups");
	}

	@Test
	void theLeaderboardRequiresASession() {
		assertThat(rest.getForEntity(url(GROUPS), String.class).getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
	}

	private void seedWideProject(int count) {
		for (int i = 0; i < count; i++) {
			for (int sample = 0; sample < SAMPLE_FLOOR; sample++) {
				seed(project, "GET /api/wide/" + i, "http.server", "production", 2000.0);
			}
		}
	}

	private void seedSortFixture() {
		for (int i = 0; i < 40; i++) {
			seed(project, HOT, "http.server", SORT_FIXTURE, 200.0);
		}
		for (int i = 0; i < 8; i++) {
			seed(project, SLOW, "http.server", SORT_FIXTURE, 300.0);
		}
		for (int i = 0; i < 9; i++) {
			seed(project, SPIKY, "http.server", SORT_FIXTURE, 10.0);
		}
		seed(project, SPIKY, "http.server", SORT_FIXTURE, 1000.0);
	}

	private void seedReleaseFixture() {
		for (int i = 0; i < SAMPLE_FLOOR; i++) {
			seedRelease(FAST_RELEASE, PRICING, 100.0);
			seedRelease(SLOW_RELEASE, PRICING, 500.0);
		}
	}

	private void seedTrendFixture() {
		for (int i = 0; i < SAMPLE_FLOOR; i++) {
			seedAt(TREND_ANCHOR, project, TRENDING, "http.server", TREND_FIXTURE, 100.0);
			seedAt(TREND_ANCHOR.plus(20, ChronoUnit.MINUTES), project, TRENDING, "http.server", TREND_FIXTURE, 500.0);
		}
		Instant tail = TREND_ANCHOR.plus(10, ChronoUnit.MINUTES);
		for (int i = 0; i < SAMPLE_FLOOR - 1; i++) {
			seedAt(tail, project, TRENDING, "http.server", TREND_FIXTURE, 100.0);
		}
		seedAt(tail, project, TRENDING, "http.server", TREND_FIXTURE, 1000.0);
	}

	private String trendKey() {
		return "&project=" + project + "&name=" + encode(TRENDING) + "&op=http.server&environment=" + TREND_FIXTURE;
	}

	private String over(Instant start, long minutes) {
		return "&from=" + start + "&to=" + start.plus(minutes, ChronoUnit.MINUTES);
	}

	private Map<String, Object> trend(String key) {
		return cast(detailBody(key).get("trend"));
	}

	private List<Map<String, Object>> points(Map<String, Object> body) {
		Map<String, Object> trend = cast(body.get("trend"));
		return cast(trend.get("points"));
	}

	private Map<String, Object> group(Map<String, Object> body) {
		return cast(body.get("group"));
	}

	private void seed(long projectId, String name, String op, String environment, double durationMs) {
		seedAt(ANCHOR, projectId, name, op, environment, null, durationMs);
	}

	private void seedRelease(String release, String name, double durationMs) {
		seedAt(ANCHOR, project, name, "http.server", RELEASE_FIXTURE, release, durationMs);
	}

	private void seedAt(Instant start, long projectId, String name, String op, String environment, double durationMs) {
		seedAt(start, projectId, name, op, environment, null, durationMs);
	}

	private void seedAt(Instant start, long projectId, String name, String op, String environment, String release,
			double durationMs) {
		jdbc.sql("""
				INSERT INTO txn (id, project_id, environment, release, trace_id, span_id, name, op, start_ts, end_ts,
				                 duration_ms, status)
				VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ok')
				""")
			.param(UUID.randomUUID())
			.param(projectId)
			.param(environment)
			.param(release)
			.param(UUID.randomUUID().toString().replace("-", ""))
			.param(UUID.randomUUID().toString().replace("-", "").substring(0, 16))
			.param(name)
			.param(op)
			.param(java.sql.Timestamp.from(start))
			.param(java.sql.Timestamp.from(start.plusMillis((long) durationMs)))
			.param(durationMs)
			.update();
	}

	private List<String> traceIds(String name, String op) {
		return jdbc.sql("SELECT trace_id FROM txn WHERE name = ? AND op = ? ORDER BY duration_ms, id")
			.param(name)
			.param(op)
			.query(String.class)
			.list();
	}

	private void recordError(String traceId) {
		recordError(traceId, project);
	}

	private void recordError(String traceId, long projectId) {
		jdbc.sql("""
				INSERT INTO event (id, project_id, issue_id, environment, "timestamp", trace_id, level, data)
				VALUES (?, ?, 1, 'production', ?, ?, 'error', '{}'::jsonb)
				""")
			.param(UUID.randomUUID())
			.param(projectId)
			.param(java.sql.Timestamp.from(ANCHOR))
			.param(traceId)
			.update();
	}

	private double ms(Map<String, Object> group, String field) {
		return ((Number) group.get(field)).doubleValue();
	}

	private List<Map<String, Object>> groups(String filter) {
		return cast(leaderboard(filter).get("groups"));
	}

	private Map<String, Object> detail(String key) {
		return cast(detailBody(key).get("group"));
	}

	private Map<String, Object> detailBody(String key) {
		ResponseEntity<Map> response = get(GROUP + "?" + key.replaceFirst("^&", ""), adminCookie);
		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
		return cast(response.getBody());
	}

	private HttpStatusCode detailStatus(String key) {
		return get(GROUP + "?" + key.replaceFirst("^&", ""), adminCookie).getStatusCode();
	}

	private String encode(String value) {
		return java.net.URLEncoder.encode(value, java.nio.charset.StandardCharsets.UTF_8);
	}

	private Map<String, Object> leaderboard(String filter) {
		ResponseEntity<Map> response = get(GROUPS + "?" + filter.replaceFirst("^&", ""), adminCookie);
		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
		return cast(response.getBody());
	}

	private List<String> names(Map<String, Object> body) {
		return this.<List<Map<String, Object>>>cast(body.get("groups")).stream().map(g -> (String) g.get("name")).toList();
	}

	private long window(Map<String, Object> body) {
		Instant from = Instant.parse((String) body.get("from"));
		Instant to = Instant.parse((String) body.get("to"));
		return Duration.between(from, to).toMinutes();
	}

	private void createUser(String email, String password, String role) {
		users.create(email, password, role);
	}

	private ResponseEntity<Map> get(String path, String cookie) {
		HttpHeaders headers = new HttpHeaders();
		headers.set(HttpHeaders.COOKIE, cookie);
		return rest.exchange(URI.create(url(path)), HttpMethod.GET, new HttpEntity<>(headers), Map.class);
	}

	private String login(String email, String password) {
		return TestSessions.login(rest, port, email, password);
	}

	@SuppressWarnings("unchecked")
	private <T> T cast(Object value) {
		return (T) value;
	}

	private String url(String path) {
		return "http://localhost:" + port + path;
	}

}
