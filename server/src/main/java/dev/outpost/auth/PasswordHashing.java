package dev.outpost.auth;

import java.util.concurrent.Semaphore;
import java.util.function.Supplier;
import org.springframework.security.crypto.password.PasswordEncoder;

final class PasswordHashing implements PasswordEncoder {

	static final int MAX_WAITING = 16;

	private static final int BYTES_PER_HASH = 16 * 1024 * 1024;

	private static final int HEAP_SHARE = 8;

	private final PasswordEncoder encoder;

	private final Semaphore running;

	private final Semaphore admitted;

	private final int mostCallers;

	PasswordHashing(PasswordEncoder encoder, int atOnce) {
		this.encoder = encoder;
		this.running = new Semaphore(atOnce, true);
		this.mostCallers = atOnce + MAX_WAITING;
		this.admitted = new Semaphore(mostCallers);
	}

	static int atOnce(long maxHeapBytes, int processors) {
		return (int) Math.clamp(maxHeapBytes / HEAP_SHARE / BYTES_PER_HASH, 1, processors);
	}

	int callers() {
		return mostCallers - admitted.availablePermits();
	}

	@Override
	public String encode(CharSequence password) {
		return inTurn(() -> encoder.encode(password));
	}

	@Override
	public boolean matches(CharSequence password, String hash) {
		return inTurn(() -> encoder.matches(password, hash));
	}

	private <T> T inTurn(Supplier<T> hashing) {
		if (!admitted.tryAcquire()) {
			throw new TooManyAtOnceException();
		}
		try {
			running.acquireUninterruptibly();
			try {
				return hashing.get();
			}
			finally {
				running.release();
			}
		}
		finally {
			admitted.release();
		}
	}

	static final class TooManyAtOnceException extends RuntimeException {
		TooManyAtOnceException() {
			super("too many sign-ins at once, try again in a moment");
		}
	}
}
