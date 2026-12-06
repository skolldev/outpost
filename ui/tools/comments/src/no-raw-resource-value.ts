import type { Rule } from 'eslint';
import type * as ESTree from 'estree';

const RESOURCE_FACTORIES = new Set(['httpResource', 'rxResource', 'resource']);

function isResourceFactoryCall(node: ESTree.Node | null | undefined): boolean {
  if (node?.type !== 'CallExpression') return false;
  const callee = node.callee;
  if (callee.type === 'Identifier') return RESOURCE_FACTORIES.has(callee.name);
  return (
    callee.type === 'MemberExpression' &&
    callee.object.type === 'Identifier' &&
    callee.object.name === 'httpResource'
  );
}

function keyName(node: ESTree.Node): string | null {
  if (node.type === 'Identifier') return node.name;
  if (node.type === 'PrivateIdentifier') return `#${node.name}`;
  return null;
}

function resourceName(node: ESTree.Node): string | null {
  if (node.type === 'Identifier') return node.name;
  if (node.type === 'MemberExpression' && node.object.type === 'ThisExpression' && !node.computed) {
    const name = keyName(node.property);
    return name === null ? null : `this.${name}`;
  }
  return null;
}

function isPropertyAccess(node: ESTree.MemberExpression, property: string): boolean {
  return !node.computed && node.property.type === 'Identifier' && node.property.name === property;
}

function hasPositiveHasValueCall(test: ESTree.Node, name: string): boolean {
  let found = false;
  const visit = (node: ESTree.Node, negated: boolean): void => {
    if (found) return;
    if (
      node.type === 'CallExpression' &&
      node.callee.type === 'MemberExpression' &&
      isPropertyAccess(node.callee, 'hasValue') &&
      resourceName(node.callee.object) === name &&
      !negated
    ) {
      found = true;
      return;
    }
    if (node.type === 'UnaryExpression' && node.operator === '!') {
      visit(node.argument, !negated);
      return;
    }
    if (node.type === 'LogicalExpression' && node.operator === '&&') {
      visit(node.left, negated);
      visit(node.right, negated);
      return;
    }
    if (node.type === 'CallExpression' && node.callee.type === 'MemberExpression') {
      visit(node.callee.object, negated);
    }
  };
  visit(test, false);
  return found;
}

function isGuarded(ancestors: ESTree.Node[], read: ESTree.Node, name: string): boolean {
  let child = read;
  for (let i = ancestors.length - 1; i >= 0; i--) {
    const parent = ancestors[i];
    if (
      (parent.type === 'ConditionalExpression' || parent.type === 'IfStatement') &&
      parent.consequent === child &&
      hasPositiveHasValueCall(parent.test, name)
    ) {
      return true;
    }
    if (
      parent.type === 'LogicalExpression' &&
      parent.operator === '&&' &&
      parent.right === child &&
      hasPositiveHasValueCall(parent.left, name)
    ) {
      return true;
    }
    child = parent;
  }
  return false;
}

export const noRawResourceValue: Rule.RuleModule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        "Disallow reading a resource's value() unguarded: it throws once the request fails.",
    },
    messages: {
      raw: '`{{name}}.value` throws once its request fails, defaultValue or not. Read it through valueOr() (core/value-or.ts), latestValue() for a refetching list (ADR-0033), or behind `{{name}}.hasValue() ? … : …`.',
    },
    schema: [],
  },
  create(context) {
    const resources = new Set<string>();
    const reads: { node: ESTree.MemberExpression; name: string; ancestors: ESTree.Node[] }[] = [];
    return {
      VariableDeclarator(node) {
        if (node.id.type === 'Identifier' && isResourceFactoryCall(node.init)) {
          resources.add(node.id.name);
        }
      },
      PropertyDefinition(node) {
        const name = keyName(node.key);
        if (name !== null && !node.computed && isResourceFactoryCall(node.value)) {
          resources.add(`this.${name}`);
        }
      },
      MemberExpression(node) {
        if (!isPropertyAccess(node, 'value')) return;
        const name = resourceName(node.object);
        if (name === null) return;
        reads.push({ node, name, ancestors: context.sourceCode.getAncestors(node) });
      },
      'Program:exit'() {
        for (const { node, name, ancestors } of reads) {
          if (!resources.has(name)) continue;
          if (isGuarded(ancestors, node, name)) continue;
          context.report({ node, messageId: 'raw', data: { name } });
        }
      },
    };
  },
};
