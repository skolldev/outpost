package dev.outpost.ingest;

import jakarta.servlet.http.HttpServletRequest;
import java.io.EOFException;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.Map;
import java.util.zip.ZipException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.http.InvalidMediaTypeException;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.ObjectMapper;

@RestController
@RequestMapping("/api/{projectId:\\d+}/integration/otlp")
public class OtlpLogsController {

	private static final Logger log = LoggerFactory.getLogger(OtlpLogsController.class);
	private static final int RETRY_AFTER_SECONDS = 30;
	private static final MediaType PROTOBUF = MediaType.parseMediaType("application/x-protobuf");
	private static final ObjectMapper JSON = new ObjectMapper();

	private final EnvelopeSpool spool;
	private final IngestAuthenticator authenticator;
	private final IngestQueue queue;
	private final IngestMetrics metrics;

	public OtlpLogsController(EnvelopeSpool spool, IngestAuthenticator authenticator, IngestQueue queue,
			IngestMetrics metrics) {
		this.spool = spool;
		this.authenticator = authenticator;
		this.queue = queue;
		this.metrics = metrics;
	}

	@PostMapping("/v1/logs")
	public ResponseEntity<byte[]> logs(@PathVariable long projectId, HttpServletRequest request) {
		Instant receivedAt = Instant.now();
		String key = authenticator.extractKey(request.getHeader("X-Sentry-Auth"), null, null);
		if (!authenticator.isValidKey(projectId, key)) {
			metrics.envelope(IngestMetrics.Outcome.FORBIDDEN);
			return error(HttpStatus.FORBIDDEN, "invalid or inactive project key");
		}
		QueuedEnvelope.Format format = format(request.getContentType());
		if (format == null) {
			metrics.envelope(IngestMetrics.Outcome.MALFORMED);
			return error(HttpStatus.BAD_REQUEST, "unsupported content type; send application/x-protobuf or application/json");
		}

		SpoolFile spoolFile;
		try {
			spoolFile = spool.write(request);
		}
		catch (EnvelopeSpool.SpoolWriteException e) {
			log.error("failed to spool OTLP logs for project {}", projectId, e.getCause());
			throw e;
		}

		boolean queued = false;
		try {
			if (spoolFile.gzip()) {
				verifyGzip(spoolFile);
			}
			if (!queue.offer(new QueuedEnvelope(projectId, receivedAt, spoolFile, format))) {
				metrics.itemRejected(IngestMetrics.Signal.LOG);
				metrics.envelope(IngestMetrics.Outcome.REJECTED);
				return ResponseEntity.status(HttpStatus.TOO_MANY_REQUESTS)
					.header("Retry-After", String.valueOf(RETRY_AFTER_SECONDS))
					.contentType(MediaType.APPLICATION_JSON)
					.body(detail("ingest buffer full"));
			}
			queued = true;
			metrics.itemQueued(IngestMetrics.Signal.LOG);
			metrics.envelope(IngestMetrics.Outcome.ACCEPTED);
			return format == QueuedEnvelope.Format.OTLP_LOGS_PROTOBUF
					? ResponseEntity.ok().contentType(PROTOBUF).body(new byte[0])
					: ResponseEntity.ok().contentType(MediaType.APPLICATION_JSON).body("{}".getBytes(StandardCharsets.UTF_8));
		}
		catch (EOFException | ZipException e) {
			metrics.envelope(IngestMetrics.Outcome.MALFORMED);
			return error(HttpStatus.BAD_REQUEST, "invalid gzip body");
		}
		catch (IOException e) {
			log.error("failed to read spooled OTLP logs for project {} from {}", projectId, spoolFile.path(), e);
			throw new EnvelopeSpool.SpoolReadException(e);
		}
		finally {
			if (!queued) {
				spool.delete(spoolFile);
			}
		}
	}

	private static QueuedEnvelope.Format format(String contentType) {
		if (contentType == null) {
			return null;
		}
		MediaType mediaType;
		try {
			mediaType = MediaType.parseMediaType(contentType);
		}
		catch (InvalidMediaTypeException e) {
			return null;
		}
		if (mediaType.equalsTypeAndSubtype(PROTOBUF)) {
			return QueuedEnvelope.Format.OTLP_LOGS_PROTOBUF;
		}
		if (mediaType.equalsTypeAndSubtype(MediaType.APPLICATION_JSON)) {
			return QueuedEnvelope.Format.OTLP_LOGS_JSON;
		}
		return null;
	}

	private void verifyGzip(SpoolFile spoolFile) throws IOException {
		try (InputStream in = spool.open(spoolFile)) {
			in.transferTo(OutputStream.nullOutputStream());
		}
	}

	private static ResponseEntity<byte[]> error(HttpStatus status, String detail) {
		return ResponseEntity.status(status).contentType(MediaType.APPLICATION_JSON).body(detail(detail));
	}

	private static byte[] detail(String detail) {
		return JSON.writeValueAsBytes(Map.of("detail", detail));
	}

	@ExceptionHandler(EnvelopeParser.OversizeException.class)
	public ResponseEntity<byte[]> oversize(EnvelopeParser.OversizeException e) {
		metrics.envelope(IngestMetrics.Outcome.OVERSIZE);
		return error(HttpStatus.CONTENT_TOO_LARGE, e.getMessage());
	}

	@ExceptionHandler(EnvelopeSpool.SpoolWriteException.class)
	public ResponseEntity<byte[]> spoolWriteFailure() {
		return error(HttpStatus.INTERNAL_SERVER_ERROR, "unable to spool request body");
	}

	@ExceptionHandler(EnvelopeSpool.SpoolReadException.class)
	public ResponseEntity<byte[]> spoolReadFailure() {
		return error(HttpStatus.INTERNAL_SERVER_ERROR, "unable to read spooled request body");
	}
}
