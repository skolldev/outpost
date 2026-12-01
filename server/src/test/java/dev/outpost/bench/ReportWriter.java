package dev.outpost.bench;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;

public final class ReportWriter {

	private static final DateTimeFormatter STAMP = DateTimeFormatter.ofPattern("yyyyMMdd-HHmmss")
		.withZone(ZoneOffset.UTC);

	private final String title;

	private final String directory;

	private final Map<String, String> conditions = new LinkedHashMap<>();

	public ReportWriter(String title, String directory) {
		this.title = title;
		this.directory = directory;
		conditions.put("host_cpus", String.valueOf(Runtime.getRuntime().availableProcessors()));
		conditions.put("max_heap_mb", String.valueOf(Runtime.getRuntime().maxMemory() / (1024 * 1024)));
		conditions.put("java", System.getProperty("java.version"));
	}

	public ReportWriter condition(String key, Object value) {
		conditions.put(key, String.valueOf(value));
		return this;
	}

	public StringBuilder markdownHeader(String caveats) {
		StringBuilder out = new StringBuilder();
		out.append("# ").append(title).append("\n\n");
		out.append("_Generated ").append(Instant.now()).append("._\n\n");
		out.append(caveats);
		out.append("## Conditions\n\n");
		conditions.forEach((key, value) -> out.append("- `").append(key).append("`: ").append(value).append('\n'));
		return out;
	}

	public StringBuilder jsonHeader() {
		StringBuilder out = new StringBuilder("{\n  \"title\": ").append(quote(title));
		out.append(",\n  \"generated_at\": ").append(quote(Instant.now().toString()));
		out.append(",\n  \"conditions\": {");
		String separator = "";
		for (Map.Entry<String, String> entry : conditions.entrySet()) {
			out.append(separator)
				.append("\n    ")
				.append(quote(entry.getKey()))
				.append(": ")
				.append(quote(entry.getValue()));
			separator = ",";
		}
		out.append("\n  },\n  \"rows\": [");
		return out;
	}

	public Path directory() {
		return Path.of("build", "reports", directory);
	}

	public Path write(String markdown, String json) {
		System.out.println();
		System.out.println(markdown);
		Path target = directory();
		String stamp = STAMP.format(Instant.now());
		try {
			Files.createDirectories(target);
			Path markdownPath = target.resolve(stamp + ".md");
			Files.writeString(markdownPath, markdown);
			Files.writeString(target.resolve(stamp + ".json"), json);
			System.out.println("report written to " + markdownPath.toAbsolutePath());
			return markdownPath;
		}
		catch (IOException e) {
			throw new UncheckedIOException(e);
		}
	}

	public static String round(double value) {
		return Double.isNaN(value) ? "—" : String.format(Locale.ROOT, "%.1f", value);
	}

	public static String number(double value) {
		return Double.isNaN(value) ? "null" : String.format(Locale.ROOT, "%.3f", value);
	}

	public static String quote(String value) {
		StringBuilder quoted = new StringBuilder(value.length() + 2).append('"');
		for (int i = 0; i < value.length(); i++) {
			char c = value.charAt(i);
			switch (c) {
				case '\\' -> quoted.append("\\\\");
				case '"' -> quoted.append("\\\"");
				case '\n' -> quoted.append("\\n");
				case '\r' -> quoted.append("\\r");
				case '\t' -> quoted.append("\\t");
				default -> {
					if (c < 0x20) {
						quoted.append(String.format(Locale.ROOT, "\\u%04x", (int) c));
					}
					else {
						quoted.append(c);
					}
				}
			}
		}
		return quoted.append('"').toString();
	}

}
