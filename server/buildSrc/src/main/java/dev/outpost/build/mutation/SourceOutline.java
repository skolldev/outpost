package dev.outpost.build.mutation;

import com.sun.source.tree.BlockTree;
import com.sun.source.tree.ClassTree;
import com.sun.source.tree.CompilationUnitTree;
import com.sun.source.tree.IdentifierTree;
import com.sun.source.tree.ImportTree;
import com.sun.source.tree.MemberSelectTree;
import com.sun.source.tree.MethodTree;
import com.sun.source.tree.Tree;
import com.sun.source.tree.VariableTree;
import com.sun.source.util.JavacTask;
import com.sun.source.util.SourcePositions;
import com.sun.source.util.TreeScanner;
import com.sun.source.util.Trees;
import java.io.IOException;
import java.net.URI;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import javax.lang.model.element.Modifier;
import javax.tools.JavaFileObject;
import javax.tools.SimpleJavaFileObject;
import javax.tools.ToolProvider;

final class SourceOutline {

	record File(String packageName, List<Import> imports, List<Type> types) {

		boolean sees(String qualifiedName) {
			int lastDot = qualifiedName.lastIndexOf('.');
			String enclosing = lastDot < 0 ? "" : qualifiedName.substring(0, lastDot);
			return imports.stream()
				.filter(candidate -> !candidate.isStatic())
				.anyMatch(candidate -> candidate.name().equals(qualifiedName)
						|| candidate.name().equals(enclosing + ".*"));
		}
	}

	record Import(String name, boolean isStatic) {
	}

	record Reference(String text, int line) {

		boolean names(String member) {
			return text.equals(member) || text.endsWith("." + member);
		}
	}

	record Method(String name, LineRange lines, String owner, List<Reference> references) {

		boolean isConstructor() {
			return name.equals(owner + "<init>");
		}

		List<Integer> linesNaming(String member) {
			return references.stream().filter(reference -> reference.names(member)).map(Reference::line).toList();
		}
	}

	record Member(String name, LineRange lines, String owner, boolean isStatic, boolean isRecordComponent) {
	}

	record Initialiser(LineRange lines, String owner, boolean isStatic) {
	}

	record Type(String name, LineRange lines, List<Method> methods, List<Member> members,
			List<Initialiser> initialisers) {

		Optional<Method> methodAt(int line) {
			return methods.stream().filter(method -> method.lines().contains(line)).findFirst();
		}

		Optional<Member> memberAt(int line) {
			return members.stream().filter(member -> member.lines().contains(line)).findFirst();
		}

		List<Method> methodsNamed(String name) {
			return methods.stream().filter(method -> method.name().equals(name)).toList();
		}

		List<Member> membersNamed(String name) {
			return members.stream().filter(member -> member.name().equals(name)).toList();
		}
	}

	private SourceOutline() {
	}

	static List<Type> topLevelTypes(String fileName, String source) throws IOException {
		return parse(fileName, source).types();
	}

	static File parse(String fileName, String source) throws IOException {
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
		String packageName = "";
		List<Import> imports = new ArrayList<>();
		List<Type> types = new ArrayList<>();
		for (CompilationUnitTree unit : task.parse()) {
			if (unit.getPackageName() != null) {
				packageName = unit.getPackageName().toString();
			}
			for (ImportTree declaration : unit.getImports()) {
				imports.add(new Import(declaration.getQualifiedIdentifier().toString(), declaration.isStatic()));
			}
			for (Tree declaration : unit.getTypeDecls()) {
				if (declaration instanceof ClassTree type) {
					Outline outline = new Outline(unit, positions);
					outline.collect(type, "");
					types.add(new Type(type.getSimpleName().toString(), outline.lines(type), outline.methods,
							outline.members, outline.initialisers));
				}
			}
		}
		return new File(packageName, imports, types);
	}

	private static final class Outline {

		private final CompilationUnitTree unit;

		private final SourcePositions positions;

		private final List<Method> methods = new ArrayList<>();

		private final List<Member> members = new ArrayList<>();

		private final List<Initialiser> initialisers = new ArrayList<>();

		Outline(CompilationUnitTree unit, SourcePositions positions) {
			this.unit = unit;
			this.positions = positions;
		}

		void collect(ClassTree type, String prefix) {
			boolean isRecord = type.getKind() == Tree.Kind.RECORD;
			boolean fieldsAreStatic = type.getKind() == Tree.Kind.INTERFACE
					|| type.getKind() == Tree.Kind.ANNOTATION_TYPE;
			for (Tree member : type.getMembers()) {
				if (member instanceof MethodTree method) {
					methods.add(new Method(prefix + method.getName(), lines(method), prefix, references(method)));
				}
				else if (member instanceof VariableTree variable) {
					boolean isStatic = fieldsAreStatic || variable.getModifiers().getFlags().contains(Modifier.STATIC);
					members.add(new Member(variable.getName().toString(), lines(variable), prefix, isStatic,
							isRecord && !isStatic));
				}
				else if (member instanceof BlockTree block) {
					initialisers.add(new Initialiser(lines(block), prefix, block.isStatic()));
				}
				else if (member instanceof ClassTree nested) {
					collect(nested, prefix + nested.getSimpleName() + ".");
				}
			}
		}

		private List<Reference> references(Tree tree) {
			List<Reference> references = new ArrayList<>();
			new TreeScanner<Void, Void>() {
				@Override
				public Void visitIdentifier(IdentifierTree identifier, Void unused) {
					references.add(new Reference(identifier.getName().toString(), line(identifier)));
					return null;
				}

				@Override
				public Void visitMemberSelect(MemberSelectTree select, Void unused) {
					references.add(new Reference(select.getExpression() + "." + select.getIdentifier(), line(select)));
					return super.visitMemberSelect(select, unused);
				}
			}.scan(tree, null);
			return references;
		}

		private int line(Tree tree) {
			return (int) unit.getLineMap().getLineNumber(positions.getStartPosition(unit, tree));
		}

		LineRange lines(Tree tree) {
			long start = positions.getStartPosition(unit, tree);
			long end = positions.getEndPosition(unit, tree);
			int first = (int) unit.getLineMap().getLineNumber(start);
			int last = end > start ? (int) unit.getLineMap().getLineNumber(end - 1) : first;
			return new LineRange(first, last);
		}
	}
}
