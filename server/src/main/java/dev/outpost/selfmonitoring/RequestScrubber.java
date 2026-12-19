package dev.outpost.selfmonitoring;

import io.sentry.Breadcrumb;
import io.sentry.EventProcessor;
import io.sentry.Hint;
import io.sentry.SentryBaseEvent;
import io.sentry.SentryEvent;
import io.sentry.protocol.Request;
import io.sentry.protocol.SentryTransaction;
import java.util.regex.Pattern;
import org.springframework.security.access.AccessDeniedException;

class RequestScrubber implements EventProcessor {

	private static final Pattern SECRET_LINK = Pattern.compile("/(invite|reset)/[^/?#]+");

	@Override
	public SentryEvent process(SentryEvent event, Hint hint) {
		if (event.getThrowable() instanceof AccessDeniedException || repeatsACapturedControllerFailure(event)) {
			return null;
		}
		return scrub(event);
	}

	private static boolean repeatsACapturedControllerFailure(SentryEvent event) {
		return event.getLogger() != null && event.getLogger().startsWith("org.apache.catalina.core.")
				&& event.getMessage() != null && event.getMessage().getFormatted() != null
				&& event.getMessage().getFormatted().contains("[Request processing failed: ");
	}

	@Override
	public SentryTransaction process(SentryTransaction transaction, Hint hint) {
		return scrub(transaction);
	}

	private static <T extends SentryBaseEvent> T scrub(T event) {
		Request received = event.getRequest();
		if (received != null) {
			Request kept = new Request();
			kept.setMethod(received.getMethod());
			kept.setUrl(withoutSecrets(received.getUrl()));
			event.setRequest(kept);
		}
		if (event.getBreadcrumbs() != null) {
			event.getBreadcrumbs().forEach(RequestScrubber::scrub);
		}
		return event;
	}

	private static void scrub(Breadcrumb breadcrumb) {
		if (breadcrumb.getData("url") instanceof String url) {
			breadcrumb.setData("url", withoutSecrets(url));
		}
	}

	static String withoutSecrets(String url) {
		if (url == null) {
			return null;
		}
		int query = url.indexOf('?');
		return SECRET_LINK.matcher(query < 0 ? url : url.substring(0, query)).replaceAll("/$1/:secret");
	}
}
