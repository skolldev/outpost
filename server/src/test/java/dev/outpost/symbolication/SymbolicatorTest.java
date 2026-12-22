package dev.outpost.symbolication;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.stream.IntStream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

class SymbolicatorTest {

	private static final long PROJECT_ID = 7L;
	private static final String RELEASE = "web@1.0.0";
	private static final String DEBUG_ID = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
	private static final String OTHER_DEBUG_ID = "11111111-2222-3333-4444-555555555555";
	private static final String CHUNK_URL = "https://shop.example/static/chunk-X.js";
	private static final String FOURTEEN_LINES = String.join("\\n",
			IntStream.range(0, 14).mapToObj(i -> "l" + i).toList());

	private final ObjectMapper mapper = new ObjectMapper();
	private final StubArtifacts artifacts = new StubArtifacts();
	private final Symbolicator symbolicator = new Symbolicator(artifacts);

	@Test
	void messageOnlyEventIsNotSymbolicated() {
		ObjectNode event = json("""
				{"platform":"javascript","release":"%s","message":"hello"}""".formatted(RELEASE));

		assertThat(symbolicator.symbolicate(event, PROJECT_ID)).isEqualTo(Symbolicator.STATUS_NONE);
		assertThat(event.has("_outpost_symbolication")).isFalse();
		assertThat(artifacts.releaseLookups).isEmpty();
	}

	@Test
	void javaExceptionEventIsNotSymbolicated() {
		ObjectNode event = json("""
				{"platform":"java","release":"%s","exception":{"values":[{"type":"NullPointerException",\
				"stacktrace":{"frames":[{"filename":"Checkout.java","abs_path":"Checkout.java",\
				"function":"place","lineno":42,"colno":7}]}}]}}""".formatted(RELEASE));
		JsonNode before = event.deepCopy();

		assertThat(symbolicator.symbolicate(event, PROJECT_ID)).isEqualTo(Symbolicator.STATUS_NONE);
		assertThat(event).isEqualTo(before);
		assertThat(artifacts.releaseLookups).isEmpty();
	}

	@ParameterizedTest
	@ValueSource(strings = { "{\"abs_path\":\"https://shop.example/a.js\",\"lineno\":0,\"colno\":5}",
			"{\"abs_path\":\"https://shop.example/a.js\",\"lineno\":3}",
			"{\"abs_path\":\"https://shop.example/a.js\",\"lineno\":3,\"colno\":0}",
			"{\"function\":\"anonymous\",\"lineno\":3,\"colno\":5}" })
	void jsFramesWithoutAUsablePositionAreNotSymbolicated(String frame) {
		artifacts.byRelease.put("a.js", map("a.ts", "AAAA", null));

		assertThat(symbolicator.symbolicate(event(RELEASE, frame), PROJECT_ID)).isEqualTo(Symbolicator.STATUS_NONE);
		assertThat(artifacts.releaseLookups).isEmpty();
	}

	@Test
	void resolvesTheMapByReleaseAndFileNameWithoutDebugMeta() {
		artifacts.byRelease.put("chunk-X.js", map("webpack://shop/src/app/checkout.ts", "AAEA", null));
		ObjectNode event = event(RELEASE, frame(CHUNK_URL + "?v=3", 1, 1));

		assertThat(symbolicator.symbolicate(event, PROJECT_ID)).isEqualTo(Symbolicator.STATUS_SYMBOLICATED);
		assertThat(artifacts.releaseLookups).containsExactly(PROJECT_ID + "|" + RELEASE + "|chunk-X.js");
		assertThat(topFrame(event).get("filename").asString()).isEqualTo("src/app/checkout.ts");
		assertThat(topFrame(event).get("lineno").asInt()).isEqualTo(3);
		assertThat(event.has("_outpost_symbolication")).isFalse();
	}

	@Test
	void fallsBackToTheReleaseWhenTheDebugIdHasNoMap() {
		artifacts.byRelease.put("chunk-X.js", map("src/app/checkout.ts", "AAAA", null));
		ObjectNode event = event(RELEASE, debugMeta(CHUNK_URL, DEBUG_ID.toUpperCase()), frame(CHUNK_URL, 1, 1));

		assertThat(symbolicator.symbolicate(event, PROJECT_ID)).isEqualTo(Symbolicator.STATUS_SYMBOLICATED);
		assertThat(artifacts.debugIdLookups).containsExactly(DEBUG_ID);
		assertThat(artifacts.releaseLookups).containsExactly(PROJECT_ID + "|" + RELEASE + "|chunk-X.js");
	}

