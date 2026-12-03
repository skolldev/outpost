package dev.outpost.ingest;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.google.protobuf.ByteString;

import dev.outpost.pipeline.LogPipeline;
import io.opentelemetry.proto.collector.logs.v1.ExportLogsServiceRequest;
import io.opentelemetry.proto.common.v1.AnyValue;
import io.opentelemetry.proto.common.v1.KeyValue;
import io.opentelemetry.proto.logs.v1.LogRecord;
import io.opentelemetry.proto.logs.v1.ResourceLogs;
import io.opentelemetry.proto.logs.v1.ScopeLogs;
import io.opentelemetry.proto.logs.v1.SeverityNumber;
import io.opentelemetry.proto.resource.v1.Resource;
import dev.outpost.pipeline.ProcessedLog;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;

class OtlpLogsTest {

	private static final long PROJECT_ID = 7;
	private static final Instant RECEIVED_AT = Instant.parse("2026-07-04T12:00:00Z");

	private final OtlpLogs otlp = new OtlpLogs();
	private final LogPipeline pipeline = new LogPipeline();

	@Test
	void jsonLogRecordBecomesALogRecord() throws IOException {
		List<ProcessedLog> records = json("""
				{"resourceLogs":[{"scopeLogs":[{"logRecords":[{
				  "timeUnixNano":"1783166399500000000",
				  "severityNumber":13,
				  "severityText":"WARN",
				  "body":{"stringValue":"cart total mismatch"},
				  "traceId":"5b8efff798038103d269b633813fc60c",
				  "spanId":"b0e6f15b45c36285",
				  "attributes":[{"key":"cart.id","value":{"stringValue":"c-42"}}]
				}]}]}]}""");

		assertThat(records).hasSize(1);
		ProcessedLog record = records.get(0);
		assertThat(record.projectId()).isEqualTo(PROJECT_ID);
		assertThat(record.timestamp()).isEqualTo(Instant.parse("2026-07-04T11:59:59.500Z"));
		assertThat(record.level()).isEqualTo("warn");
		assertThat(record.severityNumber()).isEqualTo(13);
		assertThat(record.body()).isEqualTo("cart total mismatch");
		assertThat(record.traceId()).isEqualTo("5b8efff798038103d269b633813fc60c");
		assertThat(record.spanId()).isEqualTo("b0e6f15b45c36285");
		assertThat(record.attributes().get("cart.id").asString()).isEqualTo("c-42");
	}

	@Test
	void attributesKeepTheirTypeAndTheMostSpecificLevelWins() throws IOException {
		ProcessedLog record = json("""
				{"resourceLogs":[{
				  "resource":{"attributes":[
				    {"key":"service.name","value":{"stringValue":"checkout"}},
				    {"key":"host.cores","value":{"intValue":"8"}},
				    {"key":"shadowed","value":{"stringValue":"resource"}},
				    {"key":"scope.shadowed","value":{"stringValue":"resource"}}
				  ]},
				  "scopeLogs":[{
				    "scope":{"name":"io.shop","attributes":[
				      {"key":"shadowed","value":{"stringValue":"scope"}},
				      {"key":"scope.shadowed","value":{"stringValue":"scope"}}
				    ]},
				    "logRecords":[{
				      "body":{"stringValue":"typed"},
				      "attributes":[
				        {"key":"shadowed","value":{"stringValue":"record"}},
				        {"key":"cart.gift","value":{"boolValue":true}},
				        {"key":"cart.size","value":{"intValue":"9007199254740993"}},
				        {"key":"cart.total","value":{"doubleValue":12.5}},
				        {"key":"cart.skus","value":{"arrayValue":{"values":[{"stringValue":"a"},{"intValue":"2"}]}}},
				        {"key":"cart.meta","value":{"kvlistValue":{"values":[{"key":"value","value":{"boolValue":false}}]}}}
				      ]
				    }]
				  }]
				}]}""").get(0);

		assertThat(record.attributes().get("service.name").isString()).isTrue();
		assertThat(record.attributes().get("service.name").asString()).isEqualTo("checkout");
		assertThat(record.attributes().get("host.cores").isIntegralNumber()).isTrue();
		assertThat(record.attributes().get("host.cores").asLong()).isEqualTo(8);
		assertThat(record.attributes().get("cart.gift").isBoolean()).isTrue();
		assertThat(record.attributes().get("cart.size").asLong()).isEqualTo(9007199254740993L);
		assertThat(record.attributes().get("cart.total").isDouble()).isTrue();
		assertThat(record.attributes().get("cart.total").asDouble()).isEqualTo(12.5);
		assertThat(record.attributes().get("cart.skus").toString()).isEqualTo("[\"a\",2]");
		assertThat(record.attributes().get("cart.meta").toString()).isEqualTo("{\"value\":false}");
		assertThat(record.attributes().get("shadowed").asString()).isEqualTo("record");
		assertThat(record.attributes().get("scope.shadowed").asString()).isEqualTo("scope");
	}

