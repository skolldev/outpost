package dev.outpost.ingest;

import dev.outpost.config.OutpostProperties;
import dev.outpost.config.QueryParameter;
import dev.outpost.logging.LogThrottle;
import tools.jackson.databind.JsonNode;
import jakarta.servlet.http.HttpServletRequest;
import java.io.EOFException;
import java.io.IOException;
import java.io.InputStream;
import java.time.Duration;
import java.time.Instant;
import java.util.EnumMap;
import java.util.Map;
import java.util.UUID;
import java.util.zip.ZipException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/{projectId:\\d+}")
public class EnvelopeController {

	private static final Logger log = LoggerFactory.getLogger(EnvelopeController.class);
	private static final int RETRY_AFTER_SECONDS = 30;

	private final LogThrottle spoolFailures = new LogThrottle(Duration.ofMinutes(1));
	private final LogThrottle unreadableItems = new LogThrottle(Duration.ofMinutes(10));
	private final EnvelopeParser parser;
	private final EnvelopeSpool spool;
	private final IngestAuthenticator authenticator;
	private final IngestQueue queue;
	private final ClientReportCounters clientReports;
	private final IngestMetrics metrics;
	private final OutpostProperties properties;

	public EnvelopeController(EnvelopeParser parser, EnvelopeSpool spool, IngestAuthenticator authenticator,
			IngestQueue queue, ClientReportCounters clientReports, IngestMetrics metrics,
			OutpostProperties properties) {
		this.parser = parser;
		this.spool = spool;
		this.authenticator = authenticator;
		this.queue = queue;
		this.clientReports = clientReports;
		this.metrics = metrics;
		this.properties = properties;
	}

	@PostMapping(path = "/envelope/", consumes = { "application/x-sentry-envelope", "text/plain", "*/*" })
	public ResponseEntity<Map<String, String>> envelope(@PathVariable long projectId, HttpServletRequest request) {
		Instant receivedAt = Instant.now();
		SpoolFile spoolFile;
		try {
			spoolFile = spool.write(request);
		}
		catch (EnvelopeSpool.SpoolWriteException e) {
			if (e.clientStoppedSending()) {
				log.debug("client stopped sending an envelope for project {}", projectId);
			}
			else {
				metrics.spoolWriteFailed();
				spoolFailures.suppressedSinceLastLine("spool")
					.ifPresent(suppressed -> log.error(
							"failed to spool envelope for project {} ({} similar lines suppressed)", projectId,
							suppressed, e.getCause()));
			}
			throw e;
		}

		boolean queued = false;
		try {
			String key = authenticator.keyFromRequest(request.getHeader("X-Sentry-Auth"),
					QueryParameter.first(request, "sentry_key"));
			if (key == null) {
				key = authenticator.keyFromDsn(dsn(spoolFile));
			}
			if (!authenticator.isValidKey(projectId, key)) {
				metrics.envelope(IngestMetrics.Outcome.FORBIDDEN);
				return ResponseEntity.status(HttpStatus.FORBIDDEN)
					.body(Map.of("detail", "invalid or inactive DSN key", "dsn", properties.dsn(key, projectId)));
			}

			Inspection inspection = inspect(spoolFile);
			reportUnreadableItems(projectId, inspection.unreadableItems());
			if (inspection.itemCounts().isEmpty()) {
				if (inspection.hasClientReport()) {
					recordClientReports(projectId, spoolFile);
				}
				metrics.envelope(IngestMetrics.Outcome.ACCEPTED);
				return ResponseEntity.ok(Map.of("id", eventId(inspection)));
			}

			QueuedEnvelope envelope = new QueuedEnvelope(projectId, receivedAt, spoolFile);
			if (!queue.offer(envelope)) {
				if (inspection.hasClientReport()) {
					recordClientReports(projectId, spoolFile);
				}
				recordItems(inspection, false);
				metrics.envelope(IngestMetrics.Outcome.REJECTED);
				return ResponseEntity.status(HttpStatus.TOO_MANY_REQUESTS)
					.header("Retry-After", String.valueOf(RETRY_AFTER_SECONDS))
					.header("X-Sentry-Rate-Limits", RETRY_AFTER_SECONDS + ":all:organization")
					.body(Map.of("detail", "ingest buffer full"));
			}
			queued = true;
			recordItems(inspection, true);
			metrics.envelope(IngestMetrics.Outcome.ACCEPTED);
			return ResponseEntity.ok(Map.of("id", eventId(inspection)));
		}
		catch (EOFException | ZipException e) {
			if (!spoolFile.gzip()) {
				log.error("failed to read spooled envelope for project {} from {}", projectId, spoolFile.path(), e);
				throw new EnvelopeSpool.SpoolReadException(e);
			}
			throw new EnvelopeParser.MalformedEnvelopeException("invalid gzip body");
		}
		catch (IOException e) {
			log.error("failed to read spooled envelope for project {} from {}", projectId, spoolFile.path(), e);
			throw new EnvelopeSpool.SpoolReadException(e);
		}
		finally {
			if (!queued) {
				spool.delete(spoolFile);
			}
		}
	}

