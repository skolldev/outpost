package dev.outpost.ingest;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import dev.outpost.pipeline.ProcessedTransaction;
import dev.outpost.pipeline.StreamedSpanPipeline;
import dev.outpost.pipeline.StreamedSpans;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import tools.jackson.databind.JsonNode;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;

class OtlpSpansTest {

	private static final long PROJECT_ID = 7;
	private static final Instant RECEIVED_AT = Instant.parse("2026-07-04T12:00:00Z");
	private static final String TRACE = "5b8efff798038103d269b633813fc60c";

	private final OtlpSpans otlp = new OtlpSpans();
	private final StreamedSpanPipeline pipeline = new StreamedSpanPipeline();

	@Test
	void aRootServerSpanBecomesATransaction() throws IOException {
		StreamedSpans stored = json("""
				{"resourceSpans":[{
				  "resource":{"attributes":[
				    {"key":"service.name","value":{"stringValue":"checkout"}},
				    {"key":"deployment.environment.name","value":{"stringValue":"staging"}},
				    {"key":"service.version","value":{"stringValue":"1.4.2"}}]},
				  "scopeSpans":[{"spans":[{
				    "traceId":"%s","spanId":"b0e6f15b45c36285","name":"GET /orders/{id}","kind":2,
				    "startTimeUnixNano":"1783166399500000000","endTimeUnixNano":"1783166399750000000",
				    "attributes":[{"key":"http.request.method","value":{"stringValue":"GET"}}]
				  }]}]
				}]}""".formatted(TRACE));

		assertThat(stored.spans()).isEmpty();
		assertThat(stored.segments()).singleElement().satisfies(txn -> {
			assertThat(txn.projectId()).isEqualTo(PROJECT_ID);
			assertThat(txn.traceId()).isEqualTo(TRACE);
			assertThat(txn.spanId()).isEqualTo("b0e6f15b45c36285");
			assertThat(txn.parentSpanId()).isNull();
			assertThat(txn.name()).isEqualTo("GET /orders/{id}");
			assertThat(txn.op()).isEqualTo("server");
			assertThat(txn.status()).isEqualTo("unset");
			assertThat(txn.environment()).isEqualTo("staging");
			assertThat(txn.release()).isEqualTo("1.4.2");
			assertThat(txn.startTs()).isEqualTo(Instant.parse("2026-07-04T11:59:59.500Z"));
			assertThat(txn.endTs()).isEqualTo(Instant.parse("2026-07-04T11:59:59.750Z"));
			assertThat(txn.durationMs()).isEqualTo(250.0);
			assertThat(txn.data().path("data").path("http.request.method").asString()).isEqualTo("GET");
			assertThat(txn.data().path("data").path("service.name").asString()).isEqualTo("checkout");
		});
	}

	@ParameterizedTest
	@CsvSource({ "2, 0, true", "5, 0, true", "3, 0, false", "1, 0, false", "4, 0, false", "1, 768, true",
			"1, 256, false", "1, 512, false" })
	void aSpanWithAParentIsATransactionWhenItsParentIsRemoteOrItHandlesARequestOrMessage(int kind, int flags,
			boolean transaction) throws IOException {
		StreamedSpans stored = json("""
				{"resourceSpans":[{"scopeSpans":[{"spans":[{
				  "traceId":"%s","spanId":"b0e6f15b45c36285","parentSpanId":"00f067aa0ba902b7",
				  "name":"work","kind":%d,"flags":%d
				}]}]}]}""".formatted(TRACE, kind, flags));

		assertThat(stored.segments()).hasSize(transaction ? 1 : 0);
		assertThat(stored.spans()).hasSize(transaction ? 0 : 1);
	}

	@Test
	void aSpanLinksToTheNearestTransactionInTheRequestThroughIntermediateSpansAndAcrossResourcesNotItsSentrySegmentId()
			throws IOException {
		StreamedSpans stored = json("""
				{"resourceSpans":[
				  {"scopeSpans":[{"spans":[
				    {"traceId":"%1$s","spanId":"000000000000000c","parentSpanId":"000000000000000b","name":"SELECT","kind":3,
				     "attributes":[{"key":"sentry.segment.id","value":{"stringValue":"000000000000000f"}}]}
				  ]}]},
				  {"scopeSpans":[{"spans":[
				    {"traceId":"%1$s","spanId":"000000000000000a","name":"GET /orders","kind":2},
				    {"traceId":"%1$s","spanId":"000000000000000b","parentSpanId":"000000000000000a","name":"load","kind":1}
				  ]}]}
				]}""".formatted(TRACE));

		ProcessedTransaction txn = only(stored);
		assertThat(stored.spans()).hasSize(2).allSatisfy(span -> assertThat(span.txnId()).isEqualTo(txn.id()));
	}

