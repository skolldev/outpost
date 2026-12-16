package dev.outpost.config;

import org.springframework.boot.info.BuildProperties;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class OutpostVersionController {

	public record OutpostVersion(String outpostVersion) {
	}

	private final OutpostVersion outpostVersion;

	public OutpostVersionController(BuildProperties build) {
		this.outpostVersion = new OutpostVersion(build.getVersion());
	}

	@GetMapping({ "/api/internal/outpost-version", "/api/tui/outpost-version" })
	public OutpostVersion outpostVersion() {
		return outpostVersion;
	}
}
