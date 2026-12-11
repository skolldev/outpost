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
  ...(status === 'Killed' ? { killedBy: ['0'] } : {}),
});

const LIST_PAGE = `import { Component, HostListener, computed, inject, signal } from '@angular/core';

import { Api } from './api';

const PAGE_SIZE = 50;

export interface Row {
  id: string;
}

@Component({
  selector: 'app-list',
  template: '',
})
export class ListPage {
  private readonly api = inject(Api);
  readonly rows = signal<Row[]>([]);
  readonly loading = signal(true);

  readonly visible = computed(() =>
    this.rows().filter((row) => row.id !== ''),
  );

  constructor() {
    this.load();
  }

  @HostListener('window:focus')
  load(): void {
    if (this.loading()) return;
    this.api.list(PAGE_SIZE).subscribe((rows) => this.rows.set(rows));
  }

  hasMore(): boolean {
    return this.rows().length >= PAGE_SIZE;
  }

  reset(): void {
    this.rows.set([]);
  }
}

export function label(row: Row, limits: { PAGE_SIZE: number }, loading: boolean): string {
  return loading ? '' : row.id.slice(0, limits.PAGE_SIZE);
}
`;

const LIST_PAGE_PATH = 'ui/src/app/pages/list.ts';

const PAGED = `import { signal } from '@angular/core';

const DEFAULT_LIMIT = 50;

export class Paged
  extends Base
  implements Resettable {
  static readonly MAX = 100;
  readonly rows = signal<string[]>([]);
  readonly limit = signal(DEFAULT_LIMIT);

  hasMore(): boolean {
    return this.rows().length >= this.limit();
  }

  atMax(): boolean {
    return this.rows().length >= Paged.MAX;
  }

  reset(): void {
    this.rows.set([]);
  }
}

export function clamp(size: number): number {
  return Math.min(size, Paged.MAX);
}
`;

const PAGED_PATH = 'ui/src/app/pages/paged.ts';

const THEME = `import { pair, register } from './pair';

export enum Mode {
  Dark = 'dark',
  Light = 'light',
}

const {
  low,
  high: [top],
} = pair();

export class Theme {
  static {
    register(Theme);
  }

  get mode(): Mode {
    return top > low ? Mode.Dark : Mode.Light;
  }
}

export default () => new Theme().mode;
`;

const THEME_PATH = 'ui/src/app/core/theme.ts';

const reportOf = (
  files: Record<string, Mutant[]>,
  tests: { id: string; name: string }[] = [],
  testFile = 'output-files/spec-app-pages-login-login.js',
): string =>
  JSON.stringify({
    files: Object.fromEntries(Object.entries(files).map(([path, mutants]) => [path, { mutants }])),
    testFiles: { [testFile]: { tests } },
  });

