import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { checkTokens, type SourceFile } from './check.ts';

const UI = fileURLToPath(new URL('../../../', import.meta.url));

function read(directory: string): SourceFile[] {
  return execFileSync(
    'git',
    ['ls-files', '--cached', '--others', '--exclude-standard', directory],
    {
      cwd: UI,
      encoding: 'utf8',
    },
  )
    .split('\n')
    .filter((file) => /\.(?:ts|html|css)$/.test(file))
    .map((path) => ({ path, source: readFileSync(join(UI, path), 'utf8') }));
}

const problems = checkTokens(read('src'), read('libs'));
for (const problem of problems) console.error(problem);
if (problems.length) {
  console.error(
    `\n${problems.length} CSS custom property problem(s). Tokens live in src/styles.css.`,
  );
  process.exitCode = 1;
}