	@Test
	void aMapFoundByDebugIdSkipsTheReleaseLookup() {
		artifacts.byDebugId.put(DEBUG_ID, map("src/by-id.ts", "AAAA", null));
		artifacts.byRelease.put("chunk-X.js", map("src/by-release.ts", "AAAA", null));
		ObjectNode event = event(RELEASE, debugMeta(CHUNK_URL, DEBUG_ID), frame(CHUNK_URL, 1, 1));

		symbolicator.symbolicate(event, PROJECT_ID);

		assertThat(topFrame(event).get("filename").asString()).isEqualTo("src/by-id.ts");
		assertThat(artifacts.releaseLookups).isEmpty();
	}

	@Test
	void debugImagesOfOtherTypesAreIgnored() {
		artifacts.byDebugId.put(DEBUG_ID, map("src/by-id.ts", "AAAA", null));
		artifacts.byRelease.put("chunk-X.js", map("src/by-release.ts", "AAAA", null));
		String images = """
				{"images":[{"type":"macho","code_file":"%1$s","debug_id":"%2$s"},\
				{"type":"sourcemap","code_file":"%1$s"},{"type":"sourcemap","debug_id":"%2$s"}]}"""
			.formatted(CHUNK_URL, DEBUG_ID);
		ObjectNode event = event(RELEASE, images, frame(CHUNK_URL, 1, 1));

		symbolicator.symbolicate(event, PROJECT_ID);

		assertThat(topFrame(event).get("filename").asString()).isEqualTo("src/by-release.ts");
		assertThat(artifacts.debugIdLookups).isEmpty();
	}

	@ParameterizedTest
	@ValueSource(strings = { "", "  " })
	void blankReleaseWithoutDebugIdLeavesTheFrameMinified(String release) {
		artifacts.byRelease.put("chunk-X.js", map("src/app/checkout.ts", "AAAA", null));
		ObjectNode event = event(release, frame(CHUNK_URL, 1, 1));

		assertThat(symbolicator.symbolicate(event, PROJECT_ID)).isEqualTo(Symbolicator.STATUS_MISSING_SOURCEMAP);
		assertThat(artifacts.releaseLookups).isEmpty();
		assertThat(topFrame(event).get("abs_path").asString()).isEqualTo(CHUNK_URL);
	}

	@Test
	void missingMapIsReportedByFileNameWhenTheFrameHasNoDebugId() {
		ObjectNode event = event(RELEASE, frame(CHUNK_URL + "?v=3", 1, 1));

		assertThat(symbolicator.symbolicate(event, PROJECT_ID)).isEqualTo(Symbolicator.STATUS_MISSING_SOURCEMAP);
		JsonNode info = event.get("_outpost_symbolication");
		assertThat(info.get("status").asString()).isEqualTo(Symbolicator.STATUS_MISSING_SOURCEMAP);
		assertThat(info.get("missing")).hasSize(1);
		assertThat(info.get("missing").get(0).get("debug_id").asString()).isEqualTo("chunk-X.js");
		assertThat(info.get("missing").get(0).get("abs_path").asString()).isEqualTo(CHUNK_URL + "?v=3");
		assertThat(primaryException(event).has("raw_stacktrace")).isFalse();
	}

	@Test
	void framesFromDifferentFilesEachUseTheirOwnReleaseMap() {
		artifacts.byRelease.put("a.js", map("src/a.ts", "AAAA", null));
		artifacts.byRelease.put("b.js", map("src/b.ts", "AAAA", null));
		ObjectNode event = event(RELEASE, frame("https://shop.example/a.js", 1, 1) + ","
				+ frame("https://shop.example/b.js", 1, 1) + "," + frame("https://shop.example/a.js", 1, 1));

		assertThat(symbolicator.symbolicate(event, PROJECT_ID)).isEqualTo(Symbolicator.STATUS_SYMBOLICATED);
		assertThat(filenames(event)).containsExactly("src/a.ts", "src/b.ts", "src/a.ts");
		assertThat(artifacts.releaseLookups).containsExactly(PROJECT_ID + "|" + RELEASE + "|a.js",
				PROJECT_ID + "|" + RELEASE + "|b.js");
	}

