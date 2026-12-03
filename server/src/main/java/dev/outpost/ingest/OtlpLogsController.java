package dev.outpost.ingest;

import com.google.protobuf.CodedOutputStream;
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
import org.springframework.http.HttpHeaders;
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
	private static final int STATUS_MESSAGE_FIELD = 2;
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
		QueuedEnvelope.Format format = format(request.getContentType());
		String key = bearerToken(request.getHeader(HttpHeaders.AUTHORIZATION));
		if (!authenticator.isValidKey(projectId, key)) {
			metrics.otlpLogRequest(IngestMetrics.Outcome.FORBIDDEN);
			return status(HttpStatus.FORBIDDEN, format, "invalid or inactive project key");
		}
		if (format == null) {
			metrics.otlpLogRequest(IngestMetrics.Outcome.MALFORMED);
			return status(HttpStatus.BAD_REQUEST, null,
					"unsupported content type; send application/x-protobuf or application/json");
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
				metrics.otlpLogRequest(IngestMetrics.Outcome.REJECTED);
				ResponseEntity<byte[]> full = status(HttpStatus.TOO_MANY_REQUESTS, format, "ingest buffer full");
				return ResponseEntity.status(HttpStatus.TOO_MANY_REQUESTS)
					.header("Retry-After", String.valueOf(RETRY_AFTER_SECONDS))
					.contentType(full.getHeaders().getContentType())
					.body(full.getBody());
			}
			queued = true;
			metrics.itemQueued(IngestMetrics.Signal.LOG);
			metrics.otlpLogRequest(IngestMetrics.Outcome.ACCEPTED);
			return format == QueuedEnvelope.Format.OTLP_LOGS_JSON
					? ResponseEntity.ok().contentType(MediaType.APPLICATION_JSON).body("{}".getBytes(StandardCharsets.UTF_8))
					: ResponseEntity.ok().contentType(PROTOBUF).body(new byte[0]);
		}
		catch (EOFException | ZipException e) {
			metrics.otlpLogRequest(IngestMetrics.Outcome.MALFORMED);
			return status(HttpStatus.BAD_REQUEST, format, "invalid gzip body");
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

	private static String bearerToken(String authorization) {
		if (authorization == null) {
			return null;
		}
		String[] parts = authorization.strip().split("\\s+", 2);
		if (parts.length != 2 || !parts[0].equalsIgnoreCase("Bearer")) {
			return null;
		}
		return parts[1];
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

	private static ResponseEntity<byte[]> status(HttpStatus httpStatus, QueuedEnvelope.Format format,
			String message) {
		if (format == QueuedEnvelope.Format.OTLP_LOGS_JSON) {
			return ResponseEntity.status(httpStatus)
				.contentType(MediaType.APPLICATION_JSON)
				.body(JSON.writeValueAsBytes(Map.of("message", message)));
		}
		byte[] status = new byte[CodedOutputStream.computeStringSize(STATUS_MESSAGE_FIELD, message)];
		CodedOutputStream out = CodedOutputStream.newInstance(status);
		try {
			out.writeString(STATUS_MESSAGE_FIELD, message);
			out.checkNoSpaceLeft();
		}
		catch (IOException e) {
			throw new IllegalStateException(e);
		}
		return ResponseEntity.status(httpStatus).contentType(PROTOBUF).body(status);
	}

	@ExceptionHandler(EnvelopeParser.OversizeException.class)
	public ResponseEntity<byte[]> oversize(EnvelopeParser.OversizeException e, HttpServletRequest request) {
		metrics.otlpLogRequest(IngestMetrics.Outcome.OVERSIZE);
		return status(HttpStatus.CONTENT_TOO_LARGE, format(request.getContentType()), e.getMessage());
	}

	@ExceptionHandler(EnvelopeSpool.SpoolWriteException.class)
	public ResponseEntity<byte[]> spoolWriteFailure(HttpServletRequest request) {
		return status(HttpStatus.INTERNAL_SERVER_ERROR, format(request.getContentType()),
				"unable to spool request body");
	}

	@ExceptionHandler(EnvelopeSpool.SpoolReadException.class)
	public ResponseEntity<byte[]> spoolReadFailure(HttpServletRequest request) {
		return status(HttpStatus.INTERNAL_SERVER_ERROR, format(request.getContentType()),
				"unable to read spooled request body");
	}
}
