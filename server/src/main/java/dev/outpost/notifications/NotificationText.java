package dev.outpost.notifications;

import java.time.Duration;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ObjectNode;

final class NotificationText {

	private NotificationText() {
	}

	static String humanDuration(Duration downtime) {
		long seconds = Math.max(0, downtime.toSeconds());
		long hours = seconds / 3600;
		long minutes = (seconds % 3600) / 60;
		long secs = seconds % 60;
		StringBuilder out = new StringBuilder();
		if (hours > 0) {
			out.append(hours).append("h ");
		}
		if (hours > 0 || minutes > 0) {
			out.append(minutes).append("m ");
		}
		out.append(secs).append('s');
		return out.toString();
	}

	static String serialize(ObjectMapper mapper, ObjectNode root) {
		try {
			return mapper.writeValueAsString(root);
		}
		catch (JacksonException e) {
			throw new IllegalStateException("notification payload not serializable", e);
		}
	}
}