	@Test
	void framesFromDifferentFilesEachUseTheirOwnDebugIdMap() {
		artifacts.byDebugId.put(DEBUG_ID, map("src/a.ts", "AAAA", null));
		artifacts.byDebugId.put(OTHER_DEBUG_ID, map("src/b.ts", "AAAA", null));
		String images = """
				{"images":[{"type":"sourcemap","code_file":"https://shop.example/a.js","debug_id":"%s"},\
				{"type":"sourcemap","code_file":"https://shop.example/b.js","debug_id":"%s"}]}"""
			.formatted(DEBUG_ID, OTHER_DEBUG_ID);
		ObjectNode event = event(null, images,
				frame("https://shop.example/a.js", 1, 1) + "," + frame("https://shop.example/b.js", 1, 1));

		assertThat(symbolicator.symbolicate(event, PROJECT_ID)).isEqualTo(Symbolicator.STATUS_SYMBOLICATED);
		assertThat(filenames(event)).containsExactly("src/a.ts", "src/b.ts");
	}

	@Test
	void oneMappedAndOneMissingFrameIsPartial() {
		artifacts.byRelease.put("a.js", map("src/a.ts", "AAAA", null));
		ObjectNode event = event(RELEASE,
				frame("https://shop.example/a.js", 1, 1) + "," + frame("https://shop.example/b.js", 1, 1));

		assertThat(symbolicator.symbolicate(event, PROJECT_ID)).isEqualTo(Symbolicator.STATUS_PARTIAL);
		assertThat(event.get("_outpost_symbolication").get("status").asString())
			.isEqualTo(Symbolicator.STATUS_PARTIAL);
		assertThat(event.get("_outpost_symbolication").get("missing").get(0).get("abs_path").asString())
			.isEqualTo("https://shop.example/b.js");
		assertThat(filenames(event)).containsExactly("src/a.ts", null);
	}

	@ParameterizedTest
	@CsvSource({ "6, 'l1,l2,l3,l4,l5', l6, 'l7,l8,l9,l10,l11'", "0, '', l0, 'l1,l2,l3,l4,l5'",
			"12, 'l7,l8,l9,l10,l11', l12, l13", "13, 'l8,l9,l10,l11,l12', l13, ''" })
	void attachesFiveLinesOfContextAroundTheOriginalLine(int line, String pre, String context, String post) {
		ObjectNode frame = symbolicatedFrame(map("src/a.ts", "AA" + vlq(line) + "A", FOURTEEN_LINES));

		assertThat(frame.get("lineno").asInt()).isEqualTo(line + 1);
		assertThat(strings(frame.get("pre_context"))).isEqualTo(split(pre));
		assertThat(frame.get("context_line").asString()).isEqualTo(context);
		assertThat(strings(frame.get("post_context"))).isEqualTo(split(post));
	}

	@Test
	void contextFromCrlfSourcesHasNoCarriageReturns() {
		ObjectNode frame = symbolicatedFrame(map("src/a.ts", "AACA", "a\\r\\nb\\r\\nc"));

		assertThat(strings(frame.get("pre_context"))).containsExactly("a");
		assertThat(frame.get("context_line").asString()).isEqualTo("b");
		assertThat(strings(frame.get("post_context"))).containsExactly("c");
	}

	@ParameterizedTest
	@ValueSource(strings = { "AAKA", "AAEA", "AADA" })
	void positionOutsideTheSourceContentMapsWithoutContext(String mappings) {
		ObjectNode event = event(RELEASE, frame(CHUNK_URL, 1, 1));
		artifacts.byRelease.put("chunk-X.js", map("src/a.ts", mappings, "only\\nlines"));

		assertThat(symbolicator.symbolicate(event, PROJECT_ID)).isEqualTo(Symbolicator.STATUS_SYMBOLICATED);
		ObjectNode frame = topFrame(event);
		assertThat(frame.get("filename").asString()).isEqualTo("src/a.ts");
		assertThat(frame.has("context_line")).isFalse();
		assertThat(frame.has("pre_context")).isFalse();
		assertThat(frame.has("post_context")).isFalse();
	}

