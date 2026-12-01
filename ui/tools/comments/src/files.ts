import { execFileSync } from 'node:child_process';

import { SUPPORTED } from './scan.ts';

const OUT_OF_SCOPE = /^(?:libs|public|node_modules)\//;

export function trackedFiles(root: string, paths: readonly string[]): string[] {
  const listed = execFileSync('git', ['ls-files', '--', ...(paths.length ? paths : ['.'])], {
    cwd: root,
    encoding: 'utf8',
  });
  return listed
    .split('\n')
    .filter((file) => file && SUPPORTED.test(file) && !OUT_OF_SCOPE.test(file));
}
