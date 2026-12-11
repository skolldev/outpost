package dev.outpost.config;

import java.net.URI;
import org.springframework.boot.context.properties.ConfigurationProperties;

@ConfigurationProperties(prefix = "outpost")
public record OutpostProperties(String publicUrl, Admin admin) {

	public record Admin(String email, String password) {
	}

	public String baseUrl() {
		URI base = URI.create(publicUrl);
		String authority = base.getPort() > 0 ? base.getHost() + ":" + base.getPort() : base.getHost();
		String path = base.getPath() == null ? "" : base.getPath().replaceAll("/+$", "");
		return base.getScheme() + "://" + authority + path;
	}

	public String otlpEndpoint(long projectId) {
		return baseUrl() + "/api/" + projectId + "/integration/otlp";
	}

	public String dsn(String publicKey, long projectId) {
		URI base = URI.create(publicUrl);
		String authority = base.getPort() > 0 ? base.getHost() + ":" + base.getPort() : base.getHost();
		String path = base.getPath() == null ? "" : base.getPath().replaceAll("/+$", "");
		String key = publicKey == null ? "" : publicKey;
		return base.getScheme() + "://" + key + "@" + authority + path + "/" + projectId;
	}
}
