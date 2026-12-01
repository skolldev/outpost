package dev.outpost.artifacts;

import java.util.List;

public record BundleAssembledEvent(long bundleId, List<String> projectSlugs, String release) {
}