	@Test
	void mapWithoutSourcesContentMapsWithoutContext() {
		ObjectNode frame = symbolicatedFrame(map("src/a.ts", "AACA", null));

		assertThat(frame.get("lineno").asInt()).isEqualTo(2);
		assertThat(frame.has("context_line")).isFalse();
	}

	@ParameterizedTest
	@CsvSource({ "webpack://shop/app/x.ts, app/x.ts", "webpack:///src/app/x.ts, src/app/x.ts",
			"app:///x.ts, x.ts", "webpack://shop, shop", "./src/a.ts, src/a.ts", "../../src/a.ts, src/a.ts",
			"lib/a.ts, lib/a.ts", "/abs/a.ts, /abs/a.ts", "://host/a.ts, a.ts" })
	void normalizesTheOriginalSourcePath(String source, String filename) {
		ObjectNode frame = symbolicatedFrame(map(source, "AAAA", null));

		assertThat(frame.get("filename").asString()).isEqualTo(filename);
	}

	@Test
	void mappedFramesFromNodeModulesAreNotInApp() {
		ObjectNode frame = symbolicatedFrame(map("webpack:///src/node_modules/lib/x.js", "AAAA", null));

		assertThat(frame.get("filename").asString()).isEqualTo("src/node_modules/lib/x.js");
		assertThat(frame.get("in_app").asBoolean()).isFalse();
	}

	@ParameterizedTest
	@ValueSource(strings = { "https://shop.example/chunk.mjs", "https://shop.example/chunk.cjs",
			"https://shop.example/CHUNK.JS", "https://shop.example/chunk.mjs?v=2" })
	void moduleAndCommonJsBundlesAreSymbolicated(String absPath) {
		artifacts.fallback = map("src/a.ts", "AAAA", null);
		ObjectNode event = event(RELEASE, frame(absPath, 1, 1));

		assertThat(symbolicator.symbolicate(event, PROJECT_ID)).isEqualTo(Symbolicator.STATUS_SYMBOLICATED);
		assertThat(topFrame(event).get("filename").asString()).isEqualTo("src/a.ts");
	}

	@ParameterizedTest
	@ValueSource(strings = { "app.py", "https://shop.example/chunk.js.map", "https://shop.example/chunk.jsx",
			"https://shop.example/chunk.ts?x=.js", "?chunk.js" })
	void nonJavaScriptFramesAreNotSymbolicated(String absPath) {
		artifacts.fallback = map("src/a.ts", "AAAA", null);
		ObjectNode event = event(RELEASE, frame(absPath, 1, 1));

		assertThat(symbolicator.symbolicate(event, PROJECT_ID)).isEqualTo(Symbolicator.STATUS_NONE);
		assertThat(artifacts.releaseLookups).isEmpty();
		assertThat(topFrame(event).has("filename")).isFalse();
	}

	@Test
	void filenameIsUsedWhenTheFrameHasNoAbsPath() {
		artifacts.byRelease.put("chunk-X.js", map("src/a.ts", "AAAA", null));
		ObjectNode event = event(RELEASE, "{\"filename\":\"/static/chunk-X.js\",\"lineno\":1,\"colno\":1}");

		assertThat(symbolicator.symbolicate(event, PROJECT_ID)).isEqualTo(Symbolicator.STATUS_SYMBOLICATED);
		assertThat(topFrame(event).get("filename").asString()).isEqualTo("src/a.ts");
	}

	@Test
	void extraStacktracePropertiesSurviveSymbolication() {
		artifacts.byRelease.put("chunk-X.js", map("src/a.ts", "AAAA", null));
		ObjectNode event = json("""
				{"release":"%s","exception":{"values":[{"type":"TypeError","stacktrace":{\
				"frames_omitted":[1,4],"registers":{"pc":"0x1"},"frames":[%s]}}]}}"""
			.formatted(RELEASE, frame(CHUNK_URL, 1, 1)));
		JsonNode original = primaryException(event).get("stacktrace").deepCopy();

		symbolicator.symbolicate(event, PROJECT_ID);

		JsonNode stacktrace = primaryException(event).get("stacktrace");
		assertThat(stacktrace.get("frames_omitted")).isEqualTo(original.get("frames_omitted"));
		assertThat(stacktrace.get("registers")).isEqualTo(original.get("registers"));
		assertThat(stacktrace.get("frames").get(0).get("filename").asString()).isEqualTo("src/a.ts");
		assertThat(primaryException(event).get("raw_stacktrace")).isEqualTo(original);
	}

