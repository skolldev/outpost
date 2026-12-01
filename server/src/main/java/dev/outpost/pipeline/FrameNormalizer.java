package dev.outpost.pipeline;

final class FrameNormalizer {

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
		m = m.replaceAll("(chunk|main|polyfills|vendor|runtime)[-.][0-9A-Za-z_]{5,}(?=\\.m?js$)", "$1");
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