	@Test
	void aZeroTimeTakesTheObservedTime() throws IOException {
		ProcessedLog record = singleRecord("""
				"timeUnixNano":"0","observedTimeUnixNano":"1783166399250000000\"""");

		assertThat(record.timestamp()).isEqualTo(Instant.parse("2026-07-04T11:59:59.250Z"));
	}

	@Test
	void withNoTimeAtAllTheRecordIsStampedWhenReceived() throws IOException {
		ProcessedLog record = singleRecord("""
				"body":{"stringValue":"untimed"}""");

		assertThat(record.timestamp()).isEqualTo(RECEIVED_AT);
	}

	@ParameterizedTest
	@CsvSource({ "1, trace", "4, trace", "5, debug", "8, debug", "9, info", "12, info", "13, warn", "16, warn",
			"17, error", "20, error", "21, fatal", "24, fatal" })
	void withNoSeverityTextTheLevelComesFromTheSeverityNumberRange(int severityNumber, String level)
			throws IOException {
		ProcessedLog record = singleRecord("\"severityNumber\":" + severityNumber);

		assertThat(record.level()).isEqualTo(level);
		assertThat(record.severityNumber()).isEqualTo(severityNumber);
	}

	@ParameterizedTest
	@CsvSource({ "17, ERROR, error", "13, WARNING, warn", "9, Information, info", "0, Notice, notice",
			"0, CRITICAL, critical" })
	void theSeverityNumberRangeOutranksTheSeverityTextWhichIsLowercased(int severityNumber, String severityText,
			String level) throws IOException {
		ProcessedLog record = singleRecord(
				"\"severityNumber\":" + severityNumber + ",\"severityText\":\"" + severityText + "\"");

		assertThat(record.level()).isEqualTo(level);
	}

	@Test
	void withNoSeverityAtAllTheRecordHasNoSeverityNumber() throws IOException {
		ProcessedLog record = singleRecord("""
				"body":{"stringValue":"plain"}""");

		assertThat(record.severityNumber()).isNull();
		assertThat(record.level()).isEqualTo("info");
	}

	@Test
	void aNonStringBodyIsStoredAsJson() throws IOException {
		ProcessedLog record = singleRecord("""
				"body":{"kvlistValue":{"values":[
				  {"key":"order","value":{"intValue":"42"}},
				  {"key":"items","value":{"arrayValue":{"values":[{"stringValue":"sku-1"}]}}}
				]}}""");

		assertThat(record.body()).isEqualTo("{\"order\":42,\"items\":[\"sku-1\"]}");
	}

	@Test
	void aRecordWithoutABodyHasAnEmptyBody() throws IOException {
		ProcessedLog record = singleRecord("\"severityNumber\":9");

		assertThat(record.body()).isEmpty();
	}

