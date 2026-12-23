package dev.outpost.auth;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.http.ResponseEntity;
import org.springframework.security.crypto.password.PasswordEncoder;

@Timeout(30)
class PasswordHashingTest {

	private static final int AT_ONCE = 2;

	private static final long MEGABYTE = 1024 * 1024;

	private final AtomicInteger running = new AtomicInteger();

	private final AtomicInteger mostAtOnce = new AtomicInteger();

	private final CountDownLatch finish = new CountDownLatch(1);

	private final PasswordHashing hashing = new PasswordHashing(new HeldEncoder(), AT_ONCE);

	@Test
	void onlyAFewRunAtOnceAFewWaitAndTheRestAreRefused() throws Exception {
		int accepted = AT_ONCE + PasswordHashing.MAX_WAITING;
		try (ExecutorService callers = Executors.newFixedThreadPool(accepted)) {
			List<Future<Boolean>> checks = new ArrayList<>();
			for (int i = 0; i < accepted; i++) {
				checks.add(callers.submit(() -> hashing.matches("password", "hash")));
			}
			while (hashing.callers() < accepted) {
				Thread.sleep(Duration.ofMillis(5));
			}

			assertThatThrownBy(() -> hashing.matches("password", "hash"))
				.isInstanceOf(PasswordHashing.TooManyAtOnceException.class);
			assertThatThrownBy(() -> hashing.encode("password"))
				.isInstanceOf(PasswordHashing.TooManyAtOnceException.class);

			finish.countDown();
			for (Future<Boolean> check : checks) {
				assertThat(check.get()).isTrue();
			}
		}
		assertThat(mostAtOnce).hasValue(AT_ONCE);
	}

	@Test
	void aFinishedOrFailedHashMakesRoom() {
		PasswordHashing single = new PasswordHashing(new FailingEncoder(), 1);

		for (int i = 0; i < 3 * PasswordHashing.MAX_WAITING; i++) {
			assertThatThrownBy(() -> single.encode("password")).isInstanceOf(IllegalStateException.class);
			assertThat(single.matches("password", "hash")).isFalse();
		}
	}

	@ParameterizedTest
	@CsvSource({ "64, 8, 1", "128, 8, 1", "256, 8, 2", "1024, 8, 8", "8192, 4, 4" })
	void hashesMayFillAnEighthOfTheHeapButNeedAProcessorEach(long heapMegabytes, int processors, int atOnce) {
		assertThat(PasswordHashing.atOnce(heapMegabytes * MEGABYTE, processors)).isEqualTo(atOnce);
	}

	@Test
	void aRefusalAsksTheCallerToTryAgain() {
		ResponseEntity<?> response = new TooManyPasswordsAdvice()
			.tooManyAtOnce(new PasswordHashing.TooManyAtOnceException());

		assertThat(response.getStatusCode().value()).isEqualTo(429);
		assertThat(response.getHeaders().getFirst("Retry-After")).isEqualTo("1");
		assertThat(response.getBody())
			.isEqualTo(Map.of("detail", "too many sign-ins at once, try again in a moment"));
	}

	private final class HeldEncoder implements PasswordEncoder {

		@Override
		public String encode(CharSequence password) {
			throw new AssertionError("refused before it runs");
		}

		@Override
		public boolean matches(CharSequence password, String hash) {
			mostAtOnce.accumulateAndGet(running.incrementAndGet(), Math::max);
			try {
				finish.await();
				return true;
			}
			catch (InterruptedException e) {
				throw new IllegalStateException(e);
			}
			finally {
				running.decrementAndGet();
			}
		}
	}

	private static final class FailingEncoder implements PasswordEncoder {

		@Override
		public String encode(CharSequence password) {
			throw new IllegalStateException("no hash");
		}

		@Override
		public boolean matches(CharSequence password, String hash) {
			return false;
		}
	}
}
