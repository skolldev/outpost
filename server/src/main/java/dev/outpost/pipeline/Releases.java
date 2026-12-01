package dev.outpost.pipeline;

final class Releases {

	private Releases() {
	}

	static boolean isNamed(String release) {
		return release != null && !release.isBlank();
	}

}
