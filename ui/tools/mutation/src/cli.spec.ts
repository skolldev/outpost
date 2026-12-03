import { execFileSync, spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { Mutant } from './report.ts';

const CLI = fileURLToPath(new URL('./cli.ts', import.meta.url));
const STRYKER_CONFIG = fileURLToPath(new URL('../../../stryker.config.json', import.meta.url));

const mutant = (status: string, line = 1, column = 1): Mutant => ({
  status,
  mutatorName: 'BooleanLiteral',
  replacement: 'false',
  location: { start: { line, column } },
});

const lines = (count: number): string =>
  Array.from({ length: count }, (_, index) => `export const line${index + 1} = ${index};\n`).join(
    '',
  );

const reportOf = (
  files: Record<string, Mutant[]>,
  tests: { id: string; name: string }[] = [],
): string =>
  JSON.stringify({
    files: Object.fromEntries(Object.entries(files).map(([path, mutants]) => [path, { mutants }])),
    testFiles: { 'output-files/spec-app-pages-login-login.js': { tests } },
  });

describe('pnpm mutate', () => {
  let root: string;

  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], {
      cwd: root,
      stdio: 'pipe',
    });
  const write = (path: string, content = 'export const answer = 42;\n') => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  };
  const commit = (message: string) => {
    git('add', '.');
    git('commit', '-q', '-m', message);
  };
  const invocation = () => join(root, 'stryker-invocation.json');
  const stryker = (behaviour: {
    report?: string;
    output?: string;
    exitCode?: number;
    sourcesFound?: number;
  }) => {
    write(
      'ui/node_modules/.bin/stryker',
      `#!/usr/bin/env node
const { mkdirSync, writeFileSync } = require('node:fs');
const sourcesAsked = process.argv.at(-1).split(',').length;
const { report, output = '', exitCode = 0, sourcesFound = sourcesAsked } = ${JSON.stringify(behaviour)};
writeFileSync(${JSON.stringify(invocation())}, JSON.stringify({ cwd: process.cwd(), args: process.argv.slice(2) }));
if (report !== undefined) {
  mkdirSync('reports/mutation', { recursive: true });
  writeFileSync('reports/mutation/mutation.json', report);
}
process.stdout.write(\`09:25:52 (1) INFO ProjectReader Found \${sourcesFound} of 588 file(s) to be mutated.\\n\`);
process.stdout.write(output);
process.exitCode = exitCode;
`,
    );
    chmodSync(join(root, 'ui/node_modules/.bin/stryker'), 0o755);
  };
  const strykerWrites = (report: string) => stryker({ report });
  const mutate = (...args: string[]) => {
    const result = spawnSync(process.execPath, [CLI, ...args], {
      cwd: join(root, 'ui'),
      encoding: 'utf8',
    });
    return { status: result.status, stdout: result.stdout, stderr: result.stderr };
  };

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'mutate-'));
    git('init', '-q', '-b', 'main');
    write('.gitignore', 'node_modules/\nreports/\nstryker-invocation.json\n');
    write('ui/src/app/core/api.ts');
    write('ui/src/app/core/session.ts');
    write('ui/src/app/core/retired.ts');
    commit('baseline');
    git('update-ref', 'refs/remotes/origin/main', 'HEAD');
    git('switch', '-q', '-c', 'feature');
    strykerWrites(reportOf({}));
  });

  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('says so and leaves Stryker alone when no app source changed', () => {
    write('ui/src/app/core/api.spec.ts');
    write('ui/src/app/core/window.d.ts', 'declare const answer: number;\n');
    write('ui/src/app/pages/login/login.html', '<p>Sign in</p>\n');
    write('ui/src/main.ts');
    write('ui/src/mocks/handlers.ts');
    write('ui/tools/tokens/src/check.ts');
    write('server/src/main/java/App.java', 'class App {}\n');
    commit('nothing the app runner mutates');

    const result = mutate();

    expect(result).toEqual({
      status: 0,
      stdout: 'No app sources changed against origin/main.\n',
      stderr: '',
    });
    expect(existsSync(invocation())).toBe(false);
  });

  it('mutates every app source the branch and the working tree changed, from ui/', () => {
    write('ui/src/app/core/api.ts', 'export const answer = 43;\n');
    git('rm', '-q', 'ui/src/app/core/retired.ts');
    commit('change one source, delete another');
    write('ui/src/app/core/session.ts', 'export const answer = 44;\n');
    write('ui/src/app/pages/login/login.ts');
    write('ui/src/app/pages/login/login.spec.ts');
    strykerWrites(reportOf({ 'src/app/core/api.ts': [mutant('Killed'), mutant('Killed', 2)] }));

    const result = mutate();

    expect(JSON.parse(readFileSync(invocation(), 'utf8'))).toEqual({
      cwd: join(realpathSync(root), 'ui'),
      args: [
        'run',
        STRYKER_CONFIG,
        '--mutate',
        'src/app/core/api.ts,src/app/core/session.ts,src/app/pages/login/login.ts',
      ],
    });
    expect(result).toEqual({
      status: 0,
      stdout: `Mutating: ui/src/app/core/api.ts ui/src/app/core/session.ts ui/src/app/pages/login/login.ts

2 KILLED

Every mutant was killed.

HTML report: ui/reports/mutation/mutation.html
`,
      stderr: '',
    });
  });

  it('mutates a renamed source under its new name', () => {
    git('mv', 'ui/src/app/core/session.ts', 'ui/src/app/core/sign-in.ts');
    commit('rename a source');

    mutate();

    expect(JSON.parse(readFileSync(invocation(), 'utf8')).args.at(-1)).toBe(
      'src/app/core/sign-in.ts',
    );
  });

  it('lists each mutant that was not plainly killed, by file and position', () => {
    write('ui/src/app/core/api.ts', lines(30));
    write('ui/src/app/pages/login/login.ts');
    strykerWrites(
      reportOf(
        {
          'src/app/pages/login/login.ts': [
            {
              ...mutant('Survived', 12, 5),
              mutatorName: 'ConditionalExpression',
              replacement: 'true',
              coveredBy: ['0', '1'],
            },
            mutant('Killed', 3),
            { ...mutant('NoCoverage', 4, 30), mutatorName: 'BlockStatement', replacement: '{}' },
          ],
          'src/app/core/api.ts': [
            {
              ...mutant('Survived', 8, 3),
              mutatorName: 'StringLiteral',
              replacement: '""',
              static: true,
            },
            {
              ...mutant('Timeout', 20),
              mutatorName: 'ArrowFunction',
              replacement: '() => undefined',
            },
            { ...mutant('RuntimeError', 2), mutatorName: 'ObjectLiteral', replacement: '{}' },
            {
              ...mutant('Survived', 8, 1),
              mutatorName: 'MethodExpression',
              replacement: 'items.filter(\n      (item) => item.visible,\n    )',
              coveredBy: ['1'],
            },
            {
              ...mutant('Survived', 30),
              mutatorName: 'LogicalOperator',
              replacement: `${'filters.project() !== null || '.repeat(3)}filters.environment() !== null`,
              coveredBy: ['0'],
            },
          ],
        },
        [
          { id: '0', name: 'LoginPage signs in' },
          { id: '1', name: 'LoginPage rejects a wrong password' },
        ],
      ),
    );

    expect(mutate().stdout).toBe(`Mutating: ui/src/app/core/api.ts ui/src/app/pages/login/login.ts

1 KILLED, 1 NO_COVERAGE, 1 RUNTIME_ERROR, 4 SURVIVED, 1 TIMEOUT

On lines the diff touched:
RUNTIME_ERROR ui/src/app/core/api.ts:2:1 ObjectLiteral → {}
SURVIVED ui/src/app/core/api.ts:8:1 MethodExpression → items.filter( (item) => item.visible, ) (tests reaching it: 1, e.g. LoginPage rejects a wrong password)
SURVIVED ui/src/app/core/api.ts:8:3 StringLiteral → "" (static: every test ran)
TIMEOUT ui/src/app/core/api.ts:20:1 ArrowFunction → () => undefined
SURVIVED ui/src/app/core/api.ts:30:1 LogicalOperator → filters.project() !== null || filters.project() !== null || filters.project() !=… (tests reaching it: 1, e.g. LoginPage signs in)
NO_COVERAGE ui/src/app/pages/login/login.ts:4:30 BlockStatement → {}
SURVIVED ui/src/app/pages/login/login.ts:12:5 ConditionalExpression → true (tests reaching it: 2, e.g. LoginPage signs in)

HTML report: ui/reports/mutation/mutation.html
`);
  });

  it('lists mutants on lines the diff did not touch apart from those it did', () => {
    write('ui/src/app/core/api.ts', lines(3));
    commit('three lines on the base');
    git('update-ref', 'refs/remotes/origin/main', 'HEAD');
    write('ui/src/app/core/api.ts', lines(3).replace('line2 = 1', 'line2 = 2'));
    strykerWrites(
      reportOf({
        'src/app/core/api.ts': [mutant('Survived', 3), mutant('Survived', 2), mutant('Killed', 1)],
      }),
    );

    expect(mutate().stdout).toBe(`Mutating: ui/src/app/core/api.ts

1 KILLED, 2 SURVIVED

On lines the diff touched:
SURVIVED ui/src/app/core/api.ts:2:1 BooleanLiteral → false

On lines the diff did not touch:
SURVIVED ui/src/app/core/api.ts:3:1 BooleanLiteral → false

HTML report: ui/reports/mutation/mutation.html
`);
  });

  it('says so when every mutant on a touched line was killed', () => {
    write('ui/src/app/core/api.ts', lines(2));
    commit('two lines on the base');
    git('update-ref', 'refs/remotes/origin/main', 'HEAD');
    write('ui/src/app/core/api.ts', lines(2).replace('line1 = 0', 'line1 = 9'));
    strykerWrites(
      reportOf({ 'src/app/core/api.ts': [mutant('Killed', 1), mutant('Survived', 2)] }),
    );

    expect(mutate().stdout).toBe(`Mutating: ui/src/app/core/api.ts

1 KILLED, 1 SURVIVED

Every mutant on a line the diff touched was killed.

On lines the diff did not touch:
SURVIVED ui/src/app/core/api.ts:2:1 BooleanLiteral → false

HTML report: ui/reports/mutation/mutation.html
`);
  });

  it('fails with the Stryker log from its first error, long lines cut short', () => {
    write('ui/src/app/core/api.ts', 'export const answer = 43;\n');
    const failure = [
      '09:26:03 (90287) ERROR DryRunExecutor One or more tests failed in the initial test run:',
      '\tLoginPage signs in',
      `<button class="${'x'.repeat(400)}">`,
      ...Array.from({ length: 40 }, (_, index) => `stack line ${index + 1}`),
    ];
    stryker({
      output: `09:25:52 (90287) INFO ProjectReader Found 1 file\n${failure.join('\n')}\n`,
      exitCode: 1,
    });

    const result = mutate();

    expect(result).toEqual({
      status: 1,
      stdout: 'Mutating: ui/src/app/core/api.ts\n\n',
      stderr: `Stryker failed. Full log: ui/reports/mutation/stryker.log
09:26:03 (90287) ERROR DryRunExecutor One or more tests failed in the initial test run:
\tLoginPage signs in
<button class="${'x'.repeat(285)}…
${failure.slice(3, 30).join('\n')}
`,
    });
  });

  it('fails with the end of the Stryker log when it holds no error line', () => {
    write('ui/src/app/core/api.ts', 'export const answer = 43;\n');
    const lines = Array.from({ length: 45 }, (_, index) => `log line ${index + 1}`);
    stryker({ output: `${lines.join('\n')}\n`, exitCode: 1 });

    const result = mutate();

    expect(result).toEqual({
      status: 1,
      stdout: 'Mutating: ui/src/app/core/api.ts\n\n',
      stderr: `Stryker failed. Full log: ui/reports/mutation/stryker.log\n${lines.slice(15).join('\n')}\n`,
    });
    expect(readFileSync(join(root, 'ui/reports/mutation/stryker.log'), 'utf8')).toContain(
      `${lines.join('\n')}\n`,
    );
  });

  it('says why when Stryker cannot be started', () => {
    write('ui/src/app/core/api.ts', 'export const answer = 43;\n');
    rmSync(join(root, 'ui/node_modules'), { recursive: true });

    const result = mutate();

    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(
      /^Stryker failed\. Full log: ui\/reports\/mutation\/stryker\.log\nError: spawnSync .*node_modules\/\.bin\/stryker ENOENT\n$/,
    );
  });

  it('fails when Stryker writes no report, instead of replaying an earlier one', () => {
    write('ui/src/app/core/api.ts', 'export const answer = 43;\n');
    write(
      'ui/reports/mutation/mutation.json',
      reportOf({ 'src/app/core/api.ts': [mutant('Killed')] }),
    );
    stryker({});

    const result = mutate();

    expect(result).toEqual({
      status: 1,
      stdout: 'Mutating: ui/src/app/core/api.ts\n\n',
      stderr: 'Stryker wrote no report. Full log: ui/reports/mutation/stryker.log\n',
    });
  });

  it('leaves out the mutants Stryker ignored on purpose', () => {
    write('ui/src/app/core/api.ts', lines(5));
    strykerWrites(
      reportOf({
        'src/app/core/api.ts': [mutant('Ignored', 3), mutant('Killed', 4), mutant('Survived', 5)],
      }),
    );

    expect(mutate().stdout).toBe(`Mutating: ui/src/app/core/api.ts

1 KILLED, 1 SURVIVED

On lines the diff touched:
SURVIVED ui/src/app/core/api.ts:5:1 BooleanLiteral → false

HTML report: ui/reports/mutation/mutation.html
`);
  });

  it('fails when Stryker matches fewer sources than changed', () => {
    write('ui/src/app/core/api.ts', 'export const answer = 43;\n');
    write('ui/src/app/pages/[id]/detail.ts');
    stryker({
      report: reportOf({ 'src/app/core/api.ts': [mutant('Killed')] }),
      sourcesFound: 1,
    });

    const result = mutate();

    expect(result).toEqual({
      status: 1,
      stdout: 'Mutating: ui/src/app/core/api.ts ui/src/app/pages/[id]/detail.ts\n\n',
      stderr:
        'Stryker matched 1 of the 2 changed sources. Full log: ui/reports/mutation/stryker.log\n',
    });
  });

  it('says so when Stryker ran and the changed sources hold nothing to mutate', () => {
    write('ui/src/app/core/models.ts', 'export interface Issue {\n  id: string;\n}\n');
    strykerWrites(reportOf({}));

    const result = mutate();

    expect(result).toEqual({
      status: 0,
      stdout: `Mutating: ui/src/app/core/models.ts

Stryker found nothing to mutate in the changed sources.
`,
      stderr: '',
    });
    expect(existsSync(invocation())).toBe(true);
  });

  it('compares against the base ref it is given', () => {
    write('ui/src/app/core/api.ts', 'export const answer = 43;\n');
    commit('already on the base branch');
    git('branch', 'base');
    write('ui/src/app/core/session.ts', 'export const answer = 44;\n');

    mutate('base');

    expect(JSON.parse(readFileSync(invocation(), 'utf8')).args).toEqual([
      'run',
      STRYKER_CONFIG,
      '--mutate',
      'src/app/core/session.ts',
    ]);
  });

  it('names the base ref it cannot find', () => {
    expect(mutate('no-such-ref')).toEqual({
      status: 1,
      stdout: '',
      stderr: 'Cannot find a merge base of no-such-ref and HEAD.\n',
    });
  });

  it.each([[['origin/main', 'extra']], [['--help']]])('rejects the arguments %j', (args) => {
    expect(mutate(...args)).toEqual({
      status: 2,
      stdout: '',
      stderr: 'Usage: pnpm mutate [base-ref]\n',
    });
  });

  it('ships a Stryker config that mutates nothing when run bare', () => {
    expect(JSON.parse(readFileSync(STRYKER_CONFIG, 'utf8')).mutate).toEqual([]);
  });
});
