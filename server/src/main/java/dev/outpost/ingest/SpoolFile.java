package dev.outpost.ingest;

import java.nio.file.Path;

public record SpoolFile(Path path, boolean gzip) {
}