	@Test
	void columnOneBeforeTheNextSegmentMapsToTheEarlierSegment() {
		SourceMapConsumer twoSegments = map("src/a.ts", "AAAA,KAEA", null);

		assertThat(symbolicatedFrame(twoSegments, 1, 5).get("lineno").asInt()).isEqualTo(1);
		assertThat(symbolicatedFrame(twoSegments, 1, 6).get("lineno").asInt()).isEqualTo(3);
	}

	@Test
	void generatedLineAndColumnAreOneBasedAndOriginalPositionIsReportedOneBased() {
		SourceMapConsumer threeLines = map("src/a.ts", "AAAA;AACA;AACG", null);

		ObjectNode frame = symbolicatedFrame(threeLines, 2, 1);
		assertThat(frame.get("lineno").asInt()).isEqualTo(2);
		assertThat(frame.get("colno").asInt()).isEqualTo(1);

		ObjectNode last = symbolicatedFrame(threeLines, 3, 1);
		assertThat(last.get("lineno").asInt()).isEqualTo(3);
		assertThat(last.get("colno").asInt()).isEqualTo(4);
	}

	@Test
	void mappedNameReplacesTheFunctionAndAbsentNameKeepsIt() {
		SourceMapConsumer named = SourceMapConsumer.parse(mapper.readTree("""
				{"version":3,"sources":["src/a.ts"],"names":["placeOrder",""],"mappings":"AAAAA,EAAA,EAAAC"}"""));

		assertThat(symbolicatedFrame(named, 1, 1).get("function").asString()).isEqualTo("placeOrder");
		assertThat(symbolicatedFrame(named, 1, 3).get("function").asString()).isEqualTo("minified");
		assertThat(symbolicatedFrame(named, 1, 5).get("function").asString()).isEqualTo("minified");
	}

	private ObjectNode symbolicatedFrame(SourceMapConsumer map) {
		return symbolicatedFrame(map, 1, 1);
	}

	private ObjectNode symbolicatedFrame(SourceMapConsumer map, int lineno, int colno) {
		artifacts.byRelease.put("chunk-X.js", map);
		ObjectNode event = event(RELEASE, frame(CHUNK_URL, lineno, colno));
		assertThat(symbolicator.symbolicate(event, PROJECT_ID)).isEqualTo(Symbolicator.STATUS_SYMBOLICATED);
		return topFrame(event);
	}

	@Test
	void aSourceMapsNulDoesNotReachTheEvent() {
		artifacts.byRelease.put("chunk-X.js", SourceMapConsumer.parse(mapper.readTree("""
				{"version":3,"sources":["\\u0000vite/preload-helper"],"names":["lo\\u0000ad"],"mappings":"AACAA",\
				"sourcesContent":["be\\u0000fore\\nli\\u0000ne\\naf\\u0000ter"]}""")));
		ObjectNode event = event(RELEASE, frame(CHUNK_URL, 1, 1));

		assertThat(symbolicator.symbolicate(event, PROJECT_ID)).isEqualTo(Symbolicator.STATUS_SYMBOLICATED);

		ObjectNode frame = topFrame(event);
		assertThat(frame.get("filename").asString()).isEqualTo("\uFFFDvite/preload-helper");
		assertThat(frame.get("function").asString()).isEqualTo("lo\uFFFDad");
		assertThat(frame.get("context_line").asString()).isEqualTo("li\uFFFDne");
		assertThat(frame.get("pre_context").get(0).asString()).isEqualTo("be\uFFFDfore");
		assertThat(frame.get("post_context").get(0).asString()).isEqualTo("af\uFFFDter");
	}

