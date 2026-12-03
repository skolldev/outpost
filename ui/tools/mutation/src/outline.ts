import ts from 'typescript';

export interface LineRange {
  first: number;
  last: number;
}

export interface Declaration {
  label: string;
  keys: readonly string[];
  kind: 'code' | 'data' | 'inert';
  lines: LineRange;
  reads: ReadonlySet<string>;
}

interface ClassOutline {
  name: string;
  lines: LineRange;
  header: LineRange;
}

export interface Outline {
  declarations: readonly Declaration[];
  classes: readonly ClassOutline[];
}

const TOP_LEVEL = 'top level';

function contains(range: LineRange, line: number): boolean {
  return range.first <= line && line <= range.last;
}

export function declarationAt(outline: Outline, line: number): Declaration | undefined {
  return outline.declarations.find((declaration) => contains(declaration.lines, line));
}

export function inAClassHeader(outline: Outline, line: number): boolean {
  return outline.classes.some((declared) => contains(declared.header, line));
}

export function labelAt(outline: Outline, line: number): string {
  return (
    declarationAt(outline, line)?.label ??
    outline.classes.find((declared) => contains(declared.lines, line))?.name ??
    TOP_LEVEL
  );
}

function some(node: ts.Node, test: (node: ts.Node) => boolean): boolean {
  return test(node) || ts.forEachChild(node, (child) => some(child, test) || undefined) === true;
}

function holdsAFunction(node: ts.Node): boolean {
  return some(
    node,
    (inner) =>
      ts.isArrowFunction(inner) ||
      ts.isFunctionExpression(inner) ||
      ts.isMethodDeclaration(inner) ||
      ts.isAccessor(inner),
  );
}

function namesItsParent(identifier: ts.Identifier): boolean {
  const parent = identifier.parent as ts.Node & { name?: ts.Node };
  return parent.name === identifier && !ts.isShorthandPropertyAssignment(parent);
}

function readsOf(root: ts.Node): Set<string> {
  const reads = new Set<string>();
  const visit = (node: ts.Node): void => {
    if (ts.isPropertyAccessExpression(node) && node.expression.kind === ts.SyntaxKind.ThisKeyword) {
      reads.add(`this.${node.name.text}`);
    } else if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression)) {
      reads.add(`${node.expression.text}.${node.name.text}`);
    } else if (ts.isIdentifier(node) && !namesItsParent(node)) {
      reads.add(node.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(root);
  return reads;
}

function boundNames(name: ts.BindingName): string[] {
  if (ts.isIdentifier(name)) return [name.text];
  return name.elements.flatMap((element) =>
    ts.isOmittedExpression(element) ? [] : boundNames(element.name),
  );
}

function isDeclaredOnly(statement: ts.Statement): boolean {
  return (
    ts.canHaveModifiers(statement) &&
    (ts.getModifiers(statement) ?? []).some(
      (modifier) => modifier.kind === ts.SyntaxKind.DeclareKeyword,
    )
  );
}

function isStatic(element: ts.ClassElement): boolean {
  return (
    ts.canHaveModifiers(element) &&
    (ts.getModifiers(element) ?? []).some(
      (modifier) => modifier.kind === ts.SyntaxKind.StaticKeyword,
    )
  );
}

function isInert(statement: ts.Statement): boolean {
  return (
    ts.isImportDeclaration(statement) ||
    ts.isImportEqualsDeclaration(statement) ||
    ts.isExportDeclaration(statement) ||
    ts.isInterfaceDeclaration(statement) ||
    ts.isTypeAliasDeclaration(statement) ||
    isDeclaredOnly(statement)
  );
}

export function outline(path: string, text: string): Outline {
  const file = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
  const lineOf = (position: number) => file.getLineAndCharacterOfPosition(position).line + 1;
  const linesOf = (node: ts.Node): LineRange => ({
    first: lineOf(node.getStart(file)),
    last: lineOf(node.getEnd()),
  });
  const declaration = (
    node: ts.Node,
    label: string,
    keys: readonly string[],
    kind: Declaration['kind'],
  ): Declaration => ({ label, keys, kind, lines: linesOf(node), reads: readsOf(node) });
  const dataUnlessItHoldsAFunction = (node: ts.Node) => (holdsAFunction(node) ? 'code' : 'data');

  const memberName = (name: ts.PropertyName): string =>
    ts.isComputedPropertyName(name) ? name.getText(file) : name.text;

  const memberKeys = (element: ts.ClassElement, name: string, className: string): string[] =>
    isStatic(element) ? [`this.${name}`, `${className}.${name}`] : [`this.${name}`];

  const member = (element: ts.ClassElement, className: string): Declaration[] => {
    if (ts.isConstructorDeclaration(element)) {
      return [declaration(element, 'constructor', [], 'code')];
    }
    if (ts.isClassStaticBlockDeclaration(element)) {
      return [declaration(element, 'static', [], 'code')];
    }
    if (ts.isMethodDeclaration(element) || ts.isAccessor(element)) {
      const name = memberName(element.name);
      return [declaration(element, name, memberKeys(element, name, className), 'code')];
    }
    if (ts.isPropertyDeclaration(element)) {
      const name = memberName(element.name);
      return [
        declaration(
          element,
          name,
          memberKeys(element, name, className),
          dataUnlessItHoldsAFunction(element),
        ),
      ];
    }
    return [];
  };

  const classOutline = (declared: ts.ClassDeclaration): ClassOutline => {
    const firstAfterDecorators =
      ts.getModifiers(declared)?.[0] ??
      declared.getChildren(file).find((child) => child.kind === ts.SyntaxKind.ClassKeyword) ??
      declared;
    return {
      name: declared.name?.text ?? 'default',
      lines: linesOf(declared),
      header: {
        first: lineOf(firstAfterDecorators.getStart(file)),
        last: lineOf(declared.members.pos),
      },
    };
  };

  const declarations: Declaration[] = [];
  const classes: ClassOutline[] = [];
  for (const statement of file.statements) {
    if (isInert(statement)) {
      declarations.push(declaration(statement, TOP_LEVEL, [], 'inert'));
    } else if (ts.isClassDeclaration(statement)) {
      const declared = classOutline(statement);
      classes.push(declared);
      declarations.push(...statement.members.flatMap((element) => member(element, declared.name)));
    } else if (ts.isFunctionDeclaration(statement)) {
      const name = statement.name?.text ?? 'default';
      declarations.push(declaration(statement, name, [name], 'code'));
    } else if (ts.isVariableStatement(statement)) {
      const names = statement.declarationList.declarations.flatMap((declared) =>
        boundNames(declared.name),
      );
      declarations.push(
        declaration(statement, names.join(', '), names, dataUnlessItHoldsAFunction(statement)),
      );
    } else if (ts.isEnumDeclaration(statement)) {
      declarations.push(declaration(statement, statement.name.text, [statement.name.text], 'data'));
    } else if (ts.isExportAssignment(statement)) {
      declarations.push(
        declaration(statement, 'default', [], dataUnlessItHoldsAFunction(statement)),
      );
    } else {
      declarations.push(declaration(statement, TOP_LEVEL, [], 'code'));
    }
  }
  return { declarations, classes };
}
