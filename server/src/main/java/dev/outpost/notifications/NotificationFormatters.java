package dev.outpost.notifications;

import java.util.List;
import java.util.Map;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.springframework.stereotype.Component;

@Component
public class NotificationFormatters {

	private final Map<String, NotificationFormatter> byType;

	public NotificationFormatters(List<NotificationFormatter> formatters) {
		this.byType = formatters.stream()
			.collect(Collectors.toUnmodifiableMap(NotificationFormatter::channelType, Function.identity()));
	}

	public String format(String channelType, NotificationOccurrence occurrence, NotificationContext context) {
		NotificationFormatter formatter = byType.get(channelType);
		if (formatter == null) {
			throw new IllegalArgumentException("no notification formatter for channel type: " + channelType);
		}
		return formatter.format(occurrence, context);
	}
}
