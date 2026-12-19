package dev.outpost.query;

import static org.assertj.core.api.Assertions.assertThat;

import ch.qos.logback.classic.Level;
import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.slf4j.LoggerFactory;
import org.springframework.http.server.ServletServerHttpRequest;
import org.springframework.http.server.ServletServerHttpResponse;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.web.servlet.HandlerMapping;

class QueryLogTest {

	record Answer(List<String> groups, boolean truncated) {
	}

	private final Logger logger = (Logger) LoggerFactory.getLogger(QueryLog.class);

	private final ListAppender<ILoggingEvent> lines = new ListAppender<>();

	private final MockHttpServletRequest request = new MockHttpServletRequest("GET", "/api/internal/issues");

	private Level levelBefore;

	@BeforeEach
	void listen() {
		levelBefore = logger.getLevel();
		logger.setLevel(Level.DEBUG);
		lines.start();
		logger.addAppender(lines);
		request.setAttribute(HandlerMapping.BEST_MATCHING_PATTERN_ATTRIBUTE, "/api/internal/issues");
	}

	@AfterEach
	void stopListening() {
		logger.detachAppender(lines);
		logger.setLevel(levelBefore);
	}

	@Test
	void describesAQueryByCountsAndFilterNamesOnly() {
		request.setParameter("project", "3,4", "4");
		request.setParameter("query", "private search");
		request.setParameter("environment", "private-env");
		request.setParameter("status", "");
		request.setParameter("surprise", "private surprise");
		request.setParameter("from", "2026-12-01T00:00:00Z");
		request.setParameter("to", "2026-12-02T00:00:00Z");

		String line = lineFor(Map.of("issues", List.of("private title", "b"), "next_cursor", "private-cursor"));

		assertThat(line).isEqualTo("GET /api/internal/issues answered 200: returned {issues=2}, more true, 2 projects, "
				+ "range PT24H, filters [environment, query]");
	}

	@Test
	void readsRecordsAndPlainLists() {
		assertThat(lineFor(new Answer(List.of("a"), true))).contains("returned {groups=1}, more true", "range unbounded");
		assertThat(lineFor(List.of("a", "b", "c"))).contains("returned {rows=3}, more false");
	}

	@Test
	void theLastPageAndAnEmptyBodyHaveNoMore() {
		Map<String, Object> lastPage = new HashMap<>();
		lastPage.put("logs", List.of());
		lastPage.put("next_cursor", null);

		assertThat(lineFor(lastPage)).contains("returned {logs=0}, more false");
		assertThat(lineFor(null)).contains("returned {}, more false");
	}

	@Test
	void anUnreadableRangeDoesNotDisturbTheAnswer() {
		request.setParameter("from", "private nonsense");

		assertThat(lineFor(List.of())).startsWith("could not describe a query").doesNotContain("nonsense");
	}

	private String lineFor(Object body) {
		Object written = new QueryLog().beforeBodyWrite(body, null, null, null, new ServletServerHttpRequest(request),
				new ServletServerHttpResponse(new MockHttpServletResponse()));
		assertThat(written).isSameAs(body);
		return lines.list.getLast().getFormattedMessage();
	}
}
