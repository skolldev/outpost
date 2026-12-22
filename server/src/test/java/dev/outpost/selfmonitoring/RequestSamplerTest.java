package dev.outpost.selfmonitoring;

import static org.assertj.core.api.Assertions.assertThat;

import io.sentry.CustomSamplingContext;
import io.sentry.SamplingContext;
import io.sentry.TransactionContext;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.mock.web.MockHttpServletRequest;

class RequestSamplerTest {

	private final RequestSampler sampler = new RequestSampler(0.25);

	@ParameterizedTest
	@ValueSource(strings = { "/api/internal/issues", "/api/tui/logs", "/api/agent", "/api/agent/list_issues",
			"/api/0/projects/a/b/", "/mcp" })
	void apiRequestsUseTheConfiguredRate(String uri) {
		assertThat(sample(new MockHttpServletRequest("GET", uri), null)).isEqualTo(0.25);
	}

	@ParameterizedTest
	@ValueSource(strings = { "/api/7/envelope/", "/api/7/integration/otlp/v1/logs", "/healthz", "/readyz",
			"/main-ABC.js", "/invite/secret" })
	void ingestProbesAndPagesAreNeverTraced(String uri) {
		assertThat(sample(new MockHttpServletRequest("POST", uri), true)).isZero();
	}

	@Test
	void liveTailIsNeverTraced() {
		MockHttpServletRequest request = new MockHttpServletRequest("GET", "/api/internal/logs");
		request.setQueryString("level=error&live=true");

		assertThat(sample(request, null)).isZero();
	}

	@Test
	void theBodyIsNeverReadForParameters() {
		MockHttpServletRequest request = new MockHttpServletRequest("POST", "/api/internal/auth/login") {
			@Override
			public String getParameter(String name) {
				throw new AssertionError("parsing parameters reads the body before its size is limited");
			}
		};

		assertThat(sample(request, null)).isEqualTo(0.25);
	}

	@Test
	void theUisDecisionIsKeptSoTracesStayWhole() {
		MockHttpServletRequest request = new MockHttpServletRequest("GET", "/api/internal/issues");

		assertThat(sample(request, true)).isEqualTo(1.0);
		assertThat(sample(request, false)).isZero();
	}

	@Test
	void transactionsWithoutARequestAreNotTraced() {
		assertThat(sampler.sample(new SamplingContext(new TransactionContext("job", "task"), null))).isZero();
	}

	private Double sample(MockHttpServletRequest request, Boolean callerSampled) {
		CustomSamplingContext custom = new CustomSamplingContext();
		custom.set("request", request);
		TransactionContext transaction = new TransactionContext("request", "http.server");
		if (callerSampled != null) {
			transaction.setParentSampled(callerSampled);
		}
		return sampler.sample(new SamplingContext(transaction, custom));
	}
}
