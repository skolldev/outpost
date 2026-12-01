package dev.outpost.support;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.Map;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;

public final class TestSessions {

	private TestSessions() {
	}

	public static String login(HttpTestClient rest, int port, String email, String password) {
		ResponseEntity<Map> response = rest.postForEntity("http://localhost:" + port + "/api/internal/auth/login",
				Map.of("email", email, "password", password), Map.class);
		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
		return cookieOf(response);
	}

	public static String cookieOf(ResponseEntity<?> response) {
		String setCookie = response.getHeaders().getFirst(HttpHeaders.SET_COOKIE);
		assertThat(setCookie).isNotNull();
		return setCookie.split(";")[0];
	}
}
