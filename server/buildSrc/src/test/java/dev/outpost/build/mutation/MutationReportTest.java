package dev.outpost.build.mutation;

import static org.junit.jupiter.api.Assertions.assertEquals;

import org.junit.jupiter.api.Test;

class MutationReportTest {

	@Test
	void aKillerIsNamedByItsTestClassAndMethod() {
		assertEquals("dev.outpost.query.GreeterTest.greets",
				MutationReport.killer("[engine:junit-jupiter]/[class:dev.outpost.query.GreeterTest]/[method:greets()]"));
	}

	@Test
	void aKillerInANestedClassIsNamedThroughItsOuterClass() {
		assertEquals("dev.outpost.query.GreeterTest.Shouting.shoutsBack", MutationReport.killer(
				"[engine:junit-jupiter]/[class:dev.outpost.query.GreeterTest]/[nested-class:Shouting]/[method:shoutsBack()]"));
	}

	@Test
	void aParameterisedKillerIsNamedWithoutItsParametersOrInvocation() {
		assertEquals("dev.outpost.query.GreeterTest.greetsEach", MutationReport.killer(
				"[engine:junit-jupiter]/[class:dev.outpost.query.GreeterTest]/[test-template:greetsEach(java.lang.String)]"
						+ "/[test-template-invocation:#2]"));
	}

	@Test
	void aKillCreditedToATestClassNamesTheClass() {
		assertEquals("dev.outpost.query.GreeterTest",
				MutationReport.killer("[engine:junit-jupiter]/[class:dev.outpost.query.GreeterTest]"));
	}

	@Test
	void anUnkilledMutantHasNoKiller() {
		assertEquals("", MutationReport.killer(""));
	}

	@Test
	void aKillerInAnUnknownFormatIsPrintedAsPitGaveIt() {
		assertEquals("dev.outpost.query.GreeterTest.greets(dev.outpost.query.GreeterTest)",
				MutationReport.killer("dev.outpost.query.GreeterTest.greets(dev.outpost.query.GreeterTest)"));
	}
}