	@Test
	void aSpanUnderANestedTransactionLinksToTheNestedOne() throws IOException {
		StreamedSpans stored = json("""
				{"resourceSpans":[{"scopeSpans":[{"spans":[
				  {"traceId":"%1$s","spanId":"000000000000000a","name":"outer","kind":1},
				  {"traceId":"%1$s","spanId":"000000000000000b","parentSpanId":"000000000000000a","name":"inner","kind":2},
				  {"traceId":"%1$s","spanId":"000000000000000c","parentSpanId":"000000000000000b","name":"SELECT","kind":3}
				]}]}]}""".formatted(TRACE));

		ProcessedTransaction inner = stored.segments().stream().filter(txn -> txn.name().equals("inner")).findFirst()
			.orElseThrow();
		assertThat(stored.spans()).singleElement().satisfies(span -> assertThat(span.txnId()).isEqualTo(inner.id()));
	}

	@Test
	void aSpanWhoseTransactionIsNotInTheRequestIsLinkedThroughItsOwnSpanIdIgnoringSentrySegmentId()
			throws IOException {
		StreamedSpans stored = json("""
				{"resourceSpans":[{"scopeSpans":[{"spans":[
				  {"traceId":"%1$s","spanId":"000000000000000b","parentSpanId":"000000000000000a","name":"load","kind":1},
				  {"traceId":"%1$s","spanId":"000000000000000c","parentSpanId":"000000000000000b","name":"SELECT","kind":3,
				   "attributes":[{"key":"sentry.segment.id","value":{"stringValue":"000000000000000f"}}]}
				]}]}]}""".formatted(TRACE));

		assertThat(stored.segments()).isEmpty();
		assertThat(stored.spans()).hasSize(2).allSatisfy(span -> assertThat(span.txnId()).isEqualTo(span.id()));
	}

	@ParameterizedTest
	@CsvSource({ "1, internal", "2, server", "3, client", "4, producer", "5, consumer" })
	void opIsTheLowercasedSpanKindOnTransactionsAndSpans(int kind, String op) throws IOException {
		StreamedSpans stored = json("""
				{"resourceSpans":[{"scopeSpans":[{"spans":[
				  {"traceId":"%1$s","spanId":"000000000000000a","name":"root","kind":%2$d},
				  {"traceId":"%1$s","spanId":"000000000000000b","parentSpanId":"000000000000000a","name":"child",
				   "kind":%2$d,"flags":256}
				]}]}]}""".formatted(TRACE, kind));

		assertThat(stored.segments()).extracting(ProcessedTransaction::op).contains(op);
		assertThat(stored.segments().size() + stored.spans().size()).isEqualTo(2);
		stored.spans().forEach(span -> assertThat(span.op()).isEqualTo(op));
		stored.segments().forEach(txn -> assertThat(txn.op()).isEqualTo(op));
	}

	@Test
	void anUnspecifiedKindHasNoOpAndSentryAttributesDeriveNothing() throws IOException {
		ProcessedTransaction txn = only(json("""
				{"resourceSpans":[{"scopeSpans":[{"spans":[{
				  "traceId":"%s","spanId":"000000000000000a","name":"root",
				  "attributes":[
				    {"key":"sentry.op","value":{"stringValue":"http.server"}},
				    {"key":"sentry.environment","value":{"stringValue":"sentry-env"}},
				    {"key":"sentry.release","value":{"stringValue":"sentry-release"}}]
				}]}]}]}""".formatted(TRACE)));

		assertThat(txn.op()).isNull();
		assertThat(txn.environment()).isEqualTo("production");
		assertThat(txn.release()).isNull();
		assertThat(txn.data().path("data").path("sentry.op").asString()).isEqualTo("http.server");
	}

