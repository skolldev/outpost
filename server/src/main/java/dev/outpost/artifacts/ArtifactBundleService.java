package dev.outpost.artifacts;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.zip.GZIPOutputStream;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class ArtifactBundleService {

	private static final long MAX_FILE_SIZE = 256L * 1024 * 1024;

	private static final int LARGE_BUNDLE_BYTES = 64 * 1024 * 1024;

	private static final Logger log = LoggerFactory.getLogger(ArtifactBundleService.class);

	public sealed interface AssembleResult {
		record MissingChunks(List<String> missing) implements AssembleResult {
		}
		record Error(String reason, String detail) implements AssembleResult {
		}
		record AlreadyStored(long bundleId) implements AssembleResult {
		}
		record Stored(long bundleId, int bytes, ArtifactCounts artifacts, String release) implements AssembleResult {
		}
	}

	public record ArtifactCounts(int stored, int alreadyKnown, int withoutDebugId, int missingFromZip) {

		boolean incomplete() {
			return withoutDebugId > 0 || missingFromZip > 0 || stored + alreadyKnown == 0;
		}
	}

	private final JdbcClient jdbc;
	private final ObjectMapper mapper;
	private final ApplicationEventPublisher events;

	public ArtifactBundleService(JdbcClient jdbc, ObjectMapper mapper, ApplicationEventPublisher events) {
		this.jdbc = jdbc;
		this.mapper = mapper;
		this.events = events;
	}

	public void stageChunk(String sha1, byte[] content) {
		jdbc.sql("INSERT INTO upload_chunk (sha1, content) VALUES (?, ?) ON CONFLICT (sha1) DO NOTHING")
			.param(sha1)
			.param(content)
			.update();
	}

	@Transactional
	public AssembleResult assemble(String checksum, List<String> chunks, List<String> projectSlugs, String release) {
		checksum = checksum.toLowerCase(Locale.ROOT);
		Optional<Long> existing = jdbc.sql("SELECT id FROM artifact_bundle WHERE checksum = ?")
			.param(checksum)
			.query(Long.class)
			.optional();
		if (existing.isPresent()) {
			associateReleases(existing.get(), projectSlugs, release);
			return new AssembleResult.AlreadyStored(existing.get());
		}

		Map<String, byte[]> staged = new LinkedHashMap<>();
		List<String> missing = new ArrayList<>();
		for (String sha1 : chunks) {
			Optional<byte[]> content = jdbc.sql("SELECT content FROM upload_chunk WHERE sha1 = ?")
				.param(sha1.toLowerCase(Locale.ROOT))
				.query(byte[].class)
				.optional();
			content.ifPresentOrElse(bytes -> staged.put(sha1, bytes), () -> missing.add(sha1));
		}
		if (!missing.isEmpty()) {
			return new AssembleResult.MissingChunks(missing);
		}

		ByteArrayOutputStream assembled = new ByteArrayOutputStream();
		staged.values().forEach(bytes -> assembled.writeBytes(bytes));
		byte[] bundle = assembled.toByteArray();
		if (!ChunkUploadController.sha1(bundle).equals(checksum)) {
			return new AssembleResult.Error("checksum_mismatch", "bundle checksum mismatch");
		}

		if (bundle.length > LARGE_BUNDLE_BYTES) {
			log.info("unzipping a large artifact bundle in memory: {} bytes, {} chunks", bundle.length, staged.size());
		}
		Map<String, byte[]> files;
		try {
			files = unzip(bundle);
		}
		catch (IOException e) {
			return new AssembleResult.Error("invalid_zip", "bundle is not a valid zip: " + e.getMessage());
		}
		byte[] manifestBytes = files.get("manifest.json");
		if (manifestBytes == null) {
			return new AssembleResult.Error("no_manifest", "bundle has no manifest.json");
		}
		JsonNode manifest = mapper.readTree(manifestBytes);

		long bundleId = jdbc.sql("INSERT INTO artifact_bundle (checksum, raw) VALUES (?, ?) RETURNING id")
			.param(checksum)
			.param(bundle)
			.query(Long.class)
			.single();
		ArtifactCounts artifacts = insertArtifacts(bundleId, manifest, files);
		if (release == null && manifest.hasNonNull("release")) {
			release = manifest.get("release").asString();
		}
		associateReleases(bundleId, projectSlugs, release);
		jdbc.sql("DELETE FROM upload_chunk WHERE sha1 = ANY(string_to_array(?, ','))")
			.param(String.join(",", staged.keySet()))
			.update();
		events.publishEvent(new BundleAssembledEvent(bundleId, projectSlugs, release));
		return new AssembleResult.Stored(bundleId, bundle.length, artifacts, release);
	}

	private ArtifactCounts insertArtifacts(long bundleId, JsonNode manifest, Map<String, byte[]> files) {
		int inserted = 0;
		int alreadyKnown = 0;
		int withoutDebugId = 0;
		int missingFromZip = 0;
		JsonNode manifestFiles = manifest.path("files");
		for (Map.Entry<String, JsonNode> property : manifestFiles.properties()) {
			JsonNode info = property.getValue();
			String type = info.path("type").asString("");
			if (!type.equals("source_map") && !type.equals("minified_source")) {
				continue;
			}
			String debugId = header(info.path("headers"), "debug-id");
			byte[] content = files.get(property.getKey());
			if (debugId == null) {
				withoutDebugId++;
				continue;
			}
			if (content == null) {
				missingFromZip++;
				continue;
			}
			String filePath = info.hasNonNull("url") ? info.get("url").asString() : property.getKey();
			int stored = jdbc.sql("""
					INSERT INTO artifact (bundle_id, debug_id, artifact_type, file_path, headers, content)
					VALUES (?, ?, ?, ?, ?::jsonb, ?)
					ON CONFLICT (debug_id, artifact_type) DO NOTHING
					""")
				.param(bundleId)
				.param(DebugId.normalize(debugId))
				.param(type)
				.param(filePath)
				.param(mapper.writeValueAsString(info.path("headers")))
				.param(gzip(content))
				.update();
			inserted += stored;
			alreadyKnown += 1 - stored;
		}
		return new ArtifactCounts(inserted, alreadyKnown, withoutDebugId, missingFromZip);
	}

	private void associateReleases(long bundleId, List<String> projectSlugs, String release) {
		if (release == null || release.isBlank()) {
			return;
		}
		for (String slug : projectSlugs) {
			Optional<Long> projectId = jdbc.sql("SELECT id FROM project WHERE slug = ?")
				.param(slug)
				.query(Long.class)
				.optional();
			if (projectId.isEmpty()) {
				log.warn("artifact bundle {} not linked to a release: unknown project slug {}", bundleId, slug);
				continue;
			}
			jdbc.sql("INSERT INTO release (project_id, version) VALUES (?, ?) ON CONFLICT (project_id, version) DO NOTHING")
				.param(projectId.get())
				.param(release)
				.update();
			jdbc.sql("""
					INSERT INTO artifact_bundle_release (bundle_id, project_id, release)
					VALUES (?, ?, ?) ON CONFLICT DO NOTHING
					""")
				.param(bundleId)
				.param(projectId.get())
				.param(release)
				.update();
		}
	}

	private static String header(JsonNode headers, String name) {
		for (Map.Entry<String, JsonNode> property : headers.properties()) {
			if (property.getKey().equalsIgnoreCase(name)) {
				return property.getValue().asString(null);
			}
		}
		return null;
	}

	private static Map<String, byte[]> unzip(byte[] bundle) throws IOException {
		int offset = bundle.length >= 8 && bundle[0] == 'S' && bundle[1] == 'Y' && bundle[2] == 'S'
				&& bundle[3] == 'B' ? 8 : 0;
		Map<String, byte[]> files = new LinkedHashMap<>();
		try (ZipInputStream zip = new ZipInputStream(
				new ByteArrayInputStream(bundle, offset, bundle.length - offset))) {
			ZipEntry entry;
			while ((entry = zip.getNextEntry()) != null) {
				if (entry.isDirectory()) {
					continue;
				}
				byte[] content = zip.readNBytes((int) Math.min(MAX_FILE_SIZE + 1, Integer.MAX_VALUE - 8));
				if (content.length > MAX_FILE_SIZE) {
					throw new IOException("file " + entry.getName() + " exceeds size limit");
				}
				files.put(entry.getName(), content);
			}
		}
		return files;
	}

	private static byte[] gzip(byte[] content) {
		try {
			ByteArrayOutputStream out = new ByteArrayOutputStream();
			try (GZIPOutputStream gzipOut = new GZIPOutputStream(out)) {
				gzipOut.write(content);
			}
			return out.toByteArray();
		}
		catch (IOException e) {
			throw new UncheckedIOException(e);
		}
	}
}
