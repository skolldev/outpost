import { describe, expect, it } from 'vitest';

import { consoleByTest, summarise, type JsonReport } from './summarise.ts';

const ROOT = '/repo/ui/';

function report(testResults: JsonReport['testResults']): JsonReport {
  return { numTotalTests: 3, numFailedTests: 1, testResults };
}

const QUERY_FAILURE = [
  'TestingLibraryElementError: Unable to find an element with the text: nope.',
  '',
  'Ignored nodes: comments, script, style',
  '\u001b[36m<body>\u001b[39m',
  '  \u001b[36m<p>\u001b[39mhello',
  '    at Object.getElementError (/repo/ui/node_modules/@testing-library/dom/dist/config.js:37:19)',
  '    at /repo/ui/src/app/pages/probe.spec.ts:8:19',
  '    at process.processTicksAndRejections (node:internal/process/task_queues:104:5)',
].join('\n');

describe('summarise', () => {
  it('names each failing test with its message and first app frame, without the DOM dump', () => {
    const lines = summarise(
      report([
        {
          name: '/repo/ui/src/app/pages/probe.spec.ts',
          status: 'failed',
          message: '',
          assertionResults: [
            { fullName: 'Probe passes', status: 'passed', failureMessages: [] },
            { fullName: 'Probe fails a query', status: 'failed', failureMessages: [QUERY_FAILURE] },
          ],
        },
      ]),
      ROOT,
    );

    expect(lines).toEqual([
      'src/app/pages/probe.spec.ts > Probe fails a query',
      '  TestingLibraryElementError: Unable to find an element with the text: nope.',
      '  at src/app/pages/probe.spec.ts:8:19',
      '',
    ]);
  });

  it('keeps a multi-line assertion message and reads frames given as file URLs', () => {
    const failure = [
      'AssertionError: expected [ 1, 2 ] to deeply equal [ 1, 3 ]',
      '- Expected',
      '+ Received',
      '    at file:///repo/ui/src/app/core/x.spec.ts:11:20',
    ].join('\n');

    const lines = summarise(
      report([
        {
          name: '/repo/ui/src/app/core/x.spec.ts',
          status: 'failed',
          message: '',
          assertionResults: [
            { fullName: 'X compares', status: 'failed', failureMessages: [failure] },
          ],
        },
      ]),
      ROOT,
    );

    expect(lines).toEqual([
      'src/app/core/x.spec.ts > X compares',
      '  AssertionError: expected [ 1, 2 ] to deeply equal [ 1, 3 ]',
      '  - Expected',
      '  + Received',
      '  at src/app/core/x.spec.ts:11:20',
      '',
    ]);
  });

  it('reports a spec file that failed before any test ran', () => {
    const lines = summarise(
      report([
        {
          name: '/repo/ui/src/app/broken.spec.ts',
          status: 'failed',
          message:
            'Error: Cannot find module ./missing\n    at /repo/ui/src/app/broken.spec.ts:1:1',
          assertionResults: [],
        },
      ]),
      ROOT,
    );

    expect(lines).toEqual(['src/app/broken.spec.ts', '  Error: Cannot find module ./missing', '']);
  });

  it('says nothing about passing files', () => {
    const lines = summarise(
      report([
        {
          name: '/repo/ui/src/app/ok.spec.ts',
          status: 'passed',
          message: '',
          assertionResults: [{ fullName: 'Ok', status: 'passed', failureMessages: [] }],
        },
      ]),
      ROOT,
    );

    expect(lines).toEqual([]);
  });

  it('shows what a failing test wrote to the console, and nothing a passing one wrote', () => {
    const output = [
      'stdout | src/app/pages/probe.spec.ts > Probe > fails a query',
      'DUMP <dialog>',
      '',
      'line after a blank',
      '',
      '\u001b[90mstderr\u001b[39m | src/app/pages/probe.spec.ts > Probe > fails a query',
      'a warning',
      '',
      'stdout | src/app/pages/probe.spec.ts > Probe > passes',
      'ignored',
      '',
      ' ❯  outpost-ui  src/app/pages/probe.spec.ts (2 tests | 1 failed) 7ms',
    ].join('\n');

    const lines = summarise(
      report([
        {
          name: '/repo/ui/src/app/pages/probe.spec.ts',
          status: 'failed',
          message: '',
          assertionResults: [
            { fullName: 'Probe passes', status: 'passed', failureMessages: [] },
            {
              fullName: 'Probe fails a query',
              status: 'failed',
              failureMessages: ['Error: boom\n    at /repo/ui/src/app/pages/probe.spec.ts:8:19'],
            },
          ],
        },
      ]),
      ROOT,
      consoleByTest(output),
    );

    expect(lines).toEqual([
      'src/app/pages/probe.spec.ts > Probe fails a query',
      '  Error: boom',
      '  at src/app/pages/probe.spec.ts:8:19',
      '  console:',
      '    DUMP <dialog>',
      '    ',
      '    line after a blank',
      '    a warning',
      '',
    ]);
  });

  it('keeps a long console line whole and caps how many lines it shows', () => {
    const long = 'x'.repeat(5000);
    const many = Array.from({ length: 300 }, (_, i) => `line ${i}`);
    const output = ['stdout | a.spec.ts > A > fails', long, ...many, ''].join('\n');

    const shown = consoleByTest(output).get('A fails') ?? [];

    expect(shown[0]).toBe(long);
    expect(shown).toHaveLength(200);
    expect(shown.at(-1)).toBe('… 102 more console lines in ui/tmp/test.log');
  });
});
