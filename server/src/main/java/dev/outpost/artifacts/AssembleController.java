package dev.outpost.artifacts;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.TimeUnit;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.slf4j.event.Level;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class AssembleController {

	private static final Logger log = LoggerFactory.getLogger(AssembleController.class);

	public record AssembleRequest(String checksum, List<String> chunks, List<String> projects, String version) {
	}

	private final ArtifactBundleService artifacts;

	public AssembleController(ArtifactBundleService artifacts) {
		this.artifacts = artifacts;
	}

	@PostMapping("/api/0/organizations/{org}/artifactbundle/assemble/")
	public ResponseEntity<?> assemble(@PathVariable String org, @RequestBody AssembleRequest request) {
		return respond(request, request.projects() != null ? request.projects() : List.of());
	}

	@PostMapping("/api/0/projects/{org}/{project}/artifactbundle/assemble/")
	public ResponseEntity<?> assembleForProject(@PathVariable String org, @PathVariable String project,
			@RequestBody AssembleRequest request) {
		List<String> projects = new ArrayList<>(request.projects() != null ? request.projects() : List.of());
		if (!projects.contains(project)) {
			projects.add(project);
		}
		return respond(request, projects);
	}

	private ResponseEntity<?> respond(AssembleRequest request, List<String> projects) {
		if (request.checksum() == null || !request.checksum().matches("[0-9a-fA-F]{40}")
				|| request.chunks() == null || request.chunks().isEmpty()) {
			log.warn("artifact bundle rejected: reason missing_checksum_or_chunks");
			return ResponseEntity.badRequest().body(Map.of("error", "checksum and chunks required"));
		}
		long startedAt = System.nanoTime();
		ArtifactBundleService.AssembleResult result = artifacts.assemble(request.checksum(), request.chunks(),
				projects, request.version());
		logOutcome(request, result, TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - startedAt));
		return switch (result) {
			case ArtifactBundleService.AssembleResult.MissingChunks missing -> ResponseEntity
				.ok(Map.of("state", "not_found", "missingChunks", missing.missing()));
			case ArtifactBundleService.AssembleResult.Error error -> ResponseEntity
				.status(HttpStatus.BAD_REQUEST)
				.body(Map.of("state", "error", "detail", error.detail(), "missingChunks", List.of()));
			case ArtifactBundleService.AssembleResult.AlreadyStored already -> ok();
			case ArtifactBundleService.AssembleResult.Stored stored -> ok();
		};
	}

	private static ResponseEntity<?> ok() {
		return ResponseEntity.ok(Map.of("state", "ok", "missingChunks", List.of()));
	}

	private static void logOutcome(AssembleRequest request, ArtifactBundleService.AssembleResult result,
			long tookMillis) {
		switch (result) {
			case ArtifactBundleService.AssembleResult.MissingChunks missing ->
				log.debug("artifact bundle {} waits for {} of {} chunks", request.checksum(), missing.missing().size(),
						request.chunks().size());
			case ArtifactBundleService.AssembleResult.Error error ->
				log.warn("artifact bundle rejected: reason {}, {} chunks, checksum {}", error.reason(),
						request.chunks().size(), request.checksum());
			case ArtifactBundleService.AssembleResult.AlreadyStored already ->
				log.debug("artifact bundle {} was already stored, {} ms", already.bundleId(), tookMillis);
			case ArtifactBundleService.AssembleResult.Stored stored -> log
				.atLevel(stored.artifacts().incomplete() ? Level.WARN : Level.INFO)
				.log("artifact bundle {} stored for release {}: {} artifacts, {} already known, "
						+ "{} skipped without a debug ID, {} missing from the zip, {} bytes, {} ms", stored.bundleId(),
						stored.release(), stored.artifacts().stored(), stored.artifacts().alreadyKnown(),
						stored.artifacts().withoutDebugId(), stored.artifacts().missingFromZip(), stored.bytes(),
						tookMillis);
		}
	}
}