	@ParameterizedTest
	@CsvSource({ "0, unset", "1, ok", "2, error" })
	void statusIsTheOtlpStatusCodeLowercased(int code, String status) throws IOException {
		ProcessedTransaction txn = only(json("""
				{"resourceSpans":[{"scopeSpans":[{"spans":[{
				  "traceId":"%s","spanId":"000000000000000a","name":"root","status":{"code":%d}
				}]}]}]}""".formatted(TRACE, code)));

		assertThat(txn.status()).isEqualTo(status);
		assertThat(txn.data().path("data").has("otel.status_description")).isFalse();
	}

	@Test
	void aStatusMessageIsKeptAsOtelStatusDescription() throws IOException {
		ProcessedTransaction txn = only(json("""
				{"resourceSpans":[{"scopeSpans":[{"spans":[{
				  "traceId":"%s","spanId":"000000000000000a","name":"root",
				  "status":{"code":2,"message":"connection reset"}
				}]}]}]}""".formatted(TRACE)));

		assertThat(txn.data().path("data").path("otel.status_description").asString()).isEqualTo("connection reset");
	}

	@Test
	void spanEventsAndLinksAreKeptBesideTheAttributes() throws IOException {
		ProcessedTransaction txn = only(json("""
				{"resourceSpans":[{"scopeSpans":[{"spans":[{
				  "traceId":"%s","spanId":"000000000000000a","name":"root",
				  "attributes":[{"key":"events","value":{"stringValue":"an attribute, not the events"}}],
				  "events":[{"timeUnixNano":"1783166399600000000","name":"retry",
				             "attributes":[{"key":"attempt","value":{"intValue":"2"}}]}],
				  "links":[{"traceId":"0af7651916cd43dd8448eb211c80319c","spanId":"b7ad6b7169203331",
				            "attributes":[{"key":"link.kind","value":{"stringValue":"follows"}}]}]
				}]}]}]}""".formatted(TRACE)));

		assertThat(txn.data().path("data").path("events").asString()).isEqualTo("an attribute, not the events");
		assertThat(txn.data().path("events")).singleElement().satisfies(event -> {
			assertThat(event.path("name").asString()).isEqualTo("retry");
			assertThat(event.path("timestamp").asString()).isEqualTo("2026-07-04T11:59:59.600Z");
			assertThat(event.path("attributes").path("attempt").asLong()).isEqualTo(2);
		});
		assertThat(txn.data().path("links")).singleElement().satisfies(link -> {
			assertThat(link.path("trace_id").asString()).isEqualTo("0af7651916cd43dd8448eb211c80319c");
			assertThat(link.path("span_id").asString()).isEqualTo("b7ad6b7169203331");
			assertThat(link.path("attributes").path("link.kind").asString()).isEqualTo("follows");
		});
	}

	@Test
	void theStoredPayloadCarriesNoDerivedFields() throws IOException {
		ProcessedTransaction txn = only(json("""
				{"resourceSpans":[{"scopeSpans":[{"spans":[{
				  "traceId":"%s","spanId":"000000000000000a","name":"root","kind":2
				}]}]}]}""".formatted(TRACE)));

		assertThat(txn.data().propertyNames()).containsExactly("data");
	}

	@Test
	void anEmptyNameIsUnnamedOnATransactionAndNoDescriptionOnASpan() throws IOException {
		StreamedSpans stored = json("""
				{"resourceSpans":[{"scopeSpans":[{"spans":[
				  {"traceId":"%1$s","spanId":"000000000000000a","name":"","attributes":[
				    {"key":"sentry.segment.name","value":{"stringValue":"from sentry"}}]},
				  {"traceId":"%1$s","spanId":"000000000000000b","parentSpanId":"000000000000000a","name":"","kind":1}
				]}]}]}""".formatted(TRACE));

		assertThat(only(stored).name()).isEqualTo("<unnamed>");
		assertThat(stored.spans()).singleElement().satisfies(span -> assertThat(span.description()).isNull());
	}

	@Test
	void aSpanWithoutATraceOrSpanIdIsDroppedAndTheRestAreStored() throws IOException {
		StreamedSpans stored = json("""
				{"resourceSpans":[{"scopeSpans":[{"spans":[
				  {"spanId":"000000000000000a","name":"no trace"},
				  {"traceId":"%1$s","name":"no span id"},
				  {"traceId":"%1$s","spanId":"000000000000000c","name":"kept"}
				]}]}]}""".formatted(TRACE));

		assertThat(only(stored).name()).isEqualTo("kept");
	}

