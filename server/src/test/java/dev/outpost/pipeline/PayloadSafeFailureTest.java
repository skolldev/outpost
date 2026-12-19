package dev.outpost.pipeline;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.PrintWriter;
import java.io.StringWriter;
import java.sql.SQLException;
import org.junit.jupiter.api.Test;

class PayloadSafeFailureTest {

	@Test
	void keepsTypesAndFramesOfTheWholeChainButNoMessage() {
		IllegalStateException original = new IllegalStateException("private outer",
				new SQLException("private inner", "22021"));

		PayloadSafeFailure safe = PayloadSafeFailure.of(original);

		StringWriter printed = new StringWriter();
		safe.printStackTrace(new PrintWriter(printed));
		assertThat(printed.toString()).contains("IllegalStateException (SQLState 22021)",
				"SQLException (SQLState 22021)", "PayloadSafeFailureTest")
			.doesNotContain("private");
		assertThat(safe.getStackTrace()).isEqualTo(original.getStackTrace());
	}

	@Test
	void describesAFailureThatIsNotFromTheDatabaseByItsType() {
		assertThat(PayloadSafeFailure.describe(new IllegalArgumentException("private"))).isEqualTo(
				"IllegalArgumentException");
	}
}
