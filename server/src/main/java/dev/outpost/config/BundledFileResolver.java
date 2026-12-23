package dev.outpost.config;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import org.jspecify.annotations.Nullable;
import org.springframework.core.io.Resource;
import org.springframework.core.io.support.PathMatchingResourcePatternResolver;
import org.springframework.web.servlet.resource.PathResourceResolver;
import org.springframework.web.util.UriUtils;

final class BundledFileResolver extends PathResourceResolver {

	private static final String ROOT = "/static/";

	private static final List<String> SERVER_OWNED = List.of("api/", "actuator/", "healthz", "readyz");

	private final Set<String> bundled;

	private final boolean pagesFallBackToTheShell;

	BundledFileResolver(Set<String> bundled, boolean pagesFallBackToTheShell) {
		this.bundled = bundled;
		this.pagesFallBackToTheShell = pagesFallBackToTheShell;
	}

	static Set<String> bundledFiles() throws IOException {
		Set<String> files = new HashSet<>();
		for (Resource file : new PathMatchingResourcePatternResolver().getResources("classpath*:" + ROOT + "**")) {
			if (file.isReadable()) {
				String url = UriUtils.decode(file.getURL().toString(), StandardCharsets.UTF_8);
				files.add(url.substring(url.lastIndexOf(ROOT) + ROOT.length()));
			}
		}
		return Set.copyOf(files);
	}

	@Override
	protected @Nullable Resource getResource(String resourcePath, Resource location) throws IOException {
		if (bundled.contains(resourcePath)) {
			return super.getResource(resourcePath, location);
		}
		if (!pagesFallBackToTheShell || resourcePath.contains(".")
				|| SERVER_OWNED.stream().anyMatch(resourcePath::startsWith)) {
			return null;
		}
		return super.getResource("index.html", location);
	}
}