	@Test
	void anEndBeforeTheStartIsClampedToTheStart() throws IOException {
		ProcessedTransaction txn = only(json("""
				{"resourceSpans":[{"scopeSpans":[{"spans":[{
				  "traceId":"%s","spanId":"000000000000000a","name":"root",
				  "startTimeUnixNano":"1783166399500000000","endTimeUnixNano":"1783166399400000000"
				}]}]}]}""".formatted(TRACE)));

		assertThat(txn.endTs()).isEqualTo(txn.startTs());
		assertThat(txn.durationMs()).isZero();
	}

	@ParameterizedTest
	@ValueSource(strings = { "{\"resourceSpans\":7}", "[]", "[",
			"{\"resourceSpans\":[7,{\"scopeSpans\":[{\"spans\":[{\"name\":\"valid\"}]}]}]}",
			"{\"resourceSpans\":[{\"scopeSpans\":[7,{\"spans\":[{\"name\":\"valid\"}]}]}]}",
			"{\"resourceSpans\":[{\"scopeSpans\":[{\"spans\":[7,{\"name\":\"valid\"}]}]}]}",
			"{\"resourceSpans\":[{\"scopeSpans\":[{\"spans\":[{\"name\":\"valid\",\"events\":[7]}]}]}]}",
			"{\"resourceSpans\":[{\"scopeSpans\":[{\"spans\":[{\"name\":\"valid\",\"links\":[7]}]}]}]}",
			"{\"resourceSpans\":[{\"scopeSpans\":[{\"spans\":[{\"kind\":\"SIDEWAYS\"}]}]}]}",
			"{\"resourceSpans\":[{\"scopeSpans\":[{\"spans\":[{\"traceId\":\"xyz\"}]}]}]}" })
	void aJsonBodyThatIsNotATraceExportIsMalformed(String body) {
		assertThatThrownBy(() -> json(body)).isInstanceOf(MalformedOtlpException.class);
	}

	@Test
	void scopeAttributesSitBetweenResourceAndSpanAttributes() throws IOException {
		ProcessedTransaction txn = only(json("""
				{"resourceSpans":[{
				  "resource":{"attributes":[{"key":"level","value":{"stringValue":"resource"}},
				                            {"key":"only.resource","value":{"stringValue":"r"}}]},
				  "scopeSpans":[{
				    "scope":{"name":"checkout.orders","attributes":[{"key":"level","value":{"stringValue":"scope"}},
				                                                  {"key":"only.scope","value":{"stringValue":"s"}}]},
				    "spans":[{"traceId":"%s","spanId":"000000000000000a","name":"root",
				              "attributes":[{"key":"level","value":{"stringValue":"span"}}]}]
				  }]
				}]}""".formatted(TRACE)));

		JsonNode attributes = txn.data().path("data");
		assertThat(attributes.path("level").asString()).isEqualTo("span");
		assertThat(attributes.path("only.scope").asString()).isEqualTo("s");
		assertThat(attributes.path("only.resource").asString()).isEqualTo("r");
	}

	@Test
	void aTruncatedProtobufBodyIsMalformed() {
		byte[] truncated = { 0x0a, 0x10, 0x0a };

		assertThatThrownBy(() -> decode(OtlpEncoding.PROTOBUF, truncated)).isInstanceOf(MalformedOtlpException.class);
	}

	@Test
	void aSpanKindMayBeSentByName() throws IOException {
		ProcessedTransaction txn = only(json("""
				{"resourceSpans":[{"scopeSpans":[{"spans":[{
				  "traceId":"%s","spanId":"000000000000000a","parentSpanId":"000000000000000b","name":"q",
				  "kind":"SPAN_KIND_CONSUMER"
				}]}]}]}""".formatted(TRACE)));

		assertThat(txn.op()).isEqualTo("consumer");
	}

	private StreamedSpans json(String body) throws IOException {
		return decode(OtlpEncoding.JSON, body.getBytes(StandardCharsets.UTF_8));
	}

	private StreamedSpans decode(OtlpEncoding encoding, byte[] body) throws IOException {
		return pipeline.process(otlp.decode(PROJECT_ID, RECEIVED_AT, encoding, new ByteArrayInputStream(body)));
	}

	private static ProcessedTransaction only(StreamedSpans stored) {
		assertThat(stored.segments()).hasSize(1);
		return stored.segments().get(0);
	}
}
