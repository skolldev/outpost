import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { format, resolveConfig } from 'prettier';

import { trackedFiles } from './files.ts';
import { scan, strip } from './scan.ts';

const UI = fileURLToPath(new URL('../../../', import.meta.url));

const HELP = `Usage: pnpm comments <command> [paths...]   (run from ui/, paths relative to ui/)

Commands:
  report [paths]   List every comment as path:start-end: text
  count [paths]    Comment lines per directory, most first
  strip <paths>    Delete every comment in the named files or directories, then Prettier them

Tool directives (eslint-disable, @ts-expect-error, prettier-ignore, /// <reference>) are not comments.
libs/ (vendored spartan Helm) and public/ are out of scope.
`;

async function main([command, ...paths]: string[]): Promise<void> {
  switch (command) {
    case 'report':
      for (const file of trackedFiles(UI, paths)) {
        for (const c of scan(file, read(file))) {
          console.log(`${file}:${c.startLine}-${c.endLine}: ${c.text.replace(/\s*\n\s*/g, ' ')}`);
        }
      }
      return;

    case 'count': {
      const byDir = new Map<string, number>();
      let total = 0;
      for (const file of trackedFiles(UI, paths)) {
        const lines = scan(file, read(file)).reduce((n, c) => n + c.endLine - c.startLine + 1, 0);
        if (!lines) continue;
        const dir = file.includes('/') ? file.slice(0, file.lastIndexOf('/')) : '.';
        byDir.set(dir, (byDir.get(dir) ?? 0) + lines);
        total += lines;
      }
      for (const [dir, n] of [...byDir].sort((a, b) => b[1] - a[1])) console.log(`${n}\t${dir}`);
      console.log(`${total}\ttotal`);
      return;
    }

    case 'strip': {
      if (!paths.length)
        throw new Error('Name what to strip: pnpm comments strip src/app/pages/logs');
      let files = 0;
      let removed = 0;
      for (const file of trackedFiles(UI, paths)) {
        const source = read(file);
        const comments = scan(file, source);
        if (!comments.length) continue;
        const path = join(UI, file);
        const config = (await resolveConfig(path)) ?? {};
        const stripped = await format(strip(source, comments), { ...config, filepath: path });
        removed += source.split('\n').length - stripped.split('\n').length;
        files++;
        writeFileSync(path, stripped);
      }
      console.log(`Stripped comments from ${files} files, ${removed} lines removed.`);
      return;
    }

    default:
      console.log(HELP);
      if (command && command !== 'help' && command !== '--help') process.exitCode = 1;
  }
}

function read(file: string): string {
  return readFileSync(join(UI, file), 'utf8');
}

await main(process.argv.slice(2));
