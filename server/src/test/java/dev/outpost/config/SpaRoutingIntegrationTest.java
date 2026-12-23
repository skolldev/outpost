package dev.outpost.config;

import static org.assertj.core.api.Assertions.assertThat;

import dev.outpost.TestcontainersConfiguration;
import dev.outpost.support.HttpTestClient;
import java.net.URI;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.servlet.handler.SimpleUrlHandlerMapping;
import org.springframework.web.servlet.resource.ResourceHttpRequestHandler;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
		properties = { "outpost.admin.email=admin@test.local", "outpost.admin.password=test-password" })
@Import(TestcontainersConfiguration.class)
class SpaRoutingIntegrationTest {

	@LocalServerPort
	int port;

	@Autowired
	@Qualifier("resourceHandlerMapping")
	SimpleUrlHandlerMapping resources;

	final HttpTestClient rest = new HttpTestClient();

	@BeforeEach
	void setUp() {
	}

	private ResponseEntity<String> get(String path) {
		return rest.exchange(URI.create("http://localhost:" + port + path), HttpMethod.GET, HttpEntity.EMPTY,
				String.class);
	}

	@Test
	void servesTheAppShellAtTheRoot() {
		ResponseEntity<String> response = get("/");

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
		assertThat(response.getBody()).contains("<app-root>");
	}

	@Test
	void coldLoadOfAClientRouteFallsBackToTheShell() {
		ResponseEntity<String> response = get("/issues/42");

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
		assertThat(response.getBody()).contains("<app-root>");
	}

	@ParameterizedTest
	@ValueSource(strings = { "/page:/x", "/page%3A/x", "/page%3a%2Fx", "/page:x", "/media/page:/x.js", "/api/page:/x" })
	void anAddressWithAColonIsNotAPageBecauseItWouldBeLookedUpAsAUrlProtocol(String path) {
		assertThat(get(path).getStatusCode().value()).isIn(400, 404);
		assertThat(rest.exchange(URI.create("http://localhost:" + port + path), HttpMethod.POST, HttpEntity.EMPTY, String.class)
			.getStatusCode()
			.value()).isIn(400, 404);
	}

	@Test
	void aBundledFileWithSpecialCharactersIsServed() {
		ResponseEntity<String> response = rest.exchange(URI.create("http://localhost:" + port + "/a+b%20c.svg"),
				HttpMethod.GET, HttpEntity.EMPTY, String.class);

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
	}

	@Test
	void onlyTheResolverThatRemembersNoPathsLooksUpFiles() {
		assertThat(resources.getUrlMap()).containsOnlyKeys("/*.js", "/*.css", "/media/**", "/**");
		assertThat(resources.getUrlMap().values())
			.allSatisfy(handler -> assertThat(((ResourceHttpRequestHandler) handler).getResourceResolvers())
				.singleElement()
				.isInstanceOf(BundledFileResolver.class));
	}

	@Test
	void theResetPageServesTheShellWithoutSendingItsUrlAsAReferrer() {
		ResponseEntity<String> response = get("/reset/some-secret");

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
		assertThat(response.getBody()).contains("<app-root>");
		assertThat(response.getHeaders().getFirst("Referrer-Policy")).isEqualTo("no-referrer");
	}

	@Test
	void theInvitePageServesTheShellWithoutSendingItsUrlAsAReferrer() {
		ResponseEntity<String> response = get("/invite/some-secret");

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
		assertThat(response.getBody()).contains("<app-root>");
		assertThat(response.getHeaders().getFirst("Referrer-Policy")).isEqualTo("no-referrer");
	}

	@Test
	void hashedBundlesAreCachedForever() {
		ResponseEntity<String> response = get("/main-TESTHASH.js");

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
		assertThat(response.getHeaders().getCacheControl()).contains("max-age=31536000").contains("immutable");
	}

	@Test
	void unhashedAssetsAndTheShellRevalidate() {
		assertThat(get("/favicon.ico").getHeaders().getCacheControl()).contains("no-cache");
		assertThat(get("/").getHeaders().getCacheControl()).contains("no-cache");
	}

	@Test
	void theBundleIsCompressed() {
		HttpHeaders request = new HttpHeaders();
		request.set(HttpHeaders.ACCEPT_ENCODING, "gzip");

		ResponseEntity<byte[]> response = rest.exchange("http://localhost:" + port + "/main-TESTHASH.js",
				HttpMethod.GET, new HttpEntity<>(request), byte[].class);

		assertThat(response.getHeaders().getFirst(HttpHeaders.CONTENT_ENCODING)).isEqualTo("gzip");
	}

	@Test
	void aMissingBundleIs404RatherThanHtml() {
		ResponseEntity<String> response = get("/main-GONE.js");

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
	}

	@Test
	void unmappedApiPathsStay404() {
		ResponseEntity<String> response = get("/api/99999/does-not-exist");

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
		assertThat(response.getHeaders().getContentType()).isNotEqualTo(MediaType.TEXT_HTML);
	}

	@Test
	void theInternalApiStillRequiresASession() {
		ResponseEntity<String> response = get("/api/internal/projects");

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
	}
}