	@PostMapping({ "/security/", "/minidump/" })
	public ResponseEntity<Void> notImplemented() {
		return ResponseEntity.notFound().build();
	}

	private void reportUnreadableItems(long projectId, int count) {
		if (count > 0) {
			unreadableItems.suppressedSinceLastLine(projectId)
				.ifPresent(suppressed -> log.info(
						"accepted an envelope for project {} but skipped {} unreadable items ({} similar lines suppressed)",
						projectId, count, suppressed));
		}
	}

	private String dsn(SpoolFile spoolFile) throws IOException {
		try (InputStream in = spool.open(spoolFile)) {
			return parser.dsn(in);
		}
	}

	private Inspection inspect(SpoolFile spoolFile) throws IOException {
		InspectionBuilder inspection = new InspectionBuilder();
		JsonNode header;
		try (InputStream in = spool.open(spoolFile)) {
			header = parser.parse(in, inspection::accept);
		}
		return inspection.build(header);
	}

	private void recordClientReports(long projectId, SpoolFile spoolFile) throws IOException {
		try (InputStream in = spool.open(spoolFile)) {
			parser.parse(in, item -> {
				if (item.kind() != Envelope.ItemKind.CLIENT_REPORT) {
					return;
				}
				JsonNode report = parser.parseObjectPayload(item);
				if (report != null) {
					clientReports.record(projectId, report);
				}
			});
		}
	}

	private void recordItems(Inspection inspection, boolean accepted) {
		for (IngestMetrics.Signal signal : IngestMetrics.Signal.values()) {
			for (int i = 0; i < inspection.itemCounts().getOrDefault(signal, 0); i++) {
				if (accepted) {
					metrics.itemQueued(signal);
				}
				else {
					metrics.itemRejected(signal);
				}
			}
		}
	}

	private String eventId(Inspection inspection) {
		if (inspection.header().hasNonNull("event_id")) {
			return inspection.header().get("event_id").asString();
		}
		if (inspection.itemEventId() != null) {
			return inspection.itemEventId();
		}
		return UUID.randomUUID().toString().replace("-", "");
	}

	@ExceptionHandler(EnvelopeParser.MalformedEnvelopeException.class)
	public ResponseEntity<Map<String, String>> malformed(EnvelopeParser.MalformedEnvelopeException e) {
		metrics.envelope(IngestMetrics.Outcome.MALFORMED);
		return ResponseEntity.badRequest().body(Map.of("detail", e.getMessage()));
	}

	@ExceptionHandler(EnvelopeParser.OversizeException.class)
	public ResponseEntity<Map<String, String>> oversize(EnvelopeParser.OversizeException e) {
		metrics.envelope(IngestMetrics.Outcome.OVERSIZE);
		return ResponseEntity.status(HttpStatus.CONTENT_TOO_LARGE).body(Map.of("detail", e.getMessage()));
	}

	@ExceptionHandler(EnvelopeSpool.SpoolWriteException.class)
	public ResponseEntity<Map<String, String>> spoolWriteFailure() {
		return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
			.body(Map.of("detail", "unable to spool envelope"));
	}

	@ExceptionHandler(EnvelopeSpool.SpoolReadException.class)
	public ResponseEntity<Map<String, String>> spoolReadFailure() {
		return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
			.body(Map.of("detail", "unable to read spooled envelope"));
	}

	private class InspectionBuilder {

		private final EnumMap<IngestMetrics.Signal, Integer> itemCounts =
				new EnumMap<>(IngestMetrics.Signal.class);
		private String itemEventId;
		private boolean hasClientReport;
		private int unreadableItems;

		void accept(Envelope.Item item) {
			if (item.kind() == Envelope.ItemKind.CLIENT_REPORT) {
				hasClientReport = true;
				return;
			}
			Envelope.SignalItem signalItem = parser.signalItem(item);
			if (signalItem == null) {
				if (item.signal() != null) {
					unreadableItems++;
				}
				return;
			}
			itemCounts.merge(signalItem.signal(), 1, Integer::sum);
			JsonNode payload = signalItem.payload();
			if (signalItem.signal() == IngestMetrics.Signal.ERROR && itemEventId == null
					&& payload.hasNonNull("event_id")) {
				itemEventId = payload.get("event_id").asString();
			}
		}

		Inspection build(JsonNode header) {
			return new Inspection(header, itemEventId, Map.copyOf(itemCounts), hasClientReport, unreadableItems);
		}
	}

	private record Inspection(JsonNode header, String itemEventId,
			Map<IngestMetrics.Signal, Integer> itemCounts, boolean hasClientReport, int unreadableItems) {
	}
}
