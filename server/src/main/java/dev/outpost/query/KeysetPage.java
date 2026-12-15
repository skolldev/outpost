package dev.outpost.query;

import java.nio.charset.StandardCharsets;
import java.sql.Timestamp;
import java.time.DateTimeException;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.function.Function;

public final class KeysetPage {

	public record KeyColumn(String column, String key, Function<String, Object> bind, Function<Object, String> format) {

		public static KeyColumn instant(String column) {
			return instant(column, column);
		}

		public static KeyColumn instant(String column, String key) {
			return new KeyColumn(column, key, part -> Timestamp.from(Instant.parse(part)), Object::toString);
		}

		public static KeyColumn longs(String column) {
			return new KeyColumn(column, column, Long::parseLong, String::valueOf);
		}

		public static KeyColumn doubles(String column) {
			return new KeyColumn(column, column, Double::parseDouble, String::valueOf);
		}

		public static KeyColumn uuid(String column) {
			return new KeyColumn(column, column, UUID::fromString, Object::toString);
		}
	}

	public static final class InvalidCursorException extends IllegalArgumentException {

		InvalidCursorException(RuntimeException cause) {
			super("invalid cursor", cause);
		}
	}

	public record Tail(String sql, List<Object> params) {
	}

	public record Page(List<Map<String, Object>> rows, String nextCursor) {
	}

	private final KeyColumn sort;
	private final KeyColumn id;
	private final int pageSize;
	private final boolean ascending;

	private KeysetPage(KeyColumn sort, KeyColumn id, int pageSize, boolean ascending) {
		this.sort = sort;
		this.id = id;
		this.pageSize = pageSize;
		this.ascending = ascending;
	}

	public static KeysetPage of(KeyColumn sort, KeyColumn id, int pageSize) {
		return new KeysetPage(sort, id, pageSize, false);
	}

	public KeysetPage ascending() {
		return new KeysetPage(sort, id, pageSize, true);
	}

	int pageSize() {
		return pageSize;
	}

	public Tail build(String cursor) {
		return build(cursor, pageSize + 1);
	}

	public Tail build(String cursor, int rows) {
		StringBuilder sql = new StringBuilder();
		List<Object> params = new ArrayList<>();
		if (cursor != null && !cursor.isBlank()) {
			List<Object> position = position(cursor);
			sql.append(" AND (").append(sort.column()).append(", ").append(id.column()).append(ascending ? ") > (?, ?)" : ") < (?, ?)");
			params.addAll(position);
		}
		String direction = ascending ? " ASC" : " DESC";
		sql.append(" ORDER BY ").append(sort.column()).append(direction).append(", ").append(id.column()).append(direction)
			.append(" LIMIT ").append(rows);
		return new Tail(sql.toString(), params);
	}

	private List<Object> position(String cursor) {
		try {
			String[] parts = decode(cursor);
			return List.of(sort.bind().apply(parts[0]), id.bind().apply(parts[1]));
		}
		catch (IllegalArgumentException | DateTimeException e) {
			throw new InvalidCursorException(e);
		}
	}

	public Page paginate(List<Map<String, Object>> rows) {
		return paginate(rows, pageSize);
	}

	public Page paginate(List<Map<String, Object>> rows, int size) {
		int trim = Math.max(1, Math.min(size, pageSize));
		boolean hasMore = rows.size() > trim;
		List<Map<String, Object>> pageRows = hasMore ? rows.subList(0, trim) : rows;
		String nextCursor = null;
		if (hasMore && !pageRows.isEmpty()) {
			nextCursor = cursorAfter(pageRows.get(pageRows.size() - 1));
		}
		return new Page(pageRows, nextCursor);
	}

	public String cursorAfter(Map<String, Object> row) {
		return encode(sort.format().apply(row.get(sort.key())), id.format().apply(row.get(id.key())));
	}

	private static String encode(String sortValue, String id) {
		return Base64.getUrlEncoder().withoutPadding()
			.encodeToString((sortValue + "|" + id).getBytes(StandardCharsets.UTF_8));
	}

	private static String[] decode(String cursor) {
		String decoded = new String(Base64.getUrlDecoder().decode(cursor), StandardCharsets.UTF_8);
		String[] parts = decoded.split("\\|", 2);
		if (parts.length != 2) {
			throw new IllegalArgumentException("invalid cursor");
		}
		return parts;
	}
}
