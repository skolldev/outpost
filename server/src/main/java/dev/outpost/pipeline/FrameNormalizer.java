package dev.outpost.pipeline;

final class FrameNormalizer {

	private static final String HASH_WITHOUT_DASH = "[0-9A-Za-z_]{5,}";

	private static final String EIGHT_CHARACTER_HASH_WITH_UPPERCASE_OR_OUTER_DASH = "(?=[0-9a-z_-]{0,7}[A-Z]|-|.{7}-)"
			+ "[0-9A-Za-z_-]{8}";

	private static final String HASHED_CHUNK = "(^|[/\\\\])(chunk|main|polyfills|vendor|runtime)[-.](?:"
			+ HASH_WITHOUT_DASH + "|" + EIGHT_CHARACTER_HASH_WITH_UPPERCASE_OR_OUTER_DASH + ")(?=\\.m?js$)";

	private FrameNormalizer() {
	}

	static String normalizeModule(String module) {
		if (module == null) {
			return "";
		}
		String m = module;
		m = m.replaceAll("\\$\\$Lambda\\$?\\d*(/0x[0-9a-fA-F]+|/\\d+)?", "");
		m = m.replaceAll("\\$Proxy\\d+", "\\$Proxy");
		m = m.replaceAll("\\$\\$[A-Za-z]*CGLIB\\$\\$[0-9a-fA-F]+", "");
		m = m.replaceAll("[-.][0-9a-fA-F]{8,}(?=\\.m?js$)", "");
		m = m.replaceAll(HASHED_CHUNK, "$1$2");
		return m;
	}

	static String normalizeFunction(String function) {
		if (function == null) {
			return "";
		}
		String f = function;
		f = f.replaceAll("(lambda\\$[^$]+)\\$\\d+", "$1");
		f = f.replaceAll("lambda\\$\\d+", "lambda");
		return f;
	}
}
