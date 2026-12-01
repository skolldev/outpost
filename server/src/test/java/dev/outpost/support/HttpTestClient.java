package dev.outpost.support;

import java.net.URI;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatusCode;
import org.springframework.http.ResponseEntity;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.web.client.RestClient;

public final class HttpTestClient {

	private final RestClient client = RestClient.builder()
		.requestFactory(rawResponses())
		.defaultStatusHandler(HttpStatusCode::isError, (request, response) -> {
		})
		.build();

	private static JdkClientHttpRequestFactory rawResponses() {
		JdkClientHttpRequestFactory factory = new JdkClientHttpRequestFactory();
		factory.enableCompression(false);
		return factory;
	}

	public <T> ResponseEntity<T> exchange(String url, HttpMethod method, HttpEntity<?> entity, Class<T> type) {
		return send(client.method(method).uri(url), entity, type);
	}

	public <T> ResponseEntity<T> exchange(URI url, HttpMethod method, HttpEntity<?> entity, Class<T> type) {
		return send(client.method(method).uri(url), entity, type);
	}

	public <T> ResponseEntity<T> postForEntity(String url, Object request, Class<T> type) {
		HttpEntity<?> entity = request instanceof HttpEntity<?> e ? e : new HttpEntity<>(request);
		return exchange(url, HttpMethod.POST, entity, type);
	}

	public <T> ResponseEntity<T> getForEntity(String url, Class<T> type) {
		return exchange(url, HttpMethod.GET, HttpEntity.EMPTY, type);
	}

	private static <T> ResponseEntity<T> send(RestClient.RequestBodySpec spec, HttpEntity<?> entity,
			Class<T> type) {
		spec.headers(headers -> headers.addAll(entity.getHeaders()));
		if (entity.getBody() != null) {
			spec.body(entity.getBody());
		}
		return spec.retrieve().toEntity(type);
	}

}