	@ParameterizedTest
	@CsvSource(delimiter = '|', nullValues = "none", value = {
			"none | none | production",
			"staging | none | staging",
			"none | qa | qa",
			"staging | qa | staging" })
	void theResourceDeploymentEnvironmentSetsTheEnvironment(String current, String legacy, String environment)
			throws IOException {
		StringBuilder attributes = new StringBuilder("{\"key\":\"service.name\",\"value\":{\"stringValue\":\"shop\"}}");
		if (current != null) {
			attributes.append(",{\"key\":\"deployment.environment.name\",\"value\":{\"stringValue\":\"")
				.append(current)
				.append("\"}}");
		}
		if (legacy != null) {
			attributes.append(",{\"key\":\"deployment.environment\",\"value\":{\"stringValue\":\"")
				.append(legacy)
				.append("\"}}");
		}

		ProcessedLog record = json("{\"resourceLogs\":[{\"resource\":{\"attributes\":[" + attributes
				+ "]},\"scopeLogs\":[{\"logRecords\":[{\"body\":{\"stringValue\":\"x\"}}]}]}]}").get(0);

		assertThat(record.environment()).isEqualTo(environment);
		assertThat(record.release()).isNull();
		assertThat(record.attributes().has("sentry.environment")).isFalse();
		assertThat(record.attributes().get("service.name").asString()).isEqualTo("shop");
	}

	@Test
	void theResourceServiceVersionSetsTheRelease() throws IOException {
		ProcessedLog record = json("""
				{"resourceLogs":[{
				  "resource":{"attributes":[{"key":"service.version","value":{"stringValue":"2.3.1"}}]},
				  "scopeLogs":[{"logRecords":[{"body":{"stringValue":"x"}}]}]
				}]}""").get(0);

		assertThat(record.release()).isEqualTo("2.3.1");
		assertThat(record.attributes().get("service.version").asString()).isEqualTo("2.3.1");
		assertThat(record.attributes().has("sentry.release")).isFalse();
		assertThat(record.attributes().has("sentry.environment")).isFalse();
	}

	@Test
	void protobufLogRecordBecomesALogRecord() throws IOException {
		ExportLogsServiceRequest request = ExportLogsServiceRequest.newBuilder()
			.addResourceLogs(ResourceLogs.newBuilder()
				.setResource(Resource.newBuilder().addAttributes(attribute("deployment.environment.name",
						AnyValue.newBuilder().setStringValue("staging"))))
				.addScopeLogs(ScopeLogs.newBuilder()
					.addLogRecords(LogRecord.newBuilder()
						.setTimeUnixNano(1_783_166_399_500_000_000L)
						.setSeverityNumber(SeverityNumber.SEVERITY_NUMBER_ERROR)
						.setBody(AnyValue.newBuilder().setStringValue("payment declined"))
						.setTraceId(ByteString.fromHex("5b8efff798038103d269b633813fc60c"))
						.setSpanId(ByteString.fromHex("b0e6f15b45c36285"))
						.addAttributes(attribute("retry", AnyValue.newBuilder().setIntValue(3))))))
			.build();

		List<ProcessedLog> records = decode(OtlpLogs.Encoding.PROTOBUF, request.toByteArray());

		assertThat(records).singleElement().satisfies(record -> {
			assertThat(record.timestamp()).isEqualTo(Instant.parse("2026-07-04T11:59:59.500Z"));
			assertThat(record.level()).isEqualTo("error");
			assertThat(record.severityNumber()).isEqualTo(17);
			assertThat(record.body()).isEqualTo("payment declined");
			assertThat(record.environment()).isEqualTo("staging");
			assertThat(record.traceId()).isEqualTo("5b8efff798038103d269b633813fc60c");
			assertThat(record.spanId()).isEqualTo("b0e6f15b45c36285");
			assertThat(record.attributes().get("retry").isIntegralNumber()).isTrue();
		});
	}

