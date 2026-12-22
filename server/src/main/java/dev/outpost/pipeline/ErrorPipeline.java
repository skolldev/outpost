package dev.outpost.pipeline;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;
import dev.outpost.db.StorableText;
import dev.outpost.ingest.IngestItem;
import dev.outpost.symbolication.Symbolicator;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.time.Instant;
import java.util.Base64;
import java.util.UUID;
import java.util.zip.GZIPOutputStream;
import org.springframework.stereotype.Component;

@Component
public class ErrorPipeline {

	private static final int TITLE_MESSAGE_PREFIX = 120;

	private final ObjectMapper mapper;
	private final Symbolicator symbolicator;

	public ErrorPipeline(ObjectMapper mapper, Symbolicator symbolicator) {
		this.mapper = mapper;
		this.symbolicator = symbolicator;
	}

	public ProcessedEvent process(IngestItem.ErrorEvent item) {
		byte[] rawGzip = gzip(item.event());
		ObjectNode event = (ObjectNode) StorableText.withoutNul(item.event()).deepCopy();
		String symbolicationStatus = symbolicator.symbolicate(event, item.projectId());
		JsonNode data = withAttachments(event, item);

		UUID id = parseEventId(event.path("event_id").asString(null));
		String environment = event.hasNonNull("environment") && !event.get("environment").asString().isBlank()
				? event.get("environment").asString() : "production";
		String sentRelease = event.path("release").asString(null);
		String release = Releases.isNamed(sentRelease) ? sentRelease : null;
		Instant timestamp = Timestamps.clamp(Timestamps.parse(event.get("timestamp")), item.receivedAt());
		String traceId = event.path("contexts").path("trace").path("trace_id").asString(null);
		String level = event.path("level").asString("error");
		String message = EventFields.message(event);

		JsonNode primary = EventFields.primaryException(event);
		String exceptionType = primary != null ? primary.path("type").asString(null) : null;
		String title = title(primary, message, level);
		String culprit = culprit(event, primary);
		String fingerprint = Fingerprinter.fingerprint(event);
		String userIdent = userIdent(event.path("user"));

		return new ProcessedEvent(id, item.projectId(), environment, release, timestamp, traceId, level, message,
				exceptionType, title, culprit, fingerprint, userIdent, mapper.writeValueAsString(data), rawGzip,
				symbolicationStatus);
	}

	private String title(JsonNode primary, String message, String level) {
		if (primary != null) {
			String type = primary.path("type").asString("Error");
			String value = primary.path("value").asString("");
			return value.isBlank() ? type : type + ": " + prefix(value);
		}
		if (message != null && !message.isBlank()) {
			return prefix(message);
		}
		return "<unlabeled event: " + level + ">";
	}

	private static String prefix(String text) {
		String firstLine = text.lines().findFirst().orElse(text);
		return firstLine.length() <= TITLE_MESSAGE_PREFIX ? firstLine
				: firstLine.substring(0, TITLE_MESSAGE_PREFIX) + "…";
	}

	private String culprit(JsonNode event, JsonNode primary) {
		if (event.hasNonNull("transaction")) {
			return event.get("transaction").asString();
		}
		if (primary != null) {
			JsonNode frames = primary.path("stacktrace").path("frames");
			if (frames.isArray()) {
				for (int i = frames.size() - 1; i >= 0; i--) {
					JsonNode frame = frames.get(i);
					if (frame.path("in_app").asBoolean(false)) {
						return frameLabel(frame);
					}
				}
				if (!frames.isEmpty()) {
					return frameLabel(frames.get(frames.size() - 1));
				}
			}
		}
		return null;
	}

	private String frameLabel(JsonNode frame) {
		String location = frame.hasNonNull("module") ? frame.get("module").asString()
				: frame.path("filename").asString("");
		String function = frame.path("function").asString("");
		return function.isBlank() ? location : location + " in " + function;
	}

	private String userIdent(JsonNode user) {
		for (String field : new String[] { "id", "email", "username", "ip_address" }) {
			if (user.hasNonNull(field)) {
				return user.get(field).asString();
			}
		}
		return null;
	}

	private JsonNode withAttachments(JsonNode event, IngestItem.ErrorEvent item) {
		if (item.attachments().isEmpty() || !event.isObject()) {
			return event;
		}
		ObjectNode copy = (ObjectNode) event.deepCopy();
		ArrayNode attachments = copy.putArray("_outpost_attachments");
		for (IngestItem.Attachment attachment : item.attachments()) {
			attachments.addObject()
				.put("filename", StorableText.withoutNul(attachment.filename()))
				.put("content_type", StorableText.withoutNul(attachment.contentType()))
				.put("size", attachment.content().length)
				.put("data", Base64.getEncoder().encodeToString(attachment.content()));
		}
		return copy;
	}

	private UUID parseEventId(String eventId) {
		if (eventId != null) {
			String hex = eventId.replace("-", "");
			if (hex.length() == 32) {
				try {
					return new UUID(Long.parseUnsignedLong(hex.substring(0, 16), 16),
							Long.parseUnsignedLong(hex.substring(16), 16));
				}
				catch (NumberFormatException ignored) {
				}
			}
		}
		return UUID.randomUUID();
	}

	private byte[] gzip(JsonNode event) {
		try {
			ByteArrayOutputStream out = new ByteArrayOutputStream();
			try (GZIPOutputStream gzipOut = new GZIPOutputStream(out)) {
				mapper.writeValue(gzipOut, event);
			}
			return out.toByteArray();
		}
		catch (IOException e) {
			throw new UncheckedIOException(e);
		}
	}
}