	private SourceMapConsumer map(String source, String mappings, String content) {
		String sourcesContent = content == null ? "" : ",\"sourcesContent\":[\"" + content + "\"]";
		return SourceMapConsumer.parse(mapper.readTree("""
				{"version":3,"sources":["%s"]%s,"names":[],"mappings":"%s"}"""
			.formatted(source, sourcesContent, mappings)));
	}

	@Test
	void bareExceptionArrayIsSymbolicatedLikeWrappedValues() {
		artifacts.byRelease.put("chunk-X.js", map("webpack://shop/src/app/checkout.ts", "AAEA", null));
		ObjectNode wrapped = event(RELEASE, frame(CHUNK_URL, 1, 1));
		ObjectNode bare = wrapped.deepCopy();
		bare.set("exception", wrapped.get("exception").get("values").deepCopy());

		assertThat(symbolicator.symbolicate(wrapped, PROJECT_ID)).isEqualTo(Symbolicator.STATUS_SYMBOLICATED);
		assertThat(symbolicator.symbolicate(bare, PROJECT_ID)).isEqualTo(Symbolicator.STATUS_SYMBOLICATED);

		assertThat(bare.get("exception")).isEqualTo(wrapped.get("exception").get("values"));
	}

	private ObjectNode event(String release, String frames) {
		return event(release, null, frames);
	}

	private ObjectNode event(String release, String debugMeta, String frames) {
		String releaseField = release == null ? "" : "\"release\":\"" + release + "\",";
		String debugMetaField = debugMeta == null ? "" : "\"debug_meta\":" + debugMeta + ",";
		return json("""
				{"platform":"javascript",%s%s"exception":{"values":[{"type":"TypeError","value":"boom",\
				"stacktrace":{"frames":[%s]}}]}}""".formatted(releaseField, debugMetaField, frames));
	}

	private static String debugMeta(String codeFile, String debugId) {
		return """
				{"images":[{"type":"sourcemap","code_file":"%s","debug_id":"%s"}]}""".formatted(codeFile, debugId);
	}

	private static String frame(String absPath, int lineno, int colno) {
		return """
				{"abs_path":"%s","function":"minified","lineno":%d,"colno":%d}""".formatted(absPath, lineno, colno);
	}

	private ObjectNode json(String text) {
		return (ObjectNode) mapper.readTree(text);
	}

	private static ObjectNode primaryException(ObjectNode event) {
		return (ObjectNode) event.get("exception").get("values").get(0);
	}

	private static ObjectNode topFrame(ObjectNode event) {
		ArrayNode frames = (ArrayNode) primaryException(event).get("stacktrace").get("frames");
		return (ObjectNode) frames.get(frames.size() - 1);
	}

	private static List<String> filenames(ObjectNode event) {
		List<String> names = new ArrayList<>();
		for (JsonNode frame : primaryException(event).get("stacktrace").get("frames")) {
			names.add(frame.has("filename") ? frame.get("filename").asString() : null);
		}
		return names;
	}

	private static List<String> strings(JsonNode array) {
		List<String> values = new ArrayList<>();
		array.forEach(value -> values.add(value.asString()));
		return values;
	}

	private static List<String> split(String csv) {
		return csv.isEmpty() ? List.of() : List.of(csv.split(","));
	}

	private static String vlq(int value) {
		String digits = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
		return String.valueOf(digits.charAt(value << 1));
	}

	private static final class StubArtifacts extends ArtifactRepository {

		final Map<String, SourceMapConsumer> byDebugId = new HashMap<>();
		final Map<String, SourceMapConsumer> byRelease = new HashMap<>();
		final List<String> debugIdLookups = new ArrayList<>();
		final List<String> releaseLookups = new ArrayList<>();
		SourceMapConsumer fallback;

		StubArtifacts() {
			super(null, null);
		}

		@Override
		public Optional<SourceMapConsumer> findByDebugId(String debugId) {
			debugIdLookups.add(debugId);
			return Optional.ofNullable(byDebugId.get(debugId));
		}

		@Override
		public Optional<SourceMapConsumer> findByReleaseAndFileName(long projectId, String release, String fileName) {
			releaseLookups.add(projectId + "|" + release + "|" + fileName);
			return Optional.ofNullable(byRelease.getOrDefault(fileName, fallback));
		}
	}
}
