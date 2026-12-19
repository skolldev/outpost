package dev.outpost.selfmonitoring;

import static org.assertj.core.api.Assertions.assertThat;

import io.sentry.Breadcrumb;
import io.sentry.Hint;
import io.sentry.SentryEvent;
import io.sentry.protocol.Message;
import io.sentry.protocol.Request;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.security.authorization.AuthorizationDeniedException;

class RequestScrubberTest {

	private final RequestScrubber scrubber = new RequestScrubber();

	@Test
	void keepsOnlyTheMethodAndAUrlWithoutSearchTextOrSecrets() {
		Request request = new Request();
		request.setMethod("GET");
		request.setUrl("http://outpost.test/reset/s3cret?query=private");
		request.setQueryString("query=private");
		request.setCookies("session=s3cret");
		request.setHeaders(Map.of("Authorization", "Bearer s3cret"));
		SentryEvent event = new SentryEvent();
		event.setRequest(request);
		event.setBreadcrumbs(List.of(Breadcrumb.http("/invite/s3cret", "GET")));

		Request sent = scrubber.process(event, new Hint()).getRequest();

		assertThat(sent.getMethod()).isEqualTo("GET");
		assertThat(sent.getUrl()).isEqualTo("http://outpost.test/reset/:secret");
		assertThat(sent.getQueryString()).isNull();
		assertThat(sent.getCookies()).isNull();
		assertThat(sent.getHeaders()).isNull();
		assertThat(event.getBreadcrumbs().getFirst().getData("url")).isEqualTo("/invite/:secret");
	}

	@Test
	void aRefusedPermissionIsNotAnIssue() {
		assertThat(scrubber.process(new SentryEvent(new AuthorizationDeniedException("Access Denied")), new Hint()))
			.isNull();
	}

	@Test
	void tomcatRepeatingAControllerFailureIsNotASecondIssue() {
		assertThat(scrubber.process(tomcatLogged("threw exception [Request processing failed: boom]"), new Hint()))
			.isNull();
	}

	@Test
	void aFailureOnlyTomcatSawIsKept() {
		assertThat(scrubber.process(tomcatLogged("threw exception"), new Hint())).isNotNull();
	}

	private static SentryEvent tomcatLogged(String text) {
		Message message = new Message();
		message.setFormatted(text);
		SentryEvent event = new SentryEvent(new IllegalStateException("boom"));
		event.setLogger("org.apache.catalina.core.ContainerBase.[Tomcat].[localhost].[/].[dispatcherServlet]");
		event.setMessage(message);
		return event;
	}
}
