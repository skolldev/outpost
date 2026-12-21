package dev.outpost.health;

import java.time.Duration;
import java.time.Instant;
import java.util.ArrayDeque;
import java.util.Deque;
import java.util.Iterator;
import java.util.function.BinaryOperator;

final class CounterWindow<T> {

	record Windowed<T>(T counts, Instant from, boolean sinceStart) {
	}

	private record Sample<T>(Instant at, T totals) {
	}

	private final Duration span;
	private final BinaryOperator<T> minus;
	private final Deque<Sample<T>> samples = new ArrayDeque<>();
	private Sample<T> first;

	CounterWindow(Duration span, BinaryOperator<T> minus) {
		this.span = span;
		this.minus = minus;
	}

	synchronized void sample(Instant at, T totals) {
		Sample<T> sample = new Sample<>(at, totals);
		if (first == null) {
			first = sample;
		}
		samples.addLast(sample);
		Instant horizon = at.minus(span);
		while (samples.size() > 1 && !secondOldest().at().isAfter(horizon)) {
			samples.removeFirst();
		}
	}

	private Sample<T> secondOldest() {
		Iterator<Sample<T>> iterator = samples.iterator();
		iterator.next();
		return iterator.next();
	}

	synchronized Windowed<T> since(Instant now, T current) {
		Sample<T> baseline = samples.peekFirst();
		if (baseline == null) {
			return new Windowed<>(null, now, true);
		}
		return new Windowed<>(minus.apply(current, baseline.totals()), baseline.at(), baseline == first);
	}
}
