package dev.outpost.pipeline;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.Test;

class RowBudgetTest {

	private final List<Integer> flushes = new ArrayList<>();

	@Test
	void flushesAsSoonAsTheBudgetIsFull() {
		RowBudget budget = new RowBudget(3, flushes::add);

		for (int i = 0; i < 7; i++) {
			budget.take(1);
		}

		assertThat(flushes).containsExactly(3, 3);
		assertThat(budget.rows()).isEqualTo(1);
		budget.flush();
		assertThat(flushes).containsExactly(3, 3, 1);
	}

	@Test
	void capacityIsWhatIsLeftOfTheBudget() {
		RowBudget budget = new RowBudget(10, flushes::add);

		budget.take(4);

		assertThat(budget.capacity()).isEqualTo(6);
		assertThat(budget.maxRows()).isEqualTo(10);
	}

	@Test
	void flushingNothingDoesNotCallTheSink() {
		RowBudget budget = new RowBudget(5, flushes::add);

		budget.flush();

		assertThat(flushes).isEmpty();
	}

	@Test
	void rejectsABudgetBelowOneRow() {
		assertThatThrownBy(() -> new RowBudget(0, flushes::add)).isInstanceOf(IllegalArgumentException.class)
			.hasMessageContaining("outpost.ingest.max-batch-rows");
	}

}
