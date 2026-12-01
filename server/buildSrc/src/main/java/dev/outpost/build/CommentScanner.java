package dev.outpost.build;

import java.util.ArrayList;
import java.util.List;
import java.util.TreeSet;
import java.util.regex.Pattern;

public final class CommentScanner {

	public record Comment(int start, int end, int startLine, int endLine) {
	}

	private enum Syntax { C_FAMILY, SQL, YAML, PROPERTIES, NONE }

	private static final Pattern BLOCK_SCALAR = Pattern.compile(".*:\\s*[|>][-+0-9]*\\s*$");

	private CommentScanner() {
	}

	public static boolean supports(String fileName) {
		return syntax(fileName) != Syntax.NONE;
	}

	public static List<Comment> scan(String fileName, String text) {
		List<int[]> spans = switch (syntax(fileName)) {
			case C_FAMILY -> cFamily(text);
			case SQL -> sql(text);
			case YAML -> hashLines(text, true);
			case PROPERTIES -> hashLines(text, false);
			case NONE -> List.of();
		};
		int[] lineStarts = lineStarts(text);
		List<Comment> comments = new ArrayList<>();
		for (int[] span : spans) {
			comments.add(new Comment(span[0], span[1], lineOf(lineStarts, span[0]), lineOf(lineStarts, Math.max(span[0], span[1] - 1))));
		}
		return comments;
	}

	public static int commentLines(List<Comment> comments) {
		TreeSet<Integer> lines = new TreeSet<>();
		for (Comment comment : comments) {
			for (int line = comment.startLine(); line <= comment.endLine(); line++) {
				lines.add(line);
			}
		}
		return lines.size();
	}

	public static String strip(String text, List<Comment> comments) {
		List<String> lines = new ArrayList<>(List.of(text.split("\n", -1)));
		boolean[] drop = new boolean[lines.size()];
		int[] lineStarts = lineStarts(text);
		for (int i = comments.size() - 1; i >= 0; i--) {
			Comment comment = comments.get(i);
			int firstLineStart = lineStarts[comment.startLine()];
			int lastLineEnd = comment.endLine() + 1 < lineStarts.length ? lineStarts[comment.endLine() + 1] - 1 : text.length();
			String before = text.substring(firstLineStart, comment.start());
			String after = text.substring(comment.end(), lastLineEnd);
			if (before.isBlank() && after.isBlank()) {
				for (int line = comment.startLine(); line <= comment.endLine(); line++) {
					drop[line] = true;
				}
			} else {
				String kept = before.isBlank() ? before + after.stripLeading() : before.stripTrailing() + after;
				lines.set(comment.startLine(), kept.isBlank() ? "" : kept.stripTrailing());
				for (int line = comment.startLine() + 1; line <= comment.endLine(); line++) {
					drop[line] = true;
				}
			}
		}
		List<String> out = new ArrayList<>();
		for (int i = 0; i < lines.size(); i++) {
			if (!drop[i]) {
				out.add(lines.get(i));
				continue;
			}
			int next = i;
			while (next < lines.size() && drop[next]) {
				next++;
			}
			String previous = out.isEmpty() ? null : out.getLast();
			String following = next < lines.size() ? lines.get(next) : null;
			boolean previousBlank = previous != null && previous.isBlank();
			boolean followingBlank = following != null && following.isBlank() && next + 1 < lines.size();
			if (previousBlank && followingBlank) {
				next++;
			} else if (previousBlank && following != null && following.strip().startsWith("}")) {
				out.removeLast();
			} else if (previous != null && previous.stripTrailing().endsWith("{") && followingBlank) {
				next++;
			} else if (previous == null && followingBlank) {
				next++;
			}
			i = next - 1;
		}
		return String.join("\n", out);
	}

	private static Syntax syntax(String fileName) {
		if (fileName.endsWith(".java") || fileName.endsWith(".gradle") || fileName.endsWith(".kts")) {
			return Syntax.C_FAMILY;
		}
		if (fileName.endsWith(".sql")) {
			return Syntax.SQL;
		}
		if (fileName.endsWith(".yaml") || fileName.endsWith(".yml")) {
			return Syntax.YAML;
		}
		if (fileName.endsWith(".properties")) {
			return Syntax.PROPERTIES;
		}
		return Syntax.NONE;
	}

