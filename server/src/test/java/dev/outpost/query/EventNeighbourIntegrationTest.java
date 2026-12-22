package dev.outpost.query;

import static org.assertj.core.api.Assertions.assertThat;

import dev.outpost.TestcontainersConfiguration;
import dev.outpost.db.PartitionManager;
import dev.outpost.pipeline.EventStore;
import dev.outpost.pipeline.ProcessedEvent;
import dev.outpost.support.HttpTestClient;
import dev.outpost.support.PlanFacts;
import dev.outpost.support.TestSessions;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.IntStream;
import java.util.stream.Stream;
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
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.simple.JdbcClient;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
		"outpost.admin.email=admin@test.local", "outpost.admin.password=test-password" })
@Import(TestcontainersConfiguration.class)
class EventNeighbourIntegrationTest {

	private static final Instant START = Instant.now().minus(2, ChronoUnit.DAYS).truncatedTo(ChronoUnit.HOURS);

	private static final int EVENTS_OUTSIDE_THE_FILTER = 2_000;

	@LocalServerPort
	int port;

	@Autowired
	JdbcClient jdbc;

	@Autowired
	EventStore store;

	final HttpTestClient rest = new HttpTestClient();

	long projectId;
	String sessionCookie;

	@BeforeEach
	void setUp() {
		jdbc.sql("DELETE FROM event").update();
		jdbc.sql("DELETE FROM issue").update();
		jdbc.sql("DELETE FROM project").update();
		projectId = jdbc.sql("INSERT INTO project (slug, name) VALUES ('neighbours', 'Neighbours') RETURNING id")
			.query(Long.class)
			.single();
		sessionCookie = TestSessions.login(rest, port, "admin@test.local", "test-password");
	}

	@Test
	void withoutAnEnvironmentTheNeighboursAreTheClosestInAnyEnvironment() {
		ProcessedEvent older = event("prod", 1);
		ProcessedEvent shown = event("staging", 2);
		ProcessedEvent newer = event("qa", 3);
		store.store(List.of(event("staging", 0), older, shown, newer, event("staging", 4)));

		assertNeighbours(get(shown, ""), older, newer);
	}

	@Test
	void anEnvironmentSkipsTheCloserEventsOutsideIt() {
		ProcessedEvent older = event("staging", 1);
		ProcessedEvent shown = event("staging", 3);
		ProcessedEvent newer = event("staging", 5);
		store.store(List.of(event("staging", 0), older, event("prod", 2), shown, event("prod", 4), newer,
				event("staging", 6)));

		assertNeighbours(get(shown, "?environment=staging"), older, newer);
	}

	@Test
	void severalEnvironmentsOfferTheClosestEventInAnyOfThem() {
		ProcessedEvent older = event("qa", 2);
		ProcessedEvent shown = event("staging", 4);
		ProcessedEvent newer = event("qa", 6);
		store.store(List.of(event("staging", 1), older, event("prod", 3), shown, event("prod", 5), newer,
				event("staging", 7)));

		assertNeighbours(get(shown, "?environment=staging&environment=qa"), older, newer);
	}

	@Test
	void anEventOutsideTheEnvironmentIsStillReturnedWithNeighboursInsideIt() {
		ProcessedEvent older = event("staging", 0);
		ProcessedEvent shown = event("prod", 2);
		ProcessedEvent newer = event("staging", 4);
		store.store(List.of(older, event("prod", 1), shown, event("prod", 3), newer));

		Map<String, Object> body = get(shown, "?environment=staging");

		assertThat(body).containsEntry("environment", "prod");
		assertNeighbours(body, older, newer);
	}

	@Test
	void anEnvironmentWithNothingElseLeavesNoNeighbours() {
		ProcessedEvent shown = event("staging", 1);
		store.store(List.of(event("prod", 0), shown, event("prod", 2)));

		assertNeighbours(get(shown, "?environment=staging"), null, null);
		assertNeighbours(get(shown, "?environment=never-seen"), null, null);
	}

	@Test
	void eventsAtTheSameInstantAreSteppedThroughByIdInsideTheEnvironment() {
		ProcessedEvent first = eventWithId("00000000-0000-0000-0000-000000000001", "staging");
		ProcessedEvent second = eventWithId("00000000-0000-0000-0000-000000000003", "staging");
		ProcessedEvent third = eventWithId("00000000-0000-0000-0000-000000000005", "staging");
		store.store(List.of(third, first, eventWithId("00000000-0000-0000-0000-000000000002", "prod"), second,
				eventWithId("00000000-0000-0000-0000-000000000004", "prod")));

		assertNeighbours(get(second, "?environment=staging"), first, third);
		assertNeighbours(get(third, "?environment=staging"), second, null);
	}

	@Test
	void theWalkStartsAtTheEnvironmentsOwnLastEventRatherThanTheIssues() {
		ProcessedEvent older = event("staging", 0);
		ProcessedEvent oldest = event("staging", -1);
		ProcessedEvent last = event("staging", 1);
		List<ProcessedEvent> outside = outsideTheFilterAfter(last);
		store.store(Stream.concat(Stream.of(oldest, older, last), outside.stream()).toList());
		jdbc.sql("ANALYZE event").update();

		assertThat(rowsRead(last, true)).as("no Newer Event in the Environment").isLessThanOrEqualTo(1);
		assertThat(rowsRead(outside.getLast(), false)).as("Older from the Issue's newest Event")
			.isLessThanOrEqualTo(3);
	}

	private List<ProcessedEvent> outsideTheFilterAfter(ProcessedEvent event) {
		return IntStream.rangeClosed(1, EVENTS_OUTSIDE_THE_FILTER)
			.mapToObj(second -> event(UUID.randomUUID(), "prod", event.timestamp().plusSeconds(second)))
			.toList();
	}

	private long rowsRead(ProcessedEvent from, boolean newer) {
		PlanFacts facts = QueryPlans
			.neighbour(issueId(), from.timestamp(), from.id(), newer, List.of("staging"))
			.explain(jdbc);
		return QueryGuard.rowsRead(facts, PartitionManager.EVENT);
	}

	private static void assertNeighbours(Map<String, Object> body, ProcessedEvent older, ProcessedEvent newer) {
		assertThat(body).containsEntry("prev_event_id", idOf(older)).containsEntry("next_event_id", idOf(newer));
	}

	private static String idOf(ProcessedEvent event) {
		return event == null ? null : event.id().toString();
	}

	private long issueId() {
		return jdbc.sql("SELECT id FROM issue WHERE project_id = ?").param(projectId).query(Long.class).single();
	}

	private ProcessedEvent event(String environment, int minute) {
		return event(UUID.randomUUID(), environment, START.plus(minute, ChronoUnit.MINUTES));
	}

	private ProcessedEvent eventWithId(String id, String environment) {
		return event(UUID.fromString(id), environment, START);
	}

	private ProcessedEvent event(UUID id, String environment, Instant timestamp) {
		return new ProcessedEvent(id, projectId, environment, null, timestamp, null, "error", "boom",
				"RuntimeException", "checkout", "app.main", "checkout", null, "{}", null, null);
	}

	@SuppressWarnings("unchecked")
	private Map<String, Object> get(ProcessedEvent event, String query) {
		HttpHeaders headers = new HttpHeaders();
		headers.set(HttpHeaders.COOKIE, sessionCookie);
		ResponseEntity<Map> response = rest.exchange(
				"http://localhost:" + port + "/api/internal/events/" + event.id() + query, HttpMethod.GET,
				new HttpEntity<>(headers), Map.class);
		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
		return response.getBody();
	}
}
