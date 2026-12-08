import { globSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

const DUMPED_TEST_BUILD = '.angular/cache/*/*/unit-test/output-files';
const SETUP_IN_BUILDER_ORDER = [
  'init-compiler.js',
  'init-testbed.js',
  'vitest-mock-patch.js',
  'setup-vitest-setup.js',
];

function dumpedTestBuild(): string {
  const [only, ...others] = globSync(DUMPED_TEST_BUILD);
  if (only === undefined || others.length > 0) {
    throw new Error(
      `Expected exactly one test build at ${DUMPED_TEST_BUILD} under ${process.cwd()}. ` +
        'Only the Stryker sandbox that `pnpm mutate` creates has one.',
    );
  }
  return resolve(only);
}

const ZONE_VITEST_SETUP_PINS = 'Asia/Kolkata';
const INSTRUMENTED_SLOWDOWN = 4;
const VITEST_DEFAULT_TEST_TIMEOUT_MS = 5_000;

const root = dumpedTestBuild();

process.env['TZ'] = ZONE_VITEST_SETUP_PINS;

export default defineConfig({
  root,
  resolve: {
    mainFields: ['es2020', 'module', 'main'],
    conditions: ['es2015', 'es2020', 'module'],
  },
  test: {
    include: ['spec-*.js'],
    setupFiles: SETUP_IN_BUILDER_ORDER.map((file) => resolve(root, file)),
    sequence: { setupFiles: 'list' },
    globals: true,
    isolate: false,
    environment: 'jsdom',
    testTimeout: VITEST_DEFAULT_TEST_TIMEOUT_MS * INSTRUMENTED_SLOWDOWN,
  },
});