	private static List<int[]> cFamily(String s) {
		List<int[]> out = new ArrayList<>();
		int n = s.length();
		int i = 0;
		while (i < n) {
			if (s.startsWith("\"\"\"", i) || s.startsWith("'''", i)) {
				String fence = s.substring(i, i + 3);
				int close = s.indexOf(fence, i + 3);
				while (close > 0 && s.charAt(close - 1) == '\\') {
					close = s.indexOf(fence, close + 1);
				}
				i = close < 0 ? n : close + 3;
				continue;
			}
			char c = s.charAt(i);
			if (c == '"' || c == '\'') {
				i++;
				while (i < n && s.charAt(i) != c && s.charAt(i) != '\n') {
					if (s.charAt(i) == '\\') {
						i++;
					}
					i++;
				}
				i++;
				continue;
			}
			if (s.startsWith("//", i)) {
				int end = s.indexOf('\n', i);
				end = end < 0 ? n : end;
				out.add(new int[] {i, end});
				i = end;
				continue;
			}
			if (s.startsWith("/*", i)) {
				int close = s.indexOf("*/", i + 2);
				int end = close < 0 ? n : close + 2;
				out.add(new int[] {i, end});
				i = end;
				continue;
			}
			i++;
		}
		return out;
	}

	private static List<int[]> sql(String s) {
		List<int[]> out = new ArrayList<>();
		int n = s.length();
		int i = 0;
		while (i < n) {
			char c = s.charAt(i);
			if (c == '\'' || c == '"') {
				i++;
				while (i < n && s.charAt(i) != c) {
					i++;
				}
				i++;
				continue;
			}
			if (c == '$') {
				int tagEnd = s.indexOf('$', i + 1);
				if (tagEnd > 0 && s.substring(i + 1, tagEnd).matches("[A-Za-z_]*")) {
					String tag = s.substring(i, tagEnd + 1);
					int close = s.indexOf(tag, tagEnd + 1);
					i = close < 0 ? n : close + tag.length();
					continue;
				}
			}
			if (s.startsWith("--", i)) {
				int end = s.indexOf('\n', i);
				end = end < 0 ? n : end;
				out.add(new int[] {i, end});
				i = end;
				continue;
			}
			if (s.startsWith("/*", i)) {
				int close = s.indexOf("*/", i + 2);
				int end = close < 0 ? n : close + 2;
				out.add(new int[] {i, end});
				i = end;
				continue;
			}
			i++;
		}
		return out;
	}

	private static List<int[]> hashLines(String s, boolean yaml) {
		List<int[]> out = new ArrayList<>();
		int offset = 0;
		int scalarIndent = -1;
		for (String line : s.split("\n", -1)) {
			int indent = line.length() - line.stripLeading().length();
			boolean blank = line.isBlank();
			if (scalarIndent >= 0 && (blank || indent > scalarIndent)) {
				offset += line.length() + 1;
				continue;
			}
			scalarIndent = -1;
			int hash = commentStart(line, yaml);
			if (hash >= 0) {
				out.add(new int[] {offset + hash, offset + line.length()});
			}
			String code = hash >= 0 ? line.substring(0, hash) : line;
			if (yaml && BLOCK_SCALAR.matcher(code).matches()) {
				scalarIndent = indent;
			}
			offset += line.length() + 1;
		}
		return out;
	}

	private static int commentStart(String line, boolean yaml) {
		String trimmed = line.stripLeading();
		int lead = line.length() - trimmed.length();
		if (trimmed.startsWith("#") || (!yaml && trimmed.startsWith("!"))) {
			return lead;
		}
		if (!yaml) {
			return -1;
		}
		char quote = 0;
		for (int i = 0; i < line.length(); i++) {
			char c = line.charAt(i);
			if (quote != 0) {
				if (c == quote) {
					quote = 0;
				}
			} else if (c == '"' || c == '\'') {
				quote = c;
			} else if (c == '#' && i > 0 && Character.isWhitespace(line.charAt(i - 1))) {
				return i;
			}
		}
		return -1;
	}

	private static int[] lineStarts(String text) {
		List<Integer> starts = new ArrayList<>();
		starts.add(0);
		for (int i = 0; i < text.length(); i++) {
			if (text.charAt(i) == '\n') {
				starts.add(i + 1);
			}
		}
		return starts.stream().mapToInt(Integer::intValue).toArray();
	}

	private static int lineOf(int[] lineStarts, int offset) {
		int lo = 0;
		int hi = lineStarts.length - 1;
		while (lo < hi) {
			int mid = (lo + hi + 1) >>> 1;
			if (lineStarts[mid] <= offset) {
				lo = mid;
			} else {
				hi = mid - 1;
			}
		}
		return lo;
	}
}
