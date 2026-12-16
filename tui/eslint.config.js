// @ts-check
import eslint from '@eslint/js';
import eslintConfigPrettier from 'eslint-config-prettier/flat';
import { defineConfig, globalIgnores } from 'eslint/config';
import tseslint from 'typescript-eslint';

const TOOL_DIRECTIVE = /^\s*(eslint-disable|@ts-expect-error|@ts-check|prettier-ignore)/;

/** @type {import('eslint').Rule.RuleModule} */
const noComments = {
  meta: { type: 'suggestion', schema: [] },
  create: (context) => ({
    Program() {
      for (const comment of context.sourceCode.getAllComments()) {
        if (comment.loc && comment.type !== 'Shebang' && !TOOL_DIRECTIVE.test(comment.value)) {
          context.report({
            loc: comment.loc,
            message: 'No comments (ADR-0031): use a name, a test, an ADR or an issue.',
          });
        }
      }
    },
  }),
};

export default defineConfig([
  globalIgnores(['dist/']),
  {
    files: ['{src,scripts}/**/*.{ts,tsx}', 'vitest.config.ts'],
    extends: [
      eslint.configs.recommended,
      tseslint.configs.recommended,
      tseslint.configs.stylistic,
      eslintConfigPrettier,
    ],
    plugins: { outpost: { rules: { 'no-comments': noComments } } },
    rules: { 'outpost/no-comments': 'error' },
  },
  {
    files: ['src/**/*.spec.{ts,tsx}'],
    rules: { 'no-control-regex': 'off' },
  },
]);
