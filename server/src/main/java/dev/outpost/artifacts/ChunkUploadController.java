package dev.outpost.artifacts;

import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import java.io.InputStream;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.zip.GZIPInputStream;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.multipart.MultipartHttpServletRequest;

@RestController
public class ChunkUploadController {

	private static final Logger log = LoggerFactory.getLogger(ChunkUploadController.class);

	static final int CHUNK_SIZE = 8 * 1024 * 1024;
	static final int MAX_REQUEST_SIZE = 32 * 1024 * 1024;

	private final ArtifactBundleService artifacts;
	private final int chunksPerRequest;

	public ChunkUploadController(ArtifactBundleService artifacts,
			@Value("${server.tomcat.max-part-count}") int chunksPerRequest) {
		this.artifacts = artifacts;
		this.chunksPerRequest = chunksPerRequest;
	}

	@GetMapping("/api/0/organizations/{org}/chunk-upload/")
	public Map<String, Object> capabilities(@PathVariable String org) {
		Map<String, Object> response = new LinkedHashMap<>();
		response.put("url", "/api/0/organizations/" + org + "/chunk-upload/");
		response.put("chunkSize", CHUNK_SIZE);
		response.put("chunksPerRequest", chunksPerRequest);
		response.put("maxFileSize", MAX_REQUEST_SIZE);
		response.put("maxRequestSize", MAX_REQUEST_SIZE);
		response.put("concurrency", 4);
		response.put("hashAlgorithm", "sha1");
		response.put("accept", List.of("artifact_bundles", "release_files"));
		response.put("compression", List.of("gzip"));
		return response;
	}

	@PostMapping("/api/0/organizations/{org}/chunk-upload/")
	public ResponseEntity<?> upload(@PathVariable String org, HttpServletRequest received) throws IOException {
		if (!(received instanceof MultipartHttpServletRequest request)) {
			return ResponseEntity.status(HttpStatus.UNSUPPORTED_MEDIA_TYPE)
				.body(Map.of("detail", "chunks must be sent as multipart/form-data"));
		}
		int chunks = 0;
		long uploadedBytes = 0;
		for (MultipartFile part : request.getFiles("file")) {
			ResponseEntity<?> error = stage(part, false);
			if (error != null) {
				return error;
			}
			chunks++;
			uploadedBytes += part.getSize();
		}
		for (MultipartFile part : request.getFiles("file_gzip")) {
			ResponseEntity<?> error = stage(part, true);
			if (error != null) {
				return error;
			}
			chunks++;
			uploadedBytes += part.getSize();
		}
		log.debug("staged {} upload chunks, {} bytes uploaded", chunks, uploadedBytes);
		return ResponseEntity.ok(Map.of());
	}

	private ResponseEntity<?> stage(MultipartFile part, boolean gzipped) throws IOException {
		String expectedSha1 = part.getOriginalFilename();
		if (expectedSha1 == null || !expectedSha1.matches("[0-9a-fA-F]{40}")) {
			return reject("filename_not_sha1", part, "chunk filename must be its sha1");
		}
		byte[] content;
		if (gzipped) {
			try (InputStream in = new GZIPInputStream(part.getInputStream())) {
				content = in.readNBytes(CHUNK_SIZE + 1);
			}
		}
		else {
			content = part.getBytes();
		}
		if (content.length > CHUNK_SIZE) {
			return reject("too_large", part, "chunk exceeds chunkSize");
		}
		if (!sha1(content).equals(expectedSha1.toLowerCase(Locale.ROOT))) {
			return reject("checksum_mismatch", part, "chunk checksum mismatch");
		}
		artifacts.stageChunk(expectedSha1.toLowerCase(Locale.ROOT), content);
		return null;
	}

	private static ResponseEntity<?> reject(String reason, MultipartFile part, String error) {
		log.warn("upload chunk rejected: reason {}, {} bytes uploaded", reason, part.getSize());
		return ResponseEntity.badRequest().body(Map.of("error", error));
	}

	static String sha1(byte[] data) {
		try {
			return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-1").digest(data));
		}
		catch (NoSuchAlgorithmException e) {
			throw new IllegalStateException(e);
		}
	}
}
