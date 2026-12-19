package dev.outpost.pipeline;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.assertTimeoutPreemptively;

import java.time.Duration;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;

class FrameNormalizerTest {

	@ParameterizedTest
	@CsvSource({
			"chunk-D-6wp3BR.js, chunk.js",
			"chunk-DsadFN2-.js, chunk.js",
			"chunk-wM7ej-jC.js, chunk.js",
			"chunk--sadFN2x.js, chunk.js",
			"chunk-7nlmqlf-.js, chunk.js",
			"chunk--7nlmqlf.js, chunk.js",
			"chunk-a-b_c-9Z.mjs, chunk.mjs",
			"main-D-6wp3BR.js, main.js",
			"polyfills-D-6wp3BR.js, polyfills.js",
			"vendor-D-6wp3BR.js, vendor.js",
			"runtime.D-6wp3BR.js, runtime.js",
			"https://app.example.com/assets/chunk-wM7ej-jC.js, https://app.example.com/assets/chunk.js",
	})
	void contentHashContainingADashIsStripped(String filename, String normalized) {
		assertThat(FrameNormalizer.normalizeModule(filename)).isEqualTo(normalized);
	}

	@ParameterizedTest
	@CsvSource({
			"chunk-M5EMSANF.js, chunk.js",
			"chunk-Ds_dFN2x.js, chunk.js",
			"chunk-ds_dfn2x.js, chunk.js",
			"C:\\assets\\main.1a2b3.js, C:\\assets\\main.js",
			"main.1a2b3.js, main.js",
			"app.0123456789abcdef.js, app.js",
	})
	void contentHashWithoutADashIsStripped(String filename, String normalized) {
		assertThat(FrameNormalizer.normalizeModule(filename)).isEqualTo(normalized);
	}

	@ParameterizedTest
	@ValueSource(strings = {
			"domain-User-API.js",
			"https://app.example.com/domain-model.js",
			"app-chunk-D-6wp3BR.js",
			"main-menu.js",
			"vendor-list.js",
			"main-nav-menu.js",
			"vendor-date-fns.js",
			"vendor-react-18.js",
			"main-Nav-Men.js",
			"main-Side-Menu.js",
			"checkout-D-6wp3BR.js",
			"chunk-D-6wp3BR.css",
			"chunk-D-6wp3BR.js.map",
	})
	void nameThatIsNotAHashedChunkIsKept(String filename) {
		assertThat(FrameNormalizer.normalizeModule(filename)).isEqualTo(filename);
	}

	@Test
	void longFilenameRepeatingAChunkNameIsNormalizedQuickly() {
		String filename = "chunk-".repeat(50_000) + "x";

		String normalized = assertTimeoutPreemptively(Duration.ofSeconds(5),
				() -> FrameNormalizer.normalizeModule(filename));

		assertThat(normalized).isEqualTo(filename);
	}
}
