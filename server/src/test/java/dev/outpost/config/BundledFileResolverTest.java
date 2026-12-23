package dev.outpost.config;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;

import java.io.IOException;
import java.util.Set;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.core.io.ClassPathResource;
import org.springframework.core.io.Resource;

class BundledFileResolverTest {

	private static final Set<String> BUNDLED = Set.of("index.html", "favicon.ico", "main-TESTHASH.js",
			"a+b c.svg");

	private final Resource bundle = new ClassPathResource("static/");

	private final BundledFileResolver pages = new BundledFileResolver(BUNDLED, true);

	private final BundledFileResolver assets = new BundledFileResolver(BUNDLED, false);

	@Test
	void theBundledFilesAreKnownByTheirPath() throws IOException {
		assertThat(BundledFileResolver.bundledFiles()).containsAll(BUNDLED).doesNotContain("");
	}

	@Test
	void aBundledFileIsServed() throws IOException {
		assertThat(pages.getResource("favicon.ico", bundle).getFilename()).isEqualTo("favicon.ico");
		assertThat(assets.getResource("main-TESTHASH.js", bundle).getFilename()).isEqualTo("main-TESTHASH.js");
	}

	@ParameterizedTest
	@ValueSource(strings = { "issues", "issues/42", "invite/secret", "apiary" })
	void aPageIsTheShell(String path) throws IOException {
		assertThat(pages.getResource(path, bundle).getFilename()).isEqualTo("index.html");
	}

	@ParameterizedTest
	@ValueSource(strings = { "missing.png", "main-OTHER.js", "api/unknown", "actuator/health", "healthz", "readyz" })
	void anyOtherNameIsNeverLookedUpBecauseTheClassLoaderWouldRememberIt(String path) throws IOException {
		Resource untouched = mock(Resource.class);

		assertThat(pages.getResource(path, untouched)).isNull();
		assertThat(assets.getResource(path, untouched)).isNull();

		verifyNoInteractions(untouched);
	}

	@Test
	void aMissingAssetIsNotTheShell() throws IOException {
		assertThat(assets.getResource("media/missing", bundle)).isNull();
	}
}
