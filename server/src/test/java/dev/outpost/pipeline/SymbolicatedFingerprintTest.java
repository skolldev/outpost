package dev.outpost.pipeline;

import static org.assertj.core.api.Assertions.assertThat;

import dev.outpost.symbolication.ArtifactRepository;
import dev.outpost.symbolication.SourceMapConsumer;
import dev.outpost.symbolication.Symbolicator;
import java.util.Optional;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ObjectNode;

class SymbolicatedFingerprintTest {

	private static final String DEBUG_ID = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
	private static final String MINIFIED_URL = "https://shop.example/_next/static/chunks/page.js";
	private static final String NEXT_APP = "webpack://shop/app/checkout/page.tsx";
	private static final String VENDOR = "webpack://shop/node_modules/react-dom/cjs/a.js";
	private static final String VENDOR_MOVED = "webpack://shop/node_modules/react-dom/cjs/b.js";

	private final ObjectMapper mapper = new ObjectMapper();

	@Test
	void nextJsAppDirectoryFramesDriveGrouping() {
		String base = fingerprint(NEXT_APP, VENDOR, null);

		assertThat(fingerprint(NEXT_APP, VENDOR_MOVED, null)).isEqualTo(base);
		assertThat(fingerprint("webpack://shop/app/cart/page.tsx", VENDOR, null)).isNotEqualTo(base);
	}

	@ParameterizedTest
	@ValueSource(strings = { "webpack://shop/packages/checkout/index.ts", "webpack://shop/lib/checkout.ts",
			"app:///app/checkout/page.tsx", "./src/app/checkout.ts" })
	void appFramesOutsideNodeModulesDriveGroupingInAnyLayout(String app) {
		assertThat(fingerprint(app, VENDOR_MOVED, null)).isEqualTo(fingerprint(app, VENDOR, null));
	}

	@Test
	void browserSdkMarkingEveryFrameInAppDoesNotPullInNodeModules() {
		assertThat(fingerprint(NEXT_APP, VENDOR_MOVED, true)).isEqualTo(fingerprint(NEXT_APP, VENDOR, true));
	}

	@Test
	void sdkMarkingFramesNotInAppFallsBackToAllFrames() {
		assertThat(fingerprint(NEXT_APP, VENDOR_MOVED, false)).isNotEqualTo(fingerprint(NEXT_APP, VENDOR, false));
	}

	@Test
	void frameTheSdkExcludesStaysOutOfGroupingWhileOtherAppFramesDriveIt() {
		String telemetry = "webpack://shop/app/telemetry/a.ts";
		String telemetryMoved = "webpack://shop/app/telemetry/b.ts";

		assertThat(fingerprint(NEXT_APP, telemetryMoved, false, null))
			.isEqualTo(fingerprint(NEXT_APP, telemetry, false, null));
		assertThat(fingerprint(NEXT_APP, telemetryMoved, null, null))
			.isNotEqualTo(fingerprint(NEXT_APP, telemetry, null, null));
	}

	private String fingerprint(String throwSiteSource, String callerSource, Boolean sdkInApp) {
		return fingerprint(throwSiteSource, callerSource, sdkInApp, sdkInApp);
	}

	private String fingerprint(String throwSiteSource, String callerSource, Boolean callerSdkInApp,
			Boolean throwSiteSdkInApp) {
		ObjectNode event = event(callerSdkInApp, throwSiteSdkInApp);
		symbolicator(throwSiteSource, callerSource).symbolicate(event, 1L);
		return Fingerprinter.fingerprint(event);
	}

	private Symbolicator symbolicator(String throwSiteSource, String callerSource) {
		SourceMapConsumer map = SourceMapConsumer.parse(mapper.readTree("""
				{"version":3,"sources":["%s","%s"],"names":["placeOrder","dispatch"],"mappings":"AAAAA,UCAAC"}"""
			.formatted(throwSiteSource, callerSource)));
		ArtifactRepository artifacts = new ArtifactRepository(null, null) {
			@Override
			public Optional<SourceMapConsumer> findByDebugId(String debugId) {
				return Optional.of(map);
			}
		};
		return new Symbolicator(artifacts);
	}

	private ObjectNode event(Boolean callerSdkInApp, Boolean throwSiteSdkInApp) {
		return (ObjectNode) mapper.readTree("""
				{"platform":"javascript",\
				"debug_meta":{"images":[{"type":"sourcemap","code_file":"%1$s","debug_id":"%2$s"}]},\
				"exception":{"values":[{"type":"TypeError","value":"boom","stacktrace":{"frames":[\
				{"abs_path":"%1$s","function":"a","lineno":1,"colno":11%3$s},\
				{"abs_path":"%1$s","function":"b","lineno":1,"colno":1%4$s}\
				]}}]}}""".formatted(MINIFIED_URL, DEBUG_ID, inApp(callerSdkInApp), inApp(throwSiteSdkInApp)));
	}

	private static String inApp(Boolean sdkInApp) {
		return sdkInApp == null ? "" : ",\"in_app\":" + sdkInApp;
	}
}
