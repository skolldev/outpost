package dev.outpost.build.mutation;

import com.sun.source.tree.ClassTree;
import com.sun.source.tree.CompilationUnitTree;
import com.sun.source.tree.MethodTree;
import com.sun.source.tree.Tree;
import com.sun.source.util.JavacTask;
import com.sun.source.util.SourcePositions;
import com.sun.source.util.Trees;
import java.io.IOException;
import java.net.URI;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import javax.tools.JavaFileObject;
import javax.tools.SimpleJavaFileObject;
import javax.tools.ToolProvider;

final class SourceOutline {

	record Method(String name, LineRange lines) {
	}

	record Type(String name, LineRange lines, List<Method> methods) {

		Optional<Method> methodAt(int line) {
			return methods.stream().filter(method -> method.lines().contains(line)).findFirst();
		}

		List<Method> methodsNamed(String name) {
			return methods.stream().filter(method -> method.name().equals(name)).toList();
		}
	}

	private SourceOutline() {
	}

	static List<Type> topLevelTypes(String fileName, String source) throws IOException {
		JavaFileObject file = new SimpleJavaFileObject(URI.create("string:///" + fileName), JavaFileObject.Kind.SOURCE) {
			@Override
			public CharSequence getCharContent(boolean ignoreEncodingErrors) {
				return source;
			}
		};
		JavacTask task = (JavacTask) ToolProvider.getSystemJavaCompiler()
			.getTask(null, null, diagnostic -> {
			}, List.of("-proc:none"), null, List.of(file));
		SourcePositions positions = Trees.instance(task).getSourcePositions();
		List<Type> types = new ArrayList<>();
		for (CompilationUnitTree unit : task.parse()) {
			for (Tree declaration : unit.getTypeDecls()) {
				if (declaration instanceof ClassTree type) {
					List<Method> methods = new ArrayList<>();
					collectMethods(unit, positions, type, "", methods);
					types.add(new Type(type.getSimpleName().toString(), lines(unit, positions, type), methods));
				}
			}
		}
		return types;
	}

	private static void collectMethods(CompilationUnitTree unit, SourcePositions positions, ClassTree type, String prefix,
			List<Method> methods) {
		for (Tree member : type.getMembers()) {
			if (member instanceof MethodTree method) {
				methods.add(new Method(prefix + method.getName(), lines(unit, positions, method)));
			}
			else if (member instanceof ClassTree nested) {
				collectMethods(unit, positions, nested, prefix + nested.getSimpleName() + ".", methods);
			}
		}
	}

	private static LineRange lines(CompilationUnitTree unit, SourcePositions positions, Tree tree) {
		long start = positions.getStartPosition(unit, tree);
		long end = positions.getEndPosition(unit, tree);
		int first = (int) unit.getLineMap().getLineNumber(start);
		int last = end > start ? (int) unit.getLineMap().getLineNumber(end - 1) : first;
		return new LineRange(first, last);
	}
}
