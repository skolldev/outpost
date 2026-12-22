package dev.outpost.ingest;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.RETURNS_DEEP_STUBS;
import static org.mockito.Mockito.clearInvocations;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.simple.JdbcClient;

class IngestAuthenticatorTest {

	private static final long PROJECT = 7;

	private final JdbcClient jdbc = mock(JdbcClient.class, RETURNS_DEEP_STUBS);

	private final IngestAuthenticator authenticator = new IngestAuthenticator(jdbc);

	@Test
	void aKeyOfTheLongestLengthIsLookedUpOnceAndRemembered() {
		String longest = "k".repeat(IngestAuthenticator.LONGEST_KEY);
		when(jdbc.sql(anyString()).param(PROJECT).param(longest).query(Long.class).single()).thenReturn(1L);
		clearInvocations(jdbc);

		assertThat(authenticator.isValidKey(PROJECT, longest)).isTrue();
		assertThat(authenticator.isValidKey(PROJECT, longest)).isTrue();

		verify(jdbc, times(1)).sql(anyString());
	}

	@Test
	void aLongerKeyIsRefusedWithoutAskingTheDatabase() {
		assertThat(authenticator.isValidKey(PROJECT, "k".repeat(IngestAuthenticator.LONGEST_KEY + 1))).isFalse();

		verifyNoInteractions(jdbc);
	}
}
