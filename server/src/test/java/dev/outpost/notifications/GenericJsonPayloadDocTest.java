package dev.outpost.notifications;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

class GenericJsonPayloadDocTest {

	private static final Path PAYLOAD_DOC = Path.of("../docs/notifications/generic-json-payload.md");

	private static final String DOC_BASE_URL = "https://outpost.example.com";

	private static final Pattern JSON_BLOCK = Pattern.compile("```json\\n(.*?)\\n```", Pattern.DOTALL);

	private static final ObjectMapper mapper = new ObjectMapper();

	private static final NotificationContext SHOP = new NotificationContext("Shop", "shop", null);

	private static Map<String, JsonNode> documentedPayloadsByType;

	private final GenericJsonFormatter formatter = new GenericJsonFormatter(new ObjectMapper());

	private final NotificationLinks links = new NotificationLinks(DOC_BASE_URL);

	@BeforeAll
	static void readDoc() throws IOException {
		documentedPayloadsByType = new LinkedHashMap<>();
		Matcher block = JSON_BLOCK.matcher(Files.readString(PAYLOAD_DOC, StandardCharsets.UTF_8));
		while (block.find()) {
			JsonNode payload = mapper.readTree(block.group(1));
			documentedPayloadsByType.put(payload.get("type").asString(), payload);
		}
	}

	@Test
	void documentsExactlyTheKnownTypes() {
		assertThat(documentedPayloadsByType)
			.containsOnlyKeys("new_issue", "incident_started", "incident_resolved", "test");
	}

	@Test
	void newIssueExampleMatchesWhatOutpostSends() {
		assertDocumented(new NotificationOccurrence.NewIssue(42, 100,
				"TypeError: Cannot read properties of undefined (reading 'user')", "main.js in handleClick",
				"production", Instant.parse("2026-07-20T10:00:00Z")), SHOP);
	}

	@Test
	void incidentStartedExampleMatchesWhatOutpostSends() {
		assertDocumented(new NotificationOccurrence.IncidentStarted(42, 9, "https://shop.example.com/health",
				"production", "HTTP 503", Instant.parse("2026-07-20T10:00:00Z")), SHOP);
	}

	@Test
	void incidentResolvedExampleMatchesWhatOutpostSends() {
		assertDocumented(new NotificationOccurrence.IncidentResolved(42, 9, "https://shop.example.com/health",
				"production", Instant.parse("2026-07-20T10:00:00Z"), Instant.parse("2026-07-20T12:05:30Z"),
				Duration.ofHours(2).plusMinutes(5).plusSeconds(30)), SHOP);
	}

	@Test
	void testExampleMatchesWhatOutpostSends() {
		assertDocumented(new NotificationOccurrence.Test(4, "Ops JSON", Instant.parse("2026-07-20T10:00:00Z")),
				new NotificationContext(null, null, null));
	}

	private void assertDocumented(NotificationOccurrence occurrence, NotificationContext project) {
		NotificationContext context = new NotificationContext(project.projectName(), project.projectSlug(),
				links.forOccurrence(occurrence));
		JsonNode sent = mapper.readTree(formatter.format(occurrence, context));

		assertThat(sent).isEqualTo(documentedPayloadsByType.get(occurrence.triggerType()));
	}
}
