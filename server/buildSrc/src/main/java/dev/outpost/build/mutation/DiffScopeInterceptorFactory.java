package dev.outpost.build.mutation;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.file.Path;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import org.pitest.bytecode.analysis.ClassTree;
import org.pitest.mutationtest.build.InterceptorParameters;
import org.pitest.mutationtest.build.InterceptorType;
import org.pitest.mutationtest.build.MutationInterceptor;
import org.pitest.mutationtest.build.MutationInterceptorFactory;
import org.pitest.mutationtest.engine.Mutater;
import org.pitest.mutationtest.engine.MutationDetails;
import org.pitest.plugin.Feature;
import org.pitest.plugin.FeatureParameter;

public final class DiffScopeInterceptorFactory implements MutationInterceptorFactory {

	private static final FeatureParameter FILE = FeatureParameter.named("file")
		.withDescription("File of lines '<source path> <first>-<last> ...' naming the line ranges to mutate");

	@Override
	public MutationInterceptor createInterceptor(InterceptorParameters parameters) {
		String file = parameters.getString(FILE)
			.orElseThrow(() -> new IllegalArgumentException("DIFFSCOPE needs a scope file: +DIFFSCOPE(file[<path>])"));
		try {
			return new DiffScopeInterceptor(ScopeFile.read(Path.of(file)));
		}
		catch (IOException e) {
			throw new UncheckedIOException(e);
		}
	}

	@Override
	public Feature provides() {
		return Feature.named("DIFFSCOPE").withOnByDefault(false).withDescription(description()).withParameter(FILE);
	}

	@Override
	public String description() {
		return "Keeps only the mutants on the lines a scope file lists for their source file";
	}

	private static final class DiffScopeInterceptor implements MutationInterceptor {

		private final Map<String, List<Span>> rangesBySourcePath;

		private DiffScopeInterceptor(Map<String, List<Span>> rangesBySourcePath) {
			this.rangesBySourcePath = rangesBySourcePath;
		}

		@Override
		public InterceptorType type() {
			return InterceptorType.FILTER;
		}

		@Override
		public void begin(ClassTree clazz) {
		}

		@Override
		public Collection<MutationDetails> intercept(Collection<MutationDetails> mutations, Mutater mutater) {
			return mutations.stream().filter(this::inScope).toList();
		}

		@Override
		public void end() {
		}

		private boolean inScope(MutationDetails mutation) {
			String packagePath = mutation.getClassName().getPackage().asInternalName();
			String sourcePath = packagePath.isEmpty() ? mutation.getFilename() : packagePath + "/" + mutation.getFilename();
			List<Span> ranges = rangesBySourcePath.get(sourcePath);
			return ranges == null || ranges.stream().anyMatch(range -> range.contains(mutation.getLineNumber()));
		}
	}
}
