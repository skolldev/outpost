// @ts-check
const eslint = require('@eslint/js');
const { defineConfig, globalIgnores } = require('eslint/config');
const tseslint = require('typescript-eslint');
const angular = require('angular-eslint');
const eslintConfigPrettier = require('eslint-config-prettier/flat');
const outpost = require('./tools/comments/src/eslint-plugin.ts').default;

const SPEC_RESTRICTIONS = [
  {
    selector: "Property[key.name='initialRoute']",
    message:
      'Start a spec at a URL with startAt() from src/mocks/initial-route.ts; initialRoute passes query values on undecoded (ADR-0036).',
  },
];

module.exports = defineConfig([
  globalIgnores(['libs/', 'public/', 'dist/', '.angular/', '.stryker-tmp/', 'reports/']),
  {
    files: ['**/*.ts', '**/*.js', '**/*.html'],
    plugins: { outpost },
    rules: { 'outpost/no-comments': 'error' },
  },
  {
    files: ['**/*.ts'],
    extends: [
      eslint.configs.recommended,
      tseslint.configs.recommended,
      tseslint.configs.stylistic,
      angular.configs.tsRecommended,
      eslintConfigPrettier,
    ],
    processor: angular.processInlineTemplates,
    rules: {
      '@angular-eslint/directive-selector': [
        'error',
        {
          type: 'attribute',
          prefix: 'app',
          style: 'camelCase',
        },
      ],
      '@angular-eslint/component-selector': [
        'error',
        {
          type: 'element',
          prefix: 'app',
          style: 'kebab-case',
        },
      ],
    },
  },
  {
    files: ['src/app/**/*.ts'],
    ignores: ['**/*.spec.ts'],
    rules: { 'outpost/no-raw-resource-value': 'error' },
  },
  {
    files: ['src/app/**/*.ts'],
    ignores: ['src/app/core/**', '**/*.spec.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: "MemberExpression[property.name='queryParams']",
          message:
            'Read query params through urlState() / urlSearch() from core/url-state.ts, not from the route.',
        },
        {
          selector: "Property[key.name='queryParamsHandling']",
          message:
            'Write query params through urlState().set() from core/url-state.ts, not router.navigate().',
        },
        {
          selector:
            "MemberExpression[property.name='events']:matches([object.name='router'], [object.property.name='router'])",
          message: 'Read the current path through urlPath() from core/url-state.ts.',
        },
        {
          selector: "ImportSpecifier[imported.name='NavigationEnd']",
          message: 'Read the current path through urlPath() from core/url-state.ts.',
        },
        {
          selector:
            "ConditionalExpression:matches([test.callee.property.name='isLoading'], [test.argument.callee.property.name='isLoading']):has(> CallExpression[callee.property.name='value'])",
          message:
            "A changed request already drops an httpResource's value to its defaultValue while it loads: read it through valueOr(), or latestValue() to hold the old rows (ADR-0033).",
        },
      ],
    },
  },
  {
    files: ['**/*.spec.ts'],
    ignores: ['src/mocks/initial-route.spec.ts'],
    rules: { 'no-restricted-syntax': ['error', ...SPEC_RESTRICTIONS] },
  },
  {
    files: ['src/app/pages/**/*.spec.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...SPEC_RESTRICTIONS,
        {
          selector: "MemberExpression[property.name='componentInstance']",
          message:
            "Drive a page spec through what the page renders: its roles, names and text, not the component's fields (ADR-0036). Move a rule worth testing on its own into a module with its own spec.",
        },
      ],
    },
  },
  {
    files: ['**/*.html'],
    extends: [angular.configs.templateRecommended, angular.configs.templateAccessibility],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector:
            "Element:matches(:has(> TextAttribute[name='role'][value=/^(status|alert|log)$/]), :has(> TextAttribute[name='aria-live'][value!='off'])):matches(:has(> TextAttribute[name='hidden']), :has(> TextAttribute[name='class'][value=/(^|\\s)([\\w-]+:)*hidden(\\s|$)/]))",
          message:
            'A live region announces nothing while it is display:none. Keep it rendered and hide it with sr-only, or hide the content inside it.',
        },
        {
          selector:
            "Element:matches([name='hlm-popover'], [name='brn-popover'], :has(> TextAttribute[name=/^(hlm|brn)Popover$/])):has(> BoundAttribute[name='state']):not(:has(> BoundAttribute[name='attachTo']))",
          message:
            'A popover opened through [state] has no anchor: spartan sets one only when its trigger is clicked, so it opens centred on the page. Bind [attachTo] to the trigger.',
        },
      ],
    },
  },
]);
