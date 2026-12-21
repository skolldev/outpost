package dev.outpost.ingest;

import com.google.protobuf.CodedOutputStream;
import dev.outpost.logging.LogThrottle;
import jakarta.servlet.http.HttpServletRequest;
import java.io.EOFException;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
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
public class OtlpController {

	private static final Logger log = LoggerFactory.getLogger(OtlpController.class);
	private static final int RETRY_AFTER_SECONDS = 30;
	private static final int STATUS_MESSAGE_FIELD = 2;
	private static final MediaType PROTOBUF = MediaType.parseMediaType("application/x-protobuf");
	private static final ObjectMapper JSON = new ObjectMapper();

	private final LogThrottle spoolFailures = new LogThrottle(Duration.ofMinutes(1));
	private final EnvelopeSpool spool;
	private final IngestAuthenticator authenticator;
	private final IngestQueue queue;
	private final IngestMetrics metrics;

	public OtlpController(EnvelopeSpool spool, IngestAuthenticator authenticator, IngestQueue queue,
			IngestMetrics metrics) {
		this.spool = spool;
		this.authenticator = authenticator;
		this.queue = queue;
		this.metrics = metrics;
	}

	@PostMapping("/v1/logs")
	public ResponseEntity<byte[]> logs(@PathVariable long projectId, HttpServletRequest request) {
		return receive(projectId, IngestMetrics.Signal.LOG, request);
	}

	@PostMapping("/v1/traces")
	public ResponseEntity<byte[]> traces(@PathVariable long projectId, HttpServletRequest request) {
		return receive(projectId, IngestMetrics.Signal.SPAN, request);
	}

	private ResponseEntity<byte[]> receive(long projectId, IngestMetrics.Signal signal, HttpServletRequest request) {
		OtlpEncoding encoding = encoding(request.getContentType());
		try {
			return spoolAndQueue(projectId, signal, encoding, request);
		}
		catch (EnvelopeParser.OversizeException e) {
			metrics.otlpRequest(signal, IngestMetrics.Outcome.OVERSIZE);
			return status(HttpStatus.CONTENT_TOO_LARGE, encoding, e.getMessage());
		}
	}

	private ResponseEntity<byte[]> spoolAndQueue(long projectId, IngestMetrics.Signal signal, OtlpEncoding encoding,
			HttpServletRequest request) {
		Instant receivedAt = Instant.now();
		String key = bearerToken(request.getHeader(HttpHeaders.AUTHORIZATION));
		if (!authenticator.isValidKey(projectId, key)) {
			metrics.otlpRequest(signal, IngestMetrics.Outcome.FORBIDDEN);
			return status(HttpStatus.FORBIDDEN, encoding, "invalid or inactive project key");
		}
		if (encoding == null) {
			metrics.otlpRequest(signal, IngestMetrics.Outcome.MALFORMED);
			return status(HttpStatus.BAD_REQUEST, null,
					"unsupported content type; send application/x-protobuf or application/json");
		}

		SpoolFile spoolFile;
		try {
			spoolFile = spool.write(request);
		}
		catch (EnvelopeSpool.SpoolWriteException e) {
			if (e.clientStoppedSending()) {
				log.debug("client stopped sending an OTLP {} request for project {}", signal.tag(), projectId);
			}
			else {
				metrics.spoolWriteFailed();
				spoolFailures.suppressedSinceLastLine(signal)
					.ifPresent(suppressed -> log.error(
							"failed to spool OTLP {} request for project {} ({} similar lines suppressed)", signal.tag(),
							projectId, suppressed, e.getCause()));
			}
			throw e;
		}

		boolean queued = false;
		try {
			if (spoolFile.gzip()) {
				verifyGzip(spoolFile);
			}
			QueuedEnvelope envelope = new QueuedEnvelope(projectId, receivedAt, spoolFile,
					QueuedEnvelope.Format.otlp(signal, encoding));
			if (!queue.offer(envelope)) {
				metrics.itemRejected(signal);
				metrics.otlpRequest(signal, IngestMetrics.Outcome.REJECTED);
				ResponseEntity<byte[]> full = status(HttpStatus.TOO_MANY_REQUESTS, encoding, "ingest buffer full");
				return ResponseEntity.status(HttpStatus.TOO_MANY_REQUESTS)
					.header("Retry-After", String.valueOf(RETRY_AFTER_SECONDS))
					.contentType(full.getHeaders().getContentType())
					.body(full.getBody());
			}
			queued = true;
			metrics.itemQueued(signal);
			metrics.otlpRequest(signal, IngestMetrics.Outcome.ACCEPTED);
			return encoding == OtlpEncoding.JSON
					? ResponseEntity.ok().contentType(MediaType.APPLICATION_JSON).body("{}".getBytes(StandardCharsets.UTF_8))
					: ResponseEntity.ok().contentType(PROTOBUF).body(new byte[0]);
		}
		catch (EOFException | ZipException e) {
			metrics.otlpRequest(signal, IngestMetrics.Outcome.MALFORMED);
			return status(HttpStatus.BAD_REQUEST, encoding, "invalid gzip body");
		}
		catch (IOException e) {
			log.error("failed to read spooled OTLP {} request for project {} from {}", signal.tag(), projectId,
					spoolFile.path(), e);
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

	private static OtlpEncoding encoding(String contentType) {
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
			return OtlpEncoding.PROTOBUF;
		}
		if (mediaType.equalsTypeAndSubtype(MediaType.APPLICATION_JSON)) {
			return OtlpEncoding.JSON;
		}
		return null;
	}

	private void verifyGzip(SpoolFile spoolFile) throws IOException {
		try (InputStream in = spool.open(spoolFile)) {
			in.transferTo(OutputStream.nullOutputStream());
		}
	}

	private static ResponseEntity<byte[]> status(HttpStatus httpStatus, OtlpEncoding encoding, String message) {
		if (encoding == OtlpEncoding.JSON) {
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

	@ExceptionHandler(EnvelopeSpool.SpoolWriteException.class)
	public ResponseEntity<byte[]> spoolWriteFailure(HttpServletRequest request) {
		return status(HttpStatus.INTERNAL_SERVER_ERROR, encoding(request.getContentType()),
				"unable to spool request body");
	}

	@ExceptionHandler(EnvelopeSpool.SpoolReadException.class)
	public ResponseEntity<byte[]> spoolReadFailure(HttpServletRequest request) {
		return status(HttpStatus.INTERNAL_SERVER_ERROR, encoding(request.getContentType()),
				"unable to read spooled request body");
	}
}