const LIST_PAGE_SPECS =
  '.angular/cache/22.3.0/outpost-ui/unit-test/output-files/spec-app-pages-list.js';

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
  const commitToBase = (message: string) => {
    commit(message);
    git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  };
  const listPageOnBase = () => {
    write(LIST_PAGE_PATH, LIST_PAGE);
    commitToBase('the list page');
  };
  const edited = (source: string, ...edits: [from: string, to: string][]): string => {
    let result = source;
    for (const [from, to] of edits) {
      expect(result).toContain(from);
      result = result.replace(from, to);
    }
    return result;
  };
  const editListPage = (...edits: [from: string, to: string][]) =>
    write(LIST_PAGE_PATH, edited(LIST_PAGE, ...edits));
  const onBase = (path: string, source: string) => {
    write(path, source);
    commitToBase(`the source at ${path}`);
  };
  const invocation = () => join(root, 'stryker-invocation.json');
  const attempts = () => join(root, 'stryker-attempts');
  const mutatePatterns = (): string =>
    JSON.parse(readFileSync(invocation(), 'utf8')).args.at(-1) as string;
  const stryker = (behaviour: {
    report?: string;
    output?: string;
    exitCode?: number;
    sourcesFound?: number;
    firstAttempt?: { output: string; exitCode: number };
  }) => {
    write(
      'ui/node_modules/.bin/stryker',
      `#!/usr/bin/env node
const { existsSync, mkdirSync, readFileSync, writeFileSync } = require('node:fs');
const patterns = process.argv.at(-1).split(',');
const sourcesAsked = new Set(patterns.map((pattern) => pattern.replace(/:\\d+(?::\\d+)?-\\d+(?::\\d+)?$/, ''))).size;
const attempts = ${JSON.stringify(attempts())};
const attempt = existsSync(attempts) ? Number(readFileSync(attempts, 'utf8')) + 1 : 1;
writeFileSync(attempts, String(attempt));
const { firstAttempt, ...rest } = ${JSON.stringify(behaviour)};
const { report, output = '', exitCode = 0, sourcesFound = sourcesAsked } = attempt === 1 && firstAttempt ? firstAttempt : rest;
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
    write('.gitignore', 'node_modules/\nreports/\nstryker-invocation.json\nstryker-attempts\n');
    write('ui/src/app/core/api.ts');
    write('ui/src/app/core/session.ts');
    write('ui/src/app/core/retired.ts');
    commit('baseline');
    git('update-ref', 'refs/remotes/origin/main', 'HEAD');
    git('switch', '-q', '-c', 'feature');
    strykerWrites(reportOf({}));
  });

  afterEach(() => rmSync(root, { recursive: true, force: true }));

  describe('on a change', () => {
    it('says so and leaves Stryker alone when no app source or spec changed', () => {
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

    it('mutates what the branch and the working tree touched in each app source, from ui/', () => {
      write('ui/src/app/core/api.ts', 'export const answer = 43;\n');
      git('rm', '-q', 'ui/src/app/core/retired.ts');
      commit('change one source, delete another');
      write('ui/src/app/core/session.ts', 'export const answer = 44;\n');
      write('ui/src/app/pages/login/login.ts');
      write('ui/src/app/pages/login/login.spec.ts');
      write('ui/src/app/core/session.spec.ts');
      strykerWrites(
        reportOf({
          'src/app/core/api.ts': [
            { ...mutant('Killed'), killedBy: ['0'] },
            { ...mutant('Killed', 1, 8), killedBy: ['0'] },
          ],
        }),
      );

      const result = mutate();

      expect(JSON.parse(readFileSync(invocation(), 'utf8'))).toEqual({
        cwd: join(realpathSync(root), 'ui'),
        args: [
          'run',
          STRYKER_CONFIG,
          '--mutate',
          'src/app/core/api.ts:1-1,src/app/core/session.ts:1-1,src/app/pages/login/login.ts',
        ],
      });
      expect(result).toEqual({
        status: 0,
        stdout: `Mutating: ui/src/app/core/api.ts (answer), ui/src/app/core/session.ts (answer), ui/src/app/pages/login/login.ts (whole file: new file)

Changed lines, must be killed: 2 KILLED

KILLED ui/src/app/core/api.ts:1:1 answer: BooleanLiteral → false (killed by 0)
KILLED ui/src/app/core/api.ts:1:8 answer: BooleanLiteral → false (killed by 0)

HTML report: ui/reports/mutation/mutation.html
`,
        stderr: '',
      });
    });

    it('mutates a renamed source whole, under its new name', () => {
      git('mv', 'ui/src/app/core/session.ts', 'ui/src/app/core/sign-in.ts');
      commit('rename a source');

      const result = mutate();

      expect(mutatePatterns()).toBe('src/app/core/sign-in.ts');
      expect(result.stdout).toContain(
        'Mutating: ui/src/app/core/sign-in.ts (whole file: renamed file)\n',
      );
    });

    describe('with code moved between files', () => {
      const MOVED = `export function describeRow(row: { id: string; name: string }): string {
  const label = row.name.trim() === '' ? 'unnamed row' : row.name.trim();
  return \`\${row.id}: \${label}\`;
}
`;
      const STAYS = `export function keepRow(row: { id: string }): boolean {
  return row.id.length > 0;
}
`;
      const FRESH = `export function freshRow(id: string): { id: string; name: string } {
  return { id, name: '' };
}
`;
      beforeEach(() => {
        git('config', 'diff.noprefix', 'true');
        onBase('ui/src/app/pages/page.ts', `${STAYS}\n${MOVED}`);
      });

      it('mutates only what is new in a file that took moved code', () => {
        write('ui/src/app/pages/page.ts', STAYS);
        write('ui/src/app/pages/rows.ts', `${MOVED}\n${FRESH}`);
        commit('move describeRow next to a new freshRow');

        const result = mutate();

        expect(mutatePatterns()).toBe('src/app/pages/rows.ts:6-8');
        expect(result.stdout).toContain(
          'Mutating: ui/src/app/pages/rows.ts (freshRow; moved code left out)\n',
        );
      });

      it('mutates nothing for a new file made only of moved code, committed or not', () => {
        write('ui/src/app/pages/page.ts', STAYS);
        write('ui/src/app/pages/rows.ts', MOVED);

        const result = mutate();

        expect(result.stdout).toBe(
          'Nothing to mutate against origin/main: the diff changed only imports, types, class decorators and blank lines, moved code, or removed whole declarations.\n',
        );
        expect(existsSync(invocation())).toBe(false);
      });

      it('mutates only the new members of a new class that took a moved method', () => {
        onBase(
          'ui/src/app/pages/page.ts',
          `export class Page {
  readonly kept = true;

  describeRow(row: { id: string; name: string }): string {
    const label = row.name.trim() === '' ? 'unnamed row' : row.name.trim();
    return \`\${row.id}: \${label}\`;
  }
}
`,
        );
        write('ui/src/app/pages/page.ts', 'export class Page {\n  readonly kept = true;\n}\n');
        write(
          'ui/src/app/pages/rows.ts',
          `export class Rows {
  describeRow(row: { id: string; name: string }): string {
    const label = row.name.trim() === '' ? 'unnamed row' : row.name.trim();
    return \`\${row.id}: \${label}\`;
  }

  isBlank(name: string): boolean {
    return name.trim() === '';
  }
}
`,
        );
        commit('move describeRow into a new Rows class');

        const result = mutate();

        expect(mutatePatterns()).toBe('src/app/pages/rows.ts:7-9');
        expect(result.stdout).toContain(
          'Mutating: ui/src/app/pages/rows.ts (isBlank; moved code left out)\n',
        );
      });

      it('leaves code moved into an existing source out of its scope', () => {
        write('ui/src/app/pages/page.ts', STAYS);
        write('ui/src/app/core/api.ts', `export const answer = 43;\n\n${MOVED}`);
        commit('move describeRow into api.ts and change answer');

        const result = mutate();

        expect(mutatePatterns()).toBe('src/app/core/api.ts:1-1');
        expect(result.stdout).toContain('Mutating: ui/src/app/core/api.ts (answer)\n');
      });
    });

    it('puts the declaration around a changed callback in scope and nothing else', () => {
      listPageOnBase();
      editListPage(["row.id !== ''", "row.id !== '-'"]);

      const result = mutate();

      expect(mutatePatterns()).toBe('src/app/pages/list.ts:20-22');
      expect(result.stdout).toContain('Mutating: ui/src/app/pages/list.ts (visible)\n');
    });

    it('puts every touched declaration in scope, in or out of a class', () => {
      listPageOnBase();
      editListPage(
        ['this.rows.set([]);', "this.rows.set([{ id: '1' }]);"],
        ['slice(0,', 'slice(1,'],
      );

      const result = mutate();

      expect(mutatePatterns()).toBe('src/app/pages/list.ts:38-40,src/app/pages/list.ts:43-45');
      expect(result).toMatchObject({
        status: 0,
        stdout: expect.stringContaining('Mutating: ui/src/app/pages/list.ts (reset, label)\n'),
        stderr: '',
      });
    });

    it('puts a method in scope when the diff only removed lines from it', () => {
      listPageOnBase();
      editListPage(['    if (this.loading()) return;\n', '']);

      const result = mutate();

      expect(mutatePatterns()).toBe('src/app/pages/list.ts:28-31');
      expect(result.stdout).toContain('Mutating: ui/src/app/pages/list.ts (load)\n');
    });

    it('puts a method in scope when the diff removed a decorator from it', () => {
      listPageOnBase();
      editListPage(["  @HostListener('window:focus')\n", '']);

      const result = mutate();

      expect(mutatePatterns()).toBe('src/app/pages/list.ts:28-31');
      expect(result.stdout).toContain('Mutating: ui/src/app/pages/list.ts (load)\n');
    });

    it('puts an added method in scope without the blank line before it', () => {
      listPageOnBase();
      editListPage([
        '  reset(): void {',
        '  clear(): void {\n    this.rows.set([]);\n  }\n\n  reset(): void {',
      ]);

      const result = mutate();

      expect(mutatePatterns()).toBe('src/app/pages/list.ts:38-40');
      expect(result.stdout).toContain('Mutating: ui/src/app/pages/list.ts (clear)\n');
    });

    it('brings in the declarations that read a changed constant', () => {
      listPageOnBase();
      editListPage(['PAGE_SIZE = 50', 'PAGE_SIZE = 25']);

      const result = mutate();

      expect(mutatePatterns()).toBe(
        'src/app/pages/list.ts:5-5,src/app/pages/list.ts:28-32,src/app/pages/list.ts:34-36',
      );
      expect(result.stdout).toContain(
        'Mutating: ui/src/app/pages/list.ts (PAGE_SIZE, load, hasMore)\n',
      );
    });

    it('brings in the members that read a changed field through this', () => {
      listPageOnBase();
      editListPage(['loading = signal(true)', 'loading = signal(false)']);

      const result = mutate();

      expect(mutatePatterns()).toBe('src/app/pages/list.ts:18-18,src/app/pages/list.ts:28-32');
      expect(result.stdout).toContain('Mutating: ui/src/app/pages/list.ts (loading, load)\n');
    });

    it('follows a changed constant through the fields that read it to the code that reads those', () => {
      onBase(PAGED_PATH, PAGED);
      write(PAGED_PATH, edited(PAGED, ['DEFAULT_LIMIT = 50', 'DEFAULT_LIMIT = 25']));

      const result = mutate();

      expect(mutatePatterns()).toBe(
        'src/app/pages/paged.ts:3-3,src/app/pages/paged.ts:10-10,src/app/pages/paged.ts:12-14',
      );
      expect(result.stdout).toContain(
        'Mutating: ui/src/app/pages/paged.ts (DEFAULT_LIMIT, limit, hasMore)\n',
      );
    });

    it('brings in the declarations that read a changed static field through its class', () => {
      onBase(PAGED_PATH, PAGED);
      write(PAGED_PATH, edited(PAGED, ['MAX = 100', 'MAX = 200']));

      const result = mutate();

      expect(mutatePatterns()).toBe(
        'src/app/pages/paged.ts:8-8,src/app/pages/paged.ts:16-18,src/app/pages/paged.ts:25-27',
      );
      expect(result.stdout).toContain('Mutating: ui/src/app/pages/paged.ts (MAX, atMax, clamp)\n');
    });

    it('brings in the declarations that still read a constant the diff removed', () => {
      listPageOnBase();
      editListPage(
        ["import { Api } from './api';", "import { Api, PAGE_SIZE } from './api';"],
        ['const PAGE_SIZE = 50;\n\n', ''],
      );

      const result = mutate();

      expect(mutatePatterns()).toBe('src/app/pages/list.ts:26-30,src/app/pages/list.ts:32-34');
      expect(result.stdout).toContain('Mutating: ui/src/app/pages/list.ts (load, hasMore)\n');
    });

    it.each<[string, [string, string], string, string]>([
      [
        'an enum and the accessor that reads it',
        ["'dark'", "'night'"],
        'src/app/core/theme.ts:3-6,src/app/core/theme.ts:18-20',
        'Mode, mode',
      ],
      [
        'destructured constants, under every name they bind',
        ['pair();', 'pair(1);'],
        'src/app/core/theme.ts:8-11,src/app/core/theme.ts:18-20',
        'low, top, mode',
      ],
      [
        'a static block',
        ['register(Theme);', 'register(Theme, 1);'],
        'src/app/core/theme.ts:14-16',
        'static',
      ],
      [
        'a default export',
        ['new Theme().mode;', 'new Theme().mode.length;'],
        'src/app/core/theme.ts:23-23',
        'default',
      ],
    ])('names %s', (_, edit, patterns, scope) => {
      onBase(THEME_PATH, THEME);
      write(THEME_PATH, edited(THEME, edit));

      const result = mutate();

      expect(mutatePatterns()).toBe(patterns);
      expect(result.stdout).toContain(`Mutating: ui/src/app/core/theme.ts (${scope})\n`);
    });

    it('leaves the rest of the class alone when the diff adds a field only touched code reads', () => {
      listPageOnBase();
      editListPage(
        [
          '  readonly rows = signal<Row[]>([]);\n',
          '  private readonly router = inject(Router);\n  readonly rows = signal<Row[]>([]);\n',
        ],
        ['    this.rows.set([]);\n', '    this.rows.set([]);\n    this.router.navigate([]);\n'],
      );

      const result = mutate();

      expect(mutatePatterns()).toBe('src/app/pages/list.ts:17-17,src/app/pages/list.ts:39-42');
      expect(result.stdout).toContain('Mutating: ui/src/app/pages/list.ts (router, reset)\n');
    });

    it('widens to the whole file when a class header changed', () => {
      listPageOnBase();
      editListPage(['export class ListPage {', 'export class ListPage extends Base {']);

      const result = mutate();

      expect(mutatePatterns()).toBe('src/app/pages/list.ts');
      expect(result.stdout).toContain(
        'Mutating: ui/src/app/pages/list.ts (whole file: line 15 is in a class header)\n',
      );
    });

    it('widens to the whole file when a class header line was removed', () => {
      onBase(PAGED_PATH, PAGED);
      write(PAGED_PATH, edited(PAGED, ['  extends Base\n', '']));

      const result = mutate();

      expect(mutatePatterns()).toBe('src/app/pages/paged.ts');
      expect(result.stdout).toContain(
        'Mutating: ui/src/app/pages/paged.ts (whole file: a class header line was removed)\n',
      );
    });

    it.each<[string, [string, string][]]>([
      [
        'imports, types, a class decorator and blank lines',
        [
          ["import { Api } from './api';", "import { Api, Client } from './api';"],
          ['  id: string;', '  id: number;'],
          ["selector: 'app-list'", "selector: 'app-rows'"],
          ['  hasMore(): boolean {', '\n  hasMore(): boolean {'],
        ],
      ],
      ['a whole removed method', [['  reset(): void {\n    this.rows.set([]);\n  }\n', '']]],
    ])('mutates nothing when the diff changed only %s', (_, edits) => {
      listPageOnBase();
      editListPage(...edits);

      const result = mutate();

      expect(result).toEqual({
        status: 0,
        stdout:
          'Nothing to mutate against origin/main: the diff changed only imports, types, class decorators and blank lines, moved code, or removed whole declarations.\n',
        stderr: '',
      });
      expect(existsSync(invocation())).toBe(false);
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
        'src/app/core/session.ts:1-1',
      ]);
    });

    it('names the base ref it cannot find', () => {
      expect(mutate('no-such-ref')).toEqual({
        status: 1,
        stdout: '',
        stderr: 'Cannot find a merge base of no-such-ref and HEAD.\n',
      });
    });
  });

  describe('on a change to specs alone', () => {
    it('mutates whole the source each changed spec is named after', () => {
      write('ui/src/app/core/api.spec.ts');
      commit('a spec for the api');
      strykerWrites(reportOf({ 'src/app/core/api.ts': [mutant('Killed')] }));

      const result = mutate();

      expect(mutatePatterns()).toBe('src/app/core/api.ts');
      expect(result).toEqual({
        status: 0,
        stdout: `Only specs changed against origin/main: mutating the sources they are named after.
Mutating: ui/src/app/core/api.ts (whole file: its spec changed)

Outside changed lines, a baseline question: 1 KILLED

Every mutant was killed.

HTML report: ui/reports/mutation/mutation.html
`,
        stderr: '',
      });
    });

    it('still mutates the source a removed spec was named after', () => {
      write('ui/src/app/core/session.spec.ts');
      commitToBase('a spec on the base');
      git('rm', '-q', 'ui/src/app/core/session.spec.ts');

      mutate();

      expect(mutatePatterns()).toBe('src/app/core/session.ts');
    });

    it('still mutates the source when its own diff changed only an import', () => {
      write('ui/src/app/core/api.ts', "import './polyfill';\nexport const answer = 42;\n");
      write('ui/src/app/core/api.spec.ts');

      mutate();

      expect(mutatePatterns()).toBe('src/app/core/api.ts');
    });

    it('asks for the file when a changed spec is named after no source', () => {
      write('ui/src/app/testing/journeys.spec.ts');

      const result = mutate();

      expect(result).toEqual({
        status: 0,
        stdout:
          'Only specs changed against origin/main, and they (ui/src/app/testing/journeys.spec.ts) are named after no source: pass the file they pin with --file.\n',
        stderr: '',
      });
      expect(existsSync(invocation())).toBe(false);
    });

    it('names the specs named after no source beside the sources it mutates', () => {
      write('ui/src/app/core/api.spec.ts');
      write('ui/src/app/testing/journeys.spec.ts');

      const result = mutate();

      expect(result.stdout)
        .toContain(`Only specs changed against origin/main: mutating the sources they are named after.
Changed specs named after no source: ui/src/app/testing/journeys.spec.ts. Pass the file they pin with --file.
Mutating: ui/src/app/core/api.ts (whole file: its spec changed)
`);
    });
  });

  describe('on named files', () => {
    it('mutates each whole, whatever changed', () => {
      strykerWrites(reportOf({ 'src/app/core/api.ts': [mutant('Killed')] }));

      const result = mutate('--file', 'src/app/core/session.ts,ui/src/app/core/api.ts');

      expect(mutatePatterns()).toBe('src/app/core/session.ts,src/app/core/api.ts');
      expect(result).toEqual({
        status: 0,
        stdout: `Mutating: ui/src/app/core/session.ts (whole file), ui/src/app/core/api.ts (whole file)

Outside changed lines, a baseline question: 1 KILLED

Every mutant was killed.

HTML report: ui/reports/mutation/mutation.html
`,
        stderr: '',
      });
    });

    it.each(['src/app/core/missing.ts', 'src/app/core/api.spec.ts', 'src/main.ts'])(
      'refuses %s, which is no app source',
      (path) => {
        write('ui/src/app/core/api.spec.ts');
        write('ui/src/main.ts');

        expect(mutate('--file', `src/app/core/api.ts,${path}`)).toEqual({
          status: 2,
          stdout: '',
          stderr: `No app source at ${path}: --file takes non-spec .ts files under ui/src/app.\n`,
        });
        expect(existsSync(invocation())).toBe(false);
      },
    );
  });

  it.each([
    [['origin/main', 'extra']],
    [['--help']],
    [['--file']],
    [['--file', 'src/app/core/api.ts', 'origin/main']],
    [['--survivors', 'origin/main']],
    [['--survivors', '--file', 'src/app/core/api.ts']],
    [['--file', 'src/app/core/api.ts', '--only', 'src/app/core/api.ts']],
    [['--only']],
  ])('rejects the arguments %j', (args) => {
    expect(mutate(...args)).toEqual({
      status: 2,
      stdout: '',
      stderr: [
        'Usage: pnpm mutate [base-ref] [--only <path>[,<path>...]] [--every-killer]',
        '       pnpm mutate --file <path>[,<path>...] [--every-killer]',
        '       pnpm mutate --survivors [--every-killer]',
        '',
      ].join('\n'),
    });
  });

  describe('the report', () => {
    it('lists each mutant that was not plainly killed, by file and position, with its declaration', () => {
      write(LIST_PAGE_PATH, LIST_PAGE);
      write('ui/src/app/pages/login/login.ts', 'start();\n');
      strykerWrites(
        reportOf(
          {
            'src/app/pages/login/login.ts': [
              {
                ...mutant('Survived', 1, 30),
                mutatorName: 'ConditionalExpression',
                replacement: 'true',
                coveredBy: ['0', '1'],
              },
              mutant('Killed', 1),
              { ...mutant('NoCoverage', 1, 5), mutatorName: 'BlockStatement', replacement: '{}' },
            ],
            'src/app/pages/list.ts': [
              {
                ...mutant('Survived', 21, 9),
                mutatorName: 'StringLiteral',
                replacement: '""',
                static: true,
              },
              {
                ...mutant('Timeout', 30),
                mutatorName: 'ArrowFunction',
                replacement: '() => undefined',
              },
              { ...mutant('RuntimeError', 15), mutatorName: 'ObjectLiteral', replacement: '{}' },
              {
                ...mutant('Survived', 21, 5),
                mutatorName: 'MethodExpression',
                replacement: 'items.filter(\n      (item) => item.visible,\n    )',
                coveredBy: ['1'],
              },
              mutant('Survived', 25),
              mutant('Survived', 5, 19),
              {
                ...mutant('Survived', 44),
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

      expect(mutate().stdout)
        .toBe(`Mutating: ui/src/app/pages/list.ts (whole file: new file), ui/src/app/pages/login/login.ts (whole file: new file)

Changed lines, must be killed: 1 KILLED, 1 NO_COVERAGE, 1 RUNTIME_ERROR, 6 SURVIVED, 1 TIMEOUT

SURVIVED ui/src/app/pages/list.ts:5:19 PAGE_SIZE: BooleanLiteral → false
RUNTIME_ERROR ui/src/app/pages/list.ts:15:1 ListPage: ObjectLiteral → {}
SURVIVED ui/src/app/pages/list.ts:21:5 visible: MethodExpression → items.filter( (item) => item.visible, ) (tests reaching it: 1, e.g. LoginPage rejects a wrong password)
SURVIVED ui/src/app/pages/list.ts:21:9 visible: StringLiteral → "" (static: every test ran)
SURVIVED ui/src/app/pages/list.ts:25:1 constructor: BooleanLiteral → false
TIMEOUT ui/src/app/pages/list.ts:30:1 load: ArrowFunction → () => undefined
SURVIVED ui/src/app/pages/list.ts:44:1 label: LogicalOperator → filters.project() !== null || filters.project() !== null || filters.project() !=… (tests reaching it: 1, e.g. LoginPage signs in)
KILLED ui/src/app/pages/login/login.ts:1:1 top level: BooleanLiteral → false (killed by LoginPage signs in)
NO_COVERAGE ui/src/app/pages/login/login.ts:1:5 top level: BlockStatement → {}
SURVIVED ui/src/app/pages/login/login.ts:1:30 top level: ConditionalExpression → true (tests reaching it: 2, e.g. LoginPage signs in)

HTML report: ui/reports/mutation/mutation.html
`);
    });

    it('leaves out the mutants Stryker ignored on purpose', () => {
      write('ui/src/app/core/api.ts', 'export const answer = 43;\n');
      strykerWrites(
        reportOf({
          'src/app/core/api.ts': [mutant('Ignored'), mutant('Killed'), mutant('Survived', 1, 8)],
        }),
      );

      expect(mutate().stdout).toBe(`Mutating: ui/src/app/core/api.ts (answer)

Changed lines, must be killed: 1 KILLED, 1 SURVIVED

KILLED ui/src/app/core/api.ts:1:1 answer: BooleanLiteral → false (killed by 0)
SURVIVED ui/src/app/core/api.ts:1:8 answer: BooleanLiteral → false

HTML report: ui/reports/mutation/mutation.html
`);
    });

    it('says so when Stryker ran and the code in scope holds nothing to mutate', () => {
      write('ui/src/app/core/models.ts', 'export interface Issue {\n  id: string;\n}\n');
      strykerWrites(reportOf({}));

      const result = mutate();

      expect(result).toEqual({
        status: 0,
        stdout: `Mutating: ui/src/app/core/models.ts (whole file: new file)

Stryker found nothing to mutate in the code in scope.
`,
        stderr: '',
      });
      expect(existsSync(invocation())).toBe(true);
    });
  });

  describe('the split report', () => {
    const listPageTests = [
      { id: '0', name: 'ListPage > labels a row' },
      { id: '1', name: 'ListPage > cuts a long id' },
    ];
    const listPageReport = (...mutants: Mutant[]) =>
      reportOf({ 'src/app/pages/list.ts': mutants }, listPageTests, LIST_PAGE_SPECS);

    it('splits the mutants on changed lines from the rest of each touched declaration, naming the spec that killed each changed-line mutant', () => {
      listPageOnBase();
      editListPage(['slice(0,', 'slice(1,']);
      write('ui/src/app/pages/list.spec.ts');
      strykerWrites(
        listPageReport(
          mutant('Survived', 43),
          { ...mutant('Killed', 44, 10), killedBy: ['1'] },
          { ...mutant('Survived', 44, 3), coveredBy: ['0'] },
          { ...mutant('Killed', 45), killedBy: ['0'] },
        ),
      );

      expect(mutate().stdout).toBe(`Mutating: ui/src/app/pages/list.ts (label)

Changed lines, must be killed: 1 KILLED, 1 SURVIVED

SURVIVED ui/src/app/pages/list.ts:44:3 label: BooleanLiteral → false (tests reaching it: 1, e.g. ListPage > labels a row)
KILLED ui/src/app/pages/list.ts:44:10 label: BooleanLiteral → false (killed by ui/src/app/pages/list.spec.ts: ListPage > cuts a long id)

Outside changed lines, a baseline question: 1 KILLED, 1 SURVIVED

SURVIVED ui/src/app/pages/list.ts:43:1 label: BooleanLiteral → false

HTML report: ui/reports/mutation/mutation.html
`);
    });

    it('names every test that killed a mutant when there are several', () => {
      listPageOnBase();
      editListPage(['slice(0,', 'slice(1,']);
      write('ui/src/app/pages/list.spec.ts');
      strykerWrites(listPageReport({ ...mutant('Killed', 44), killedBy: ['0', '1'] }));

      expect(mutate().stdout).toContain(
        'KILLED ui/src/app/pages/list.ts:44:1 label: BooleanLiteral → false (killed by 2 tests: ui/src/app/pages/list.spec.ts: ListPage > labels a row; ui/src/app/pages/list.spec.ts: ListPage > cuts a long id)\n',
      );
    });

    it('says why when a mutant was killed without a test failing, and lists it outside changed lines too', () => {
      listPageOnBase();
      editListPage(['slice(0,', 'slice(1,']);
      const unhandled = {
        killedBy: [],
        statusReason: 'Unhandled Rejection\n  TypeError: rows is undefined',
      };
      strykerWrites(
        listPageReport(
          { ...mutant('Killed', 44), ...unhandled },
          { ...mutant('Killed', 43), ...unhandled },
        ),
      );

      const { stdout } = mutate();

      expect(stdout).toContain(
        'KILLED ui/src/app/pages/list.ts:44:1 label: BooleanLiteral → false (no test failed on it: Unhandled Rejection TypeError: rows is undefined)\n',
      );
      expect(stdout).toContain(
        'Outside changed lines, a baseline question: 1 KILLED\n\nKILLED ui/src/app/pages/list.ts:43:1 label: BooleanLiteral → false (no test failed on it: Unhandled Rejection TypeError: rows is undefined)\n',
      );
    });

    it('gives the reason for a runtime error', () => {
      listPageOnBase();
      editListPage(['slice(0,', 'slice(1,']);
      strykerWrites(
        listPageReport({
          ...mutant('RuntimeError', 44),
          statusReason: 'ReferenceError: PAGE_SIZE is not defined',
        }),
      );

      expect(mutate().stdout).toContain(
        'RUNTIME_ERROR ui/src/app/pages/list.ts:44:1 label: BooleanLiteral → false (ReferenceError: PAGE_SIZE is not defined)\n',
      );
    });

    it('names the killing test alone when no spec in the app matches the built spec file', () => {
      listPageOnBase();
      editListPage(['slice(0,', 'slice(1,']);
      strykerWrites(listPageReport({ ...mutant('Killed', 44), killedBy: ['1'] }));

      expect(mutate().stdout).toContain(
        'KILLED ui/src/app/pages/list.ts:44:1 label: BooleanLiteral → false (killed by ListPage > cuts a long id)\n',
      );
    });

    it('says so when no mutant is on a changed line', () => {
      listPageOnBase();
      editListPage(['slice(0,', 'slice(1,']);
      strykerWrites(listPageReport(mutant('Survived', 43)));

      expect(mutate().stdout).toContain(`Changed lines, must be killed: no mutants.

Outside changed lines, a baseline question: 1 SURVIVED
`);
    });

    it('counts all of a declaration the diff changed only by removing lines as changed lines', () => {
      listPageOnBase();
      editListPage(['    if (this.loading()) return;\n', '']);
      strykerWrites(listPageReport(mutant('Survived', 29), mutant('Survived', 30)));

      const result = mutate();

      expect(result.stdout).toContain(`Changed lines, must be killed: 2 SURVIVED

SURVIVED ui/src/app/pages/list.ts:29:1 load: BooleanLiteral → false
SURVIVED ui/src/app/pages/list.ts:30:1 load: BooleanLiteral → false

HTML report`);
      expect(result.stdout).not.toContain('Outside changed lines');
    });

    it('counts the readers a changed constant brings in as a baseline question', () => {
      listPageOnBase();
      editListPage(['PAGE_SIZE = 50', 'PAGE_SIZE = 25']);
      strykerWrites(listPageReport(mutant('Survived', 5, 7), mutant('Survived', 35)));

      expect(mutate().stdout).toContain(`Changed lines, must be killed: 1 SURVIVED

SURVIVED ui/src/app/pages/list.ts:5:7 PAGE_SIZE: BooleanLiteral → false

Outside changed lines, a baseline question: 1 SURVIVED

SURVIVED ui/src/app/pages/list.ts:35:1 hasMore: BooleanLiteral → false
`);
    });

    it('counts only the changed lines of a file widened by its class header', () => {
      listPageOnBase();
      editListPage(
        ['export class ListPage {', 'export class ListPage extends Base {'],
        ['this.rows.set([]);', "this.rows.set([{ id: '1' }]);"],
      );
      strykerWrites(listPageReport(mutant('Survived', 35), mutant('Survived', 39)));

      expect(mutate().stdout).toContain(`Changed lines, must be killed: 1 SURVIVED

SURVIVED ui/src/app/pages/list.ts:39:1 reset: BooleanLiteral → false

Outside changed lines, a baseline question: 1 SURVIVED

SURVIVED ui/src/app/pages/list.ts:35:1 hasMore: BooleanLiteral → false
`);
    });

    it('counts the lines a rename edited as changed lines', () => {
      listPageOnBase();
      git('mv', LIST_PAGE_PATH, 'ui/src/app/pages/rows.ts');
      write('ui/src/app/pages/rows.ts', edited(LIST_PAGE, ['slice(0,', 'slice(1,']));
      strykerWrites(
        reportOf({ 'src/app/pages/rows.ts': [mutant('Survived', 43), mutant('Survived', 44)] }),
      );

      expect(mutate().stdout).toBe(`Mutating: ui/src/app/pages/rows.ts (whole file: renamed file)

Changed lines, must be killed: 1 SURVIVED

SURVIVED ui/src/app/pages/rows.ts:44:1 label: BooleanLiteral → false

Outside changed lines, a baseline question: 1 SURVIVED

SURVIVED ui/src/app/pages/rows.ts:43:1 label: BooleanLiteral → false

HTML report: ui/reports/mutation/mutation.html
`);
    });
  });

  describe('with --only', () => {
    beforeEach(() => {
      write('ui/src/app/core/api.ts', 'export const answer = 43;\n');
      write('ui/src/app/core/session.ts', 'export const session = 1;\n');
    });

    it('mutates only the changed sources it names, keeping their changed lines', () => {
      strykerWrites(reportOf({ 'src/app/core/api.ts': [mutant('Survived', 1, 8)] }));

      const result = mutate('--only', 'src/app/core/api.ts');

      expect(mutatePatterns()).toBe('src/app/core/api.ts:1-1');
      expect(result.stdout).toBe(`Mutating: ui/src/app/core/api.ts (answer)

Changed lines, must be killed: 1 SURVIVED

SURVIVED ui/src/app/core/api.ts:1:8 answer: BooleanLiteral → false

HTML report: ui/reports/mutation/mutation.html
`);
    });

    it('refuses a source the diff left with nothing to mutate', () => {
      expect(mutate('--only', 'src/app/core/retired.ts')).toEqual({
        status: 2,
        stdout: '',
        stderr:
          '--only names ui/src/app/core/retired.ts, which has nothing to mutate against origin/main.\n',
      });
      expect(existsSync(invocation())).toBe(false);
    });
  });

  describe('with --every-killer', () => {
    beforeEach(() => write('ui/src/app/core/api.ts', 'export const answer = 43;\n'));

    it('has Stryker run every test that reaches a mutant, not stop at the first failure', () => {
      mutate('--every-killer');

      expect(JSON.parse(readFileSync(invocation(), 'utf8')).args).toContain('--disableBail');
    });

    it('lets Stryker stop at the first failure without it', () => {
      mutate();

      expect(JSON.parse(readFileSync(invocation(), 'utf8')).args).not.toContain('--disableBail');
    });
  });

  describe('with --survivors', () => {
    const API = 'export const answer = 43 > limit ? 1 : 2;\n';
    const lastReport = () => join(root, 'ui/reports/mutation/mutation.json');
    const spanning = (found: Mutant, endColumn: number): Mutant => ({
      ...found,
      location: { ...found.location, end: { line: found.location.start.line, column: endColumn } },
    });
    const lastRun = (source: string, ...mutants: Mutant[]) =>
      write(
        'ui/reports/mutation/mutation.json',
        JSON.stringify({ files: { 'src/app/core/api.ts': { source, mutants } } }),
      );

    beforeEach(() => write('ui/src/app/core/api.ts', API));

    it('runs again exactly the mutants the last run did not plainly kill, and reports only those', () => {
      lastRun(
        API,
        spanning(mutant('Killed', 1, 1), 5),
        spanning({ ...mutant('Survived', 1, 22), coveredBy: ['0'] }, 34),
        spanning({ ...mutant('NoCoverage', 1, 37), replacement: '3' }, 38),
        spanning({ ...mutant('Killed', 1, 40), killedBy: [] }, 41),
      );
      strykerWrites(
        reportOf(
          {
            'src/app/core/api.ts': [
              spanning(mutant('Killed', 1, 22), 34),
              spanning(mutant('Killed', 1, 26), 31),
              spanning({ ...mutant('Survived', 1, 37), replacement: '3' }, 38),
              spanning({ ...mutant('Killed', 1, 40), killedBy: [] }, 41),
            ],
          },
          [{ id: '0', name: 'Answer > compares with the limit' }],
        ),
      );

      const result = mutate('--survivors');

      expect(mutatePatterns()).toBe(
        'src/app/core/api.ts:1:21-1:33,src/app/core/api.ts:1:36-1:37,src/app/core/api.ts:1:39-1:40',
      );
      expect(readFileSync(join(root, 'ui/reports/mutation/report.txt'), 'utf8')).toBe(
        result.stdout,
      );
      expect(result).toEqual({
        status: 0,
        stdout: `Mutating: ui/src/app/core/api.ts (3 not killed in the last run)

Not killed in the last run, run again: 2 KILLED, 1 SURVIVED

KILLED ui/src/app/core/api.ts:1:22 answer: BooleanLiteral → false (killed by Answer > compares with the limit)
SURVIVED ui/src/app/core/api.ts:1:37 answer: BooleanLiteral → 3
KILLED ui/src/app/core/api.ts:1:40 answer: BooleanLiteral → false (no test failed on it)

HTML report: ui/reports/mutation/mutation.html
`,
        stderr: '',
      });
    });

    it('fails when Stryker did not run every mutant it was asked to run again', () => {
      lastRun(
        API,
        spanning(mutant('Survived', 1, 22), 34),
        spanning({ ...mutant('NoCoverage', 1, 37), replacement: '3' }, 38),
      );
      strykerWrites(reportOf({ 'src/app/core/api.ts': [spanning(mutant('Killed', 1, 22), 34)] }));

      const result = mutate('--survivors');

      expect(result.status).toBe(1);
      expect(result.stderr).toBe(
        'Stryker ran 1 of the 2 mutants the last run left. Full log: ui/reports/mutation/stryker.log\n',
      );
      expect(readFileSync(join(root, 'ui/reports/mutation/report.txt'), 'utf8')).toBe(
        result.stdout + result.stderr,
      );
    });

    it('says so when the last run left nothing unkilled', () => {
      lastRun(API, mutant('Killed'), mutant('Ignored'));

      write('ui/reports/mutation/report.txt', 'an earlier run\n');

      expect(mutate('--survivors')).toEqual({
        status: 0,
        stdout: 'The last run left no mutant unkilled: nothing to run again.\n',
        stderr: '',
      });
      expect(existsSync(join(root, 'ui/reports/mutation/report.txt'))).toBe(false);
      expect(existsSync(invocation())).toBe(false);
    });

    it('finds a mutant again where an edit elsewhere in its source moved it', () => {
      lastRun(API, spanning({ ...mutant('Survived', 1, 22), coveredBy: ['0'] }, 34));
      write('ui/src/app/core/api.ts', `import { limit } from './limit';\n${API}`);
      strykerWrites(
        reportOf({ 'src/app/core/api.ts': [spanning(mutant('Killed', 2, 22), 34)] }, [
          { id: '0', name: 'Answer > compares with the limit' },
        ]),
      );

      const result = mutate('--survivors');

      expect(mutatePatterns()).toBe('src/app/core/api.ts:2:21-2:33');
      expect(result.status).toBe(0);
      expect(result.stdout).toContain(
        'KILLED ui/src/app/core/api.ts:2:22 answer: BooleanLiteral → false (killed by Answer > compares with the limit)',
      );
    });

    it('tells a moved mutant from the same code elsewhere by what surrounds it', () => {
      const twins = 'export const a = x ? 1 : 2;\nexport const b = y ? 1 : 2;\n';
      lastRun(twins, spanning(mutant('Survived', 2, 22), 23));
      write('ui/src/app/core/api.ts', `export const z = 0;\n${twins}`);
      strykerWrites(reportOf({ 'src/app/core/api.ts': [spanning(mutant('Killed', 3, 22), 23)] }));

      mutate('--survivors');

      expect(mutatePatterns()).toBe('src/app/core/api.ts:3:21-3:22');
    });

    it('refuses when a changed source no longer holds the code a mutant was planted in', () => {
      lastRun(API, spanning(mutant('Survived', 1, 22), 34), mutant('Survived'));
      write('ui/src/app/core/api.ts', 'export const answer = 44 > limit ? 1 : 2;\n');

      expect(mutate('--survivors')).toEqual({
        status: 2,
        stdout: '',
        stderr:
          'ui/src/app/core/api.ts changed since the last run, and 2 of the mutants it left are no longer in it: run the full pnpm mutate command again.\n',
      });
      expect(existsSync(invocation())).toBe(false);
    });

    it('refuses when a source the last run mutated is gone', () => {
      lastRun(API, spanning(mutant('Survived', 1, 22), 34));
      rmSync(join(root, 'ui/src/app/core/api.ts'));

      expect(mutate('--survivors')).toEqual({
        status: 2,
        stdout: '',
        stderr:
          'ui/src/app/core/api.ts changed since the last run, and 1 of the mutants it left are no longer in it: run the full pnpm mutate command again.\n',
      });
    });

    it('refuses when there was no earlier run', () => {
      rmSync(lastReport(), { force: true });

      expect(mutate('--survivors')).toEqual({
        status: 2,
        stdout: '',
        stderr:
          'No earlier run to take survivors from at ui/reports/mutation/mutation.json: run pnpm mutate first.\n',
      });
    });
  });

  describe('with another run in the checkout', () => {
    const lockFile = () => join(root, 'ui/reports/mutation/run.lock');
    const holdLock = (pid: number) => write('ui/reports/mutation/run.lock', `${pid}\n`);

    beforeEach(() => write('ui/src/app/core/api.ts', 'export const answer = 43;\n'));

    it('refuses while a running process holds the lock, and leaves its lock alone', () => {
      holdLock(process.pid);

      const result = mutate();

      expect(result).toEqual({
        status: 2,
        stdout: '',
        stderr: `Another pnpm mutate run (pid ${process.pid}) is using this checkout. Two runs overwrite each other’s build and report: run again when it finishes.\n`,
      });
      expect(existsSync(invocation())).toBe(false);
      expect(readFileSync(lockFile(), 'utf8')).toBe(`${process.pid}\n`);
    });

    it('takes over a lock whose process has exited, and releases it after the run', () => {
      const exited = spawnSync(process.execPath, ['-e', '']).pid!;
      holdLock(exited);

      const result = mutate();

      expect(result.status).toBe(0);
      expect(result.stdout).toContain('Mutating: ui/src/app/core/api.ts (answer)');
      expect(existsSync(invocation())).toBe(true);
      expect(existsSync(lockFile())).toBe(false);
    });

    it('takes over a lock that names no process', () => {
      write('ui/reports/mutation/run.lock', 'garbage\n');

      expect(mutate().status).toBe(0);
      expect(existsSync(lockFile())).toBe(false);
    });

    it('releases the lock when Stryker fails', () => {
      stryker({ output: 'boom\n', exitCode: 1 });

      expect(mutate().status).toBe(1);
      expect(existsSync(lockFile())).toBe(false);
    });

    it('holds the lock while Stryker runs', () => {
      write(
        'ui/node_modules/.bin/stryker',
        `#!/usr/bin/env node
const { readFileSync, writeFileSync } = require('node:fs');
writeFileSync(${JSON.stringify(invocation())}, readFileSync('reports/mutation/run.lock', 'utf8'));
process.exitCode = 1;
`,
      );
      chmodSync(join(root, 'ui/node_modules/.bin/stryker'), 0o755);

      mutate();

      expect(readFileSync(invocation(), 'utf8')).toMatch(/^\d+\n$/);
      expect(readFileSync(invocation(), 'utf8')).not.toBe(`${process.pid}\n`);
    });
  });

  describe('when the run goes wrong', () => {
    beforeEach(() => write('ui/src/app/core/api.ts', 'export const answer = 43;\n'));

    it('fails with the Stryker log from its first error, long lines cut short', () => {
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
        stdout: `Mutating: ui/src/app/core/api.ts (answer)

Stryker's initial test run failed: LoginPage signs in. Running it once more, since a busy machine can fail a slow spec. First log: ui/reports/mutation/stryker.first-attempt.log

`,
        stderr: `Stryker failed. Full log: ui/reports/mutation/stryker.log
09:26:03 (90287) ERROR DryRunExecutor One or more tests failed in the initial test run:
\tLoginPage signs in
<button class="${'x'.repeat(285)}…
${failure.slice(3, 30).join('\n')}
`,
      });
    });

    describe('in Stryker’s initial test run', () => {
      const failedInitialRun = [
        '09:26:03 (90287) ERROR DryRunExecutor One or more tests failed in the initial test run:',
        '\tLogsPage > live tail > keeps 500 records',
        '\t\tTest timed out in 5000ms.',
        '\tSettingsPage > lists channels',
        '\t\tTest timed out in 5000ms.',
        '09:26:03 (90287) ERROR Stryker There were failed tests in the initial test run.',
        '',
      ].join('\n');

      it('runs Stryker once more, naming the tests that failed and keeping the first log', () => {
        stryker({
          firstAttempt: { output: failedInitialRun, exitCode: 1 },
          report: reportOf({ 'src/app/core/api.ts': [mutant('Killed')] }),
        });

        const result = mutate();

        expect(result.status).toBe(0);
        expect(result.stdout).toBe(`Mutating: ui/src/app/core/api.ts (answer)

Stryker's initial test run failed: LogsPage > live tail > keeps 500 records; SettingsPage > lists channels. Running it once more, since a busy machine can fail a slow spec. First log: ui/reports/mutation/stryker.first-attempt.log

Changed lines, must be killed: 1 KILLED

KILLED ui/src/app/core/api.ts:1:1 answer: BooleanLiteral → false (killed by 0)

HTML report: ui/reports/mutation/mutation.html
`);
        expect(readFileSync(attempts(), 'utf8')).toBe('2');
        expect(
          readFileSync(join(root, 'ui/reports/mutation/stryker.first-attempt.log'), 'utf8'),
        ).toContain(failedInitialRun);
      });

      it('fails as before when the second attempt fails too', () => {
        stryker({ output: failedInitialRun, exitCode: 1 });

        const result = mutate();

        expect(result.status).toBe(1);
        expect(result.stdout).toContain('Running it once more');
        expect(result.stderr).toMatch(
          /^Stryker failed\. Full log: ui\/reports\/mutation\/stryker\.log\n/,
        );
        expect(readFileSync(attempts(), 'utf8')).toBe('2');
      });

      it('runs Stryker once more when the initial test run timed out', () => {
        stryker({
          firstAttempt: {
            output: '09:31:00 (1) ERROR DryRunExecutor Initial test run timed out!\n',
            exitCode: 1,
          },
          report: reportOf({ 'src/app/core/api.ts': [mutant('Killed')] }),
        });

        const result = mutate();

        expect(result.status).toBe(0);
        expect(result.stdout).toContain("Stryker's initial test run failed. Running it once more");
      });

      it('does not retry a failure outside the initial test run', () => {
        stryker({ output: '09:26:03 (1) ERROR Stryker Could not build\n', exitCode: 1 });

        expect(mutate().status).toBe(1);
        expect(readFileSync(attempts(), 'utf8')).toBe('1');
      });
    });

    it('fails with the end of the Stryker log when it holds no error line', () => {
      const lines = Array.from({ length: 45 }, (_, index) => `log line ${index + 1}`);
      stryker({ output: `${lines.join('\n')}\n`, exitCode: 1 });

      const result = mutate();

      expect(result).toEqual({
        status: 1,
        stdout: 'Mutating: ui/src/app/core/api.ts (answer)\n\n',
        stderr: `Stryker failed. Full log: ui/reports/mutation/stryker.log\n${lines.slice(15).join('\n')}\n`,
      });
      expect(readFileSync(join(root, 'ui/reports/mutation/stryker.log'), 'utf8')).toContain(
        `${lines.join('\n')}\n`,
      );
    });

    it('says why when Stryker cannot be started', () => {
      rmSync(join(root, 'ui/node_modules'), { recursive: true });

      const result = mutate();

      expect(result.status).toBe(1);
      expect(result.stderr).toMatch(
        /^Stryker failed\. Full log: ui\/reports\/mutation\/stryker\.log\nError: spawnSync .*node_modules\/\.bin\/stryker ENOENT\n$/,
      );
    });

    it('fails when Stryker writes no report, instead of replaying an earlier one', () => {
      write(
        'ui/reports/mutation/mutation.json',
        reportOf({ 'src/app/core/api.ts': [mutant('Killed')] }),
      );
      stryker({});

      const result = mutate();

      expect(result).toEqual({
        status: 1,
        stdout: 'Mutating: ui/src/app/core/api.ts (answer)\n\n',
        stderr: 'Stryker wrote no report. Full log: ui/reports/mutation/stryker.log\n',
      });
    });

    it('fails when Stryker matches fewer sources than are in scope', () => {
      write('ui/src/app/pages/[id]/detail.ts');
      stryker({
        report: reportOf({ 'src/app/core/api.ts': [mutant('Killed')] }),
        sourcesFound: 1,
      });

      const result = mutate();

      expect(result).toEqual({
        status: 1,
        stdout:
          'Mutating: ui/src/app/core/api.ts (answer), ui/src/app/pages/[id]/detail.ts (whole file: new file)\n\n',
        stderr:
          'Stryker matched 1 of the 2 sources in scope. Full log: ui/reports/mutation/stryker.log\n',
      });
    });

    it('fails when Stryker mutated outside the scope it was given', () => {
      stryker({
        report: reportOf({ 'src/app/core/api.ts': [mutant('Killed'), mutant('Survived', 7)] }),
      });

      const result = mutate();

      expect(result).toEqual({
        status: 1,
        stdout: 'Mutating: ui/src/app/core/api.ts (answer)\n\n',
        stderr:
          'Stryker mutated ui/src/app/core/api.ts:7, outside the scope it was given. Full log: ui/reports/mutation/stryker.log\n',
      });
    });
  });

  it('ships a Stryker config that mutates nothing when run bare', () => {
    expect(JSON.parse(readFileSync(STRYKER_CONFIG, 'utf8')).mutate).toEqual([]);
  });
});
