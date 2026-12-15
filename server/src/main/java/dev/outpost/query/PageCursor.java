package dev.outpost.query;

import dev.outpost.uptime.UptimeStatusService;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.DateTimeException;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HexFormat;
import java.util.List;
import java.util.Set;
import java.util.function.Supplier;
import java.util.zip.DeflaterOutputStream;
import java.util.zip.InflaterInputStream;
import org.jspecify.annotations.Nullable;
import tools.jackson.databind.json.JsonMapper;

record PageCursor(String tool, String query, Instant firstReadAt, @Nullable String position) {

	static final ToolInput<String> INPUT = ToolInput.text("cursor", "next_cursor from the previous page.");

	private static final Set<String> MAY_CHANGE_BETWEEN_PAGES = Set.of("cursor", "limit");

	private static final int QUERY_HASH_BYTES = 4;

	private static final int LONGEST_DECODED = 1 << 20;

	static PageCursor open(ToolDeclaration declaration, ToolArguments arguments) {
		String query = hash(declaration, arguments);
		String supplied = arguments.get(INPUT);
		if (supplied == null) {
			return new PageCursor(declaration.name(), query, Instant.now().truncatedTo(ChronoUnit.MICROS), null);
		}
		PageCursor cursor = decode(supplied, declaration.name());
		if (!cursor.tool().equals(declaration.name())) {
			throw notFrom(declaration.name());
		}
		if (!cursor.query().equals(query)) {
			throw new RefusedInputException("This cursor belongs to a different query. Pass next_cursor with the same "
					+ "other inputs, or omit cursor for the first page.");
		}
		return cursor;
	}

	boolean isFirstPage() {
		return position == null;
	}

	String after(String position) {
		ByteArrayOutputStream bytes = new ByteArrayOutputStream();
		try (DeflaterOutputStream deflated = new DeflaterOutputStream(bytes)) {
			deflated.write(String.join("|", tool, query, firstReadAt.toString(), position).getBytes(StandardCharsets.UTF_8));
		}
		catch (IOException e) {
			throw new UncheckedIOException(e);
		}
		return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes.toByteArray());
	}

	<T> T reading(Supplier<T> statement) {
		try {
			return statement.get();
		}
		catch (KeysetPage.InvalidCursorException | UptimeStatusService.InvalidCursorException e) {
			throw notFrom(tool);
		}
	}

	private static PageCursor decode(String cursor, String tool) {
		try (InflaterInputStream inflated = new InflaterInputStream(
				new ByteArrayInputStream(Base64.getUrlDecoder().decode(cursor)))) {
			String[] parts = new String(inflated.readNBytes(LONGEST_DECODED), StandardCharsets.UTF_8).split("\\|", 4);
			if (parts.length < 4) {
				throw notFrom(tool);
			}
			return new PageCursor(parts[0], parts[1], Instant.parse(parts[2]), parts[3]);
		}
		catch (IllegalArgumentException | DateTimeException | IOException e) {
			throw notFrom(tool);
		}
	}

	private static RefusedInputException notFrom(String tool) {
		return new RefusedInputException("cursor is not a next_cursor from " + tool + "; omit it for the first page.");
	}

	private static String hash(ToolDeclaration declaration, ToolArguments arguments) {
		List<Object> query = new ArrayList<>();
		for (ToolInput<?> input : declaration.inputs()) {
			if (!MAY_CHANGE_BETWEEN_PAGES.contains(input.name())) {
				Object value = arguments.get(input);
				query.add(value instanceof List<?> values ? values.stream().sorted().distinct().toList() : value);
			}
		}
		try {
			byte[] digest = MessageDigest.getInstance("SHA-256").digest(JsonMapper.shared().writeValueAsBytes(query));
			return HexFormat.of().formatHex(digest, 0, QUERY_HASH_BYTES);
		}
		catch (NoSuchAlgorithmException e) {
			throw new IllegalStateException(e);
		}
	}

}
