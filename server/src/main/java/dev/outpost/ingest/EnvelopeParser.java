package dev.outpost.ingest;

import dev.outpost.config.RequestBodyJson;
import dev.outpost.logging.LogThrottle;
import tools.jackson.core.JacksonException;
import tools.jackson.core.JsonParser;
import tools.jackson.core.JsonToken;
import tools.jackson.core.ObjectReadContext;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.PushbackInputStream;
import java.time.Duration;
import java.util.function.Consumer;
import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

@Component
public class EnvelopeParser {

	private static final Logger log = LoggerFactory.getLogger(EnvelopeParser.class);

	public static final int MAX_ITEM_BYTES = 1024 * 1024;

	static final int MAX_HEADER_BYTES_BEFORE_THE_KEY_IS_KNOWN = 16 * 1024;

	private final LogThrottle oversizedAttachments = new LogThrottle(Duration.ofMinutes(10));

	private final ObjectMapper mapper;

	public EnvelopeParser(ObjectMapper mapper) {
		this.mapper = mapper;
	}

	public @Nullable String dsn(InputStream input) throws IOException {
		byte[] start = input.readNBytes(MAX_HEADER_BYTES_BEFORE_THE_KEY_IS_KNOWN + 1);
		int lineLength = 0;
		while (lineLength < start.length && start[lineLength] != '\n') {
			lineLength++;
		}
		if (lineLength > MAX_HEADER_BYTES_BEFORE_THE_KEY_IS_KNOWN) {
			throw new OversizeException(
					"envelope header exceeds " + MAX_HEADER_BYTES_BEFORE_THE_KEY_IS_KNOWN + " bytes");
		}
		String dsn = null;
		try (JsonParser header = RequestBodyJson.REMEMBERS_NO_PROPERTY_NAMES
			.createParser(ObjectReadContext.empty(), start, 0, lineLength)) {
			if (header.nextToken() != JsonToken.START_OBJECT) {
				throw new MalformedEnvelopeException("envelope header is not a JSON object");
			}
			while (header.nextToken() != JsonToken.END_OBJECT) {
				boolean isDsn = "dsn".equals(header.currentName());
				if (header.nextToken() == JsonToken.VALUE_STRING && isDsn) {
					dsn = header.getString();
				}
				header.skipChildren();
			}
		}
		catch (JacksonException e) {
			throw new MalformedEnvelopeException("envelope header is not valid JSON");
		}
		return dsn;
	}

	public JsonNode parse(InputStream input, Consumer<Envelope.Item> items) throws IOException {
		PushbackInputStream in = new PushbackInputStream(new BufferedInputStream(input, 2048), 1);
		byte[] headerLine = readLine(in, "envelope header");
		if (headerLine == null) {
			headerLine = new byte[0];
		}
		JsonNode header = parseJson(headerLine, "envelope header");

		byte[] itemHeaderLine;
		while ((itemHeaderLine = readLine(in, "item header")) != null) {
			if (itemHeaderLine.length == 0) {
				continue;
			}
			JsonNode itemHeader = parseJson(itemHeaderLine, "item header");
			JsonNode length = itemHeader.get("length");
			if (length != null) {
				if (!length.isIntegralNumber() || !length.canConvertToLong()) {
					throw new MalformedEnvelopeException("item length out of bounds");
				}
				long payloadLength = length.longValue();
				if (payloadLength < 0) {
					throw new MalformedEnvelopeException("item length out of bounds");
				}
				if (payloadLength > MAX_ITEM_BYTES) {
					if (!"attachment".equals(itemHeader.path("type").asString())) {
						throw new OversizeException("item exceeds " + MAX_ITEM_BYTES + " bytes");
					}
					oversizedAttachments.suppressedSinceLastLine("attachment")
						.ifPresent(suppressed -> log.debug("skipping an attachment of {} bytes, the limit is {}",
								payloadLength, MAX_ITEM_BYTES));
					skipExactly(in, payloadLength);
					consumeOptionalNewline(in);
					continue;
				}
				byte[] payload = in.readNBytes((int) payloadLength);
				if (payload.length != payloadLength) {
					throw new MalformedEnvelopeException("item length out of bounds");
				}
				consumeOptionalNewline(in);
				items.accept(new Envelope.Item(itemHeader, payload));
			}
			else {
				byte[] payload = readLine(in, "item");
				items.accept(new Envelope.Item(itemHeader, payload == null ? new byte[0] : payload));
			}
		}
		return header;
	}

	public Envelope.SignalItem signalItem(Envelope.Item item) {
		IngestMetrics.Signal signal = item.signal();
		if (signal == null) {
			return null;
		}
		JsonNode payload = parseObjectPayload(item);
		if (payload == null || (signal == IngestMetrics.Signal.SPAN && !payload.path("items").isArray())) {
			return null;
		}
		return new Envelope.SignalItem(signal, payload);
	}

	public JsonNode parseObjectPayload(Envelope.Item item) {
		try {
			JsonNode node = mapper.readTree(item.payload());
			return node != null && node.isObject() ? node : null;
		}
		catch (JacksonException e) {
			return null;
		}
	}

	private byte[] readLine(InputStream in, String what) throws IOException {
		ByteArrayOutputStream line = new ByteArrayOutputStream();
		boolean oversize = false;
		while (true) {
			int value = in.read();
			if (value < 0) {
				if (oversize) {
					throw new OversizeException(what + " exceeds " + MAX_ITEM_BYTES + " bytes");
				}
				return line.size() == 0 ? null : line.toByteArray();
			}
			if (value == '\n') {
				if (oversize) {
					throw new OversizeException(what + " exceeds " + MAX_ITEM_BYTES + " bytes");
				}
				return line.toByteArray();
			}
			if (line.size() == MAX_ITEM_BYTES) {
				oversize = true;
			}
			if (!oversize) {
				line.write(value);
			}
		}
	}

	private void skipExactly(InputStream in, long length) throws IOException {
		byte[] buffer = new byte[8192];
		long remaining = length;
		while (remaining > 0) {
			int read = in.read(buffer, 0, (int) Math.min(buffer.length, remaining));
			if (read < 0) {
				throw new MalformedEnvelopeException("item length out of bounds");
			}
			remaining -= read;
		}
	}

	private void consumeOptionalNewline(PushbackInputStream in) throws IOException {
		int value = in.read();
		if (value >= 0 && value != '\n') {
			in.unread(value);
		}
	}

	private JsonNode parseJson(byte[] bytes, String what) {
		try {
			JsonNode node = mapper.readTree(bytes);
			if (node == null || !node.isObject()) {
				throw new MalformedEnvelopeException(what + " is not a JSON object");
			}
			return node;
		}
		catch (JacksonException e) {
			throw new MalformedEnvelopeException(what + " is not valid JSON");
		}
	}

	public static class MalformedEnvelopeException extends RuntimeException {
		public MalformedEnvelopeException(String message) {
			super(message);
		}
	}

	public static class OversizeException extends RuntimeException {
		public OversizeException(String message) {
			super(message);
		}
	}
}
