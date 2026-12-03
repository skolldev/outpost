package dev.outpost.build.mutation;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.pitest.classinfo.ClassName;
import org.pitest.mutationtest.build.InterceptorParameters;
import org.pitest.mutationtest.build.InterceptorType;
import org.pitest.mutationtest.build.MutationInterceptor;
import org.pitest.mutationtest.engine.Location;
import org.pitest.mutationtest.engine.MutationDetails;
import org.pitest.mutationtest.engine.MutationIdentifier;
import org.pitest.plugin.FeatureParser;
import org.pitest.plugin.FeatureSetting;

class DiffScopeInterceptorTest {

	@TempDir
	Path directory;

	@Test
	void onlyMutantsOnTheLinesTheScopeListsForTheirSourceFileAreKept() throws IOException {
		MutationInterceptor interceptor = interceptorFor("dev/outpost/query/Greeter.java 15-21 32-34");

		List<Integer> kept = lines(interceptor.intercept(List.of(mutant("dev.outpost.query.Greeter", "Greeter.java", 14),
				mutant("dev.outpost.query.Greeter", "Greeter.java", 15),
				mutant("dev.outpost.query.Greeter", "Greeter.java", 21),
				mutant("dev.outpost.query.Greeter", "Greeter.java", 22),
				mutant("dev.outpost.query.Greeter", "Greeter.java", 33)), null));

		assertEquals(List.of(15, 21, 33), kept);
	}

	@Test
	void aNestedClassIsScopedByTheSourceFileItSitsIn() throws IOException {
		MutationInterceptor interceptor = interceptorFor("dev/outpost/query/Greeter.java 32-34");

		List<Integer> kept = lines(
				interceptor.intercept(List.of(mutant("dev.outpost.query.Greeter$Farewell", "Greeter.java", 33),
						mutant("dev.outpost.query.Greeter$Farewell", "Greeter.java", 40)), null));

		assertEquals(List.of(33), kept);
	}

	@Test
	void aSourceFileTheScopeDoesNotNameKeepsEveryMutant() throws IOException {
		MutationInterceptor interceptor = interceptorFor("dev/outpost/query/Greeter.java 15-21");

		List<Integer> kept = lines(interceptor.intercept(List.of(mutant("dev.outpost.query.Parser", "Parser.java", 3),
				mutant("dev.outpost.uptime.Greeter", "Greeter.java", 3)), null));

		assertEquals(List.of(3, 3), kept);
	}

	@Test
	void itFiltersMutantsBeforeAnyTestRuns() throws IOException {
		assertEquals(InterceptorType.FILTER, interceptorFor("dev/outpost/query/Greeter.java 1-2").type());
	}

	@Test
	void itIsOffUnlessARunTurnsItOn() {
		assertEquals(false, new DiffScopeInterceptorFactory().provides().isOnByDefault());
	}

	@Test
	void turningItOnWithoutAScopeFileIsAnError() {
		assertThrows(IllegalArgumentException.class, () -> create("+DIFFSCOPE"));
	}

	private MutationInterceptor interceptorFor(String... scopeLines) throws IOException {
		Path scope = Files.write(directory.resolve("mutation-scope.txt"), List.of(scopeLines));
		return create("+DIFFSCOPE(file[" + scope + "])");
	}

	private static MutationInterceptor create(String feature) {
		FeatureSetting setting = new FeatureParser().parseFeatures(List.of(feature)).get(0);
		return new DiffScopeInterceptorFactory()
			.createInterceptor(new InterceptorParameters(setting, null, null, null, null, null, null));
	}

	private static MutationDetails mutant(String className, String sourceFile, int line) {
		Location location = Location.location(ClassName.fromString(className), "greet", "()V");
		return new MutationDetails(new MutationIdentifier(location, 1, "mutator"), sourceFile, "description", line, 1);
	}

	private static List<Integer> lines(java.util.Collection<MutationDetails> mutants) {
		return mutants.stream().map(MutationDetails::getLineNumber).toList();
	}
}
