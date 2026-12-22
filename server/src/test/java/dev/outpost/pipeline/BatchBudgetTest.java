package dev.outpost.pipeline;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.Test;

class BatchBudgetTest {

	private final List<Integer> flushes = new ArrayList<>();

	@Test
	void flushesAsSoonAsTheBudgetIsFull() {
		BatchBudget budget = new BatchBudget(new BatchLimits(3, Long.MAX_VALUE), flushes::add);

		for (int i = 0; i < 7; i++) {
			budget.take(1, 0);
		}

		assertThat(flushes).containsExactly(3, 3);
		assertThat(budget.rows()).isEqualTo(1);
		budget.flush();
		assertThat(flushes).containsExactly(3, 3, 1);
	}

	@Test
	void capacityIsWhatIsLeftOfTheBudget() {
		BatchBudget budget = new BatchBudget(new BatchLimits(10, Long.MAX_VALUE), flushes::add);

		budget.take(4, 0);

		assertThat(budget.capacity()).isEqualTo(6);
		assertThat(budget.maxRows()).isEqualTo(10);
	}

	@Test
	void flushingNothingDoesNotCallTheSink() {
		BatchBudget budget = new BatchBudget(new BatchLimits(5, Long.MAX_VALUE), flushes::add);

		budget.flush();

		assertThat(flushes).isEmpty();
	}

	@Test
	void flushesOnceTheHeldBytesReachTheLimitAndStartsCountingAgain() {
		BatchBudget budget = new BatchBudget(new BatchLimits(100, 1_000), flushes::add);

		budget.take(1, 999);
		assertThat(flushes).isEmpty();
		budget.take(1, 1);
		assertThat(flushes).containsExactly(2);
		budget.take(1, 999);

		assertThat(flushes).containsExactly(2);
		assertThat(budget.rows()).isEqualTo(1);
	}

}
