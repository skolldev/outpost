package dev.outpost.ingest;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Random;
import java.util.TreeMap;
import java.util.function.Consumer;
import java.util.zip.GZIPOutputStream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

class EnvelopeParserDifferentialTest {

	private static final int CASES = Integer.getInteger("differential.cases", 40_000);
	private static final int DECOMPRESSED_LIMIT = 60_000;

	@TempDir Path directory;

	private interface Parser { JsonNode parse(InputStream in, Consumer<Envelope.Item> items) throws IOException; }

	private record Outcome(String result, List<String> items) { }

	@Test
	void bothParsersAgreeOnEveryEnvelope() throws Exception {
		ObjectMapper mapper = new ObjectMapper();
		BaselineEnvelopeParser before = new BaselineEnvelopeParser(mapper);
		EnvelopeParser after = new EnvelopeParser(mapper);
		EnvelopeSpool spool = new EnvelopeSpool(directory, 4_194_304, DECOMPRESSED_LIMIT);
		Map<String, Integer> outcomes = new TreeMap<>();
		Map<String, Integer> changedReasons = new TreeMap<>();
		int itemsBeforeFailureDiffer = 0;
		Path path = directory.resolve("case.spool");
		for (int seed = 0; seed < CASES; seed++) {
			Random random = new Random(seed);
			byte[] body = envelope(random);
			if (random.nextInt(3) == 0) body = damage(random, body);
			boolean gzip = random.nextBoolean();
			if (gzip) {
				ByteArrayOutputStream out = new ByteArrayOutputStream();
				try (GZIPOutputStream zip = new GZIPOutputStream(out)) { zip.write(body); }
				body = out.toByteArray();
				if (random.nextInt(6) == 0) body = damage(random, body);
			}
			Files.write(path, body);
			SpoolFile file = new SpoolFile(path, gzip);
			Outcome old = run(spool, file, before::parse);
			Outcome now = run(spool, file, after::parse);
			outcomes.merge((gzip ? "gzip " : "plain ") + (old.result().startsWith("ok") ? "ok" : old.result()), 1, Integer::sum);
			assertThat(now.result().startsWith("ok")).as("seed %d accepted by one parser only: %s / %s", seed, old.result(), now.result())
				.isEqualTo(old.result().startsWith("ok"));
			if (old.result().startsWith("ok")) {
				assertThat(now).as("seed %d", seed).isEqualTo(old);
				continue;
			}
			if (!now.items().equals(old.items())) itemsBeforeFailureDiffer++;
			if (!now.result().equals(old.result())) {
				changedReasons.merge((gzip ? "gzip " : "plain ") + status(old, gzip) + " -> " + status(now, gzip) + ": " + old.result() + " -> " + now.result(), 1, Integer::sum);
			}
		}
		System.out.printf("DIFFERENTIAL parser: %d envelopes agree; %d failed envelopes delivered a different number of items first; outcomes %s%n",
				CASES, itemsBeforeFailureDiffer, outcomes);
		changedReasons.forEach((reason, count) -> System.out.printf("DIFFERENTIAL parser reason changed %d x %s%n", count, reason));
		assertThat(changedReasons.keySet()).as("an uncompressed envelope never changes its reason").noneMatch(reason -> reason.startsWith("plain"));
	}

	private static int status(Outcome outcome, boolean gzip) {
		String failure = outcome.result().split(":")[0];
		return switch (failure) {
			case "OversizeException" -> 413;
			case "MalformedEnvelopeException" -> 400;
			case "EOFException", "ZipException" -> gzip ? 400 : 500;
			default -> 500;
		};
	}

	private static Outcome run(EnvelopeSpool spool, SpoolFile file, Parser parser) {
		List<String> items = new ArrayList<>();
		try (InputStream in = spool.open(file)) {
			JsonNode header = parser.parse(in, item -> items.add(item.header() + "|" + java.util.Base64.getEncoder().encodeToString(item.payload())));
			return new Outcome("ok " + header, items);
		}
		catch (IOException | RuntimeException e) {
			return new Outcome(e.getClass().getSimpleName() + ": " + e.getMessage(), items);
		}
	}

	private static byte[] envelope(Random random) throws IOException {
		ByteArrayOutputStream out = new ByteArrayOutputStream();
		out.write("{\"event_id\":\"ünï\"}".getBytes(StandardCharsets.UTF_8));
		if (random.nextInt(20) != 0) out.write('\n');
		for (int items = random.nextInt(5); items > 0; items--) {
			if (random.nextInt(8) == 0) out.write('\n');
			byte[] payload = new byte[List.of(0, 1, 2, 100, 2000, 2047, 2048, 2049, 4096, 9000, 30_000).get(random.nextInt(11)) + random.nextInt(3)];
			boolean length = random.nextBoolean();
			random.nextBytes(payload);
			if (!length) for (int i = 0; i < payload.length; i++) if (payload[i] == '\n') payload[i] = 'x';
			String type = List.of("event", "attachment", "client_report", "log").get(random.nextInt(4));
			String lengthField = !length ? "" : ",\"length\":" + switch (random.nextInt(30)) {
				case 0 -> "-1"; case 1 -> "1.5"; case 2 -> "99999999999999999999"; case 3 -> "2000000"; case 4 -> String.valueOf(payload.length + 5);
				default -> String.valueOf(payload.length); };
			out.write(("{\"type\":\"" + type + "\"" + lengthField + "}\n").getBytes(StandardCharsets.UTF_8));
			out.write(payload);
			if (random.nextInt(10) != 0) out.write('\n');
		}
		return out.toByteArray();
	}

	private static byte[] damage(Random random, byte[] body) {
		if (body.length == 0) return body;
		if (random.nextBoolean()) return java.util.Arrays.copyOf(body, random.nextInt(body.length));
		byte[] damaged = body.clone();
		damaged[random.nextInt(damaged.length)] = (byte) random.nextInt();
		return damaged;
	}
}