	@ParameterizedTest
	@ValueSource(strings = { "not json", "[]", "{\"resourceLogs\":{}}",
			"{\"resourceLogs\":[{\"scopeLogs\":[{\"logRecords\":[{\"traceId\":\"zz\"}]}]}]}",
			"{\"resourceLogs\":[{\"scopeLogs\":[{\"logRecords\":[{\"timeUnixNano\":\"soon\"}]}]}]}",
			"{\"resourceLogs\":[{\"scopeLogs\":[{\"logRecords\":[{\"timeUnixNano\":\"-1\"}]}]}]}",
			"{\"resourceLogs\":[7,{\"scopeLogs\":[{\"logRecords\":[{}]}]}]}",
			"{\"resourceLogs\":[{\"scopeLogs\":[7,{\"logRecords\":[{}]}]}]}",
			"{\"resourceLogs\":[{\"scopeLogs\":[{\"logRecords\":[7]}]}]}",
			"{\"resourceLogs\":[{\"scopeLogs\":[{\"logRecords\":[{\"attributes\":[7]}]}]}]}" })
	void anUndecodableJsonBodyIsMalformed(String body) {
		assertThatThrownBy(() -> json(body)).isInstanceOf(OtlpLogs.MalformedOtlpException.class);
	}

	@Test
	void jsonScalarsWrittenInTheirAlternativeFormsKeepTheirType() throws IOException {
		ProcessedLog record = singleRecord("""
				"attributes":[
				  {"key":"blob","value":{"bytesValue":"aGVsbG8="}},
				  {"key":"ratio","value":{"doubleValue":"59.9"}},
				  {"key":"overflow","value":{"doubleValue":"Infinity"}},
				  {"key":"count","value":{"intValue":3.0}}
				]""");

		assertThat(record.attributes().get("blob").asString()).isEqualTo("aGVsbG8=");
		assertThat(record.attributes().get("ratio").isDouble()).isTrue();
		assertThat(record.attributes().get("ratio").asDouble()).isEqualTo(59.9);
		assertThat(record.attributes().get("overflow").asString()).isEqualTo("Infinity");
		assertThat(record.attributes().get("count").isIntegralNumber()).isTrue();
		assertThat(record.attributes().get("count").asLong()).isEqualTo(3);
	}

	@Test
	void anUndecodableProtobufBodyIsMalformed() {
		byte[] truncated = { 0x0a, 0x7f, 0x01 };

		assertThatThrownBy(() -> decode(OtlpLogs.Encoding.PROTOBUF, truncated))
			.isInstanceOf(OtlpLogs.MalformedOtlpException.class);
	}

	private static KeyValue attribute(String key, AnyValue.Builder value) {
		return KeyValue.newBuilder().setKey(key).setValue(value).build();
	}

	@Test
	void theResourceDeploymentEnvironmentAndServiceVersionOutrankSentryAttributes() throws IOException {
		ProcessedLog record = json("""
				{"resourceLogs":[{
				  "resource":{"attributes":[
				    {"key":"deployment.environment.name","value":{"stringValue":"staging"}},
				    {"key":"service.version","value":{"stringValue":"2.3.1"}}
				  ]},
				  "scopeLogs":[{"logRecords":[{
				    "body":{"stringValue":"x"},
				    "attributes":[
				      {"key":"sentry.environment","value":{"stringValue":"prod"}},
				      {"key":"sentry.release","value":{"stringValue":"shop@9"}}
				    ]
				  }]}]
				}]}""").get(0);

		assertThat(record.environment()).isEqualTo("staging");
		assertThat(record.release()).isEqualTo("2.3.1");
	}

	private ProcessedLog singleRecord(String recordFields) throws IOException {
		List<ProcessedLog> records = json("{\"resourceLogs\":[{\"scopeLogs\":[{\"logRecords\":[{" + recordFields
				+ "}]}]}]}");
		assertThat(records).hasSize(1);
		return records.get(0);
	}

	private List<ProcessedLog> json(String body) throws IOException {
		return decode(OtlpLogs.Encoding.JSON, body.getBytes(StandardCharsets.UTF_8));
	}

	private List<ProcessedLog> decode(OtlpLogs.Encoding encoding, byte[] body) throws IOException {
		IngestItem.LogBatch batch = otlp.decode(PROJECT_ID, RECEIVED_AT, encoding, new ByteArrayInputStream(body));
		return pipeline.process(batch);
	}
}
