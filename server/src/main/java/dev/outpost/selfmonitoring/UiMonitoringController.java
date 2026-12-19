package dev.outpost.selfmonitoring;

import org.springframework.boot.info.BuildProperties;
import org.springframework.http.ResponseEntity;
import org.springframework.util.StringUtils;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class UiMonitoringController {

	public static final String PATH = "/api/internal/self-monitoring";

	public record UiMonitoring(String dsn, String environment, String release, double tracesSampleRate) {
	}

	private final ResponseEntity<UiMonitoring> answer;

	public UiMonitoringController(SelfMonitoringProperties properties, BuildProperties build) {
		this.answer = StringUtils.hasText(properties.uiDsn())
				? ResponseEntity.ok(new UiMonitoring(properties.uiDsn(), properties.environment(),
						SelfMonitoringProperties.release(build.getVersion()), properties.tracesSampleRate()))
				: ResponseEntity.noContent().build();
	}

	@GetMapping(PATH)
	public ResponseEntity<UiMonitoring> uiMonitoring() {
		return answer;
	}
}
