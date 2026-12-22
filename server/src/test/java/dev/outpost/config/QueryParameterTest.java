package dev.outpost.config;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.mock.web.MockHttpServletRequest;

class QueryParameterTest {

	@ParameterizedTest
	@CsvSource(nullValues = "none", value = { "none, none", "a=1, none", "key=abc, abc", "a=1&key=abc&key=def, abc",
			"key=a%2Bb+c, a+b c", "key=100%, 100%", "monkey=abc, none", "key, none" })
	void theFirstValueIsReadFromTheQueryString(String query, String expected) {
		MockHttpServletRequest request = new MockHttpServletRequest();
		request.setQueryString(query);

		assertThat(QueryParameter.first(request, "key")).isEqualTo(expected);
	}
}
