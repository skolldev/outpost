import { execFileSync } from 'node:child_process';

import type { PullRequest } from './release.ts';

export function openPullRequest(root: string, pr: PullRequest): string {
  return execFileSync(
    'gh',
    [
      'pr',
      'create',
      '--base',
      'main',
      '--head',
      pr.branch,
      '--title',
      pr.title,
      '--body-file',
      '-',
    ],
    { cwd: root, encoding: 'utf8', input: pr.body, stdio: ['pipe', 'pipe', 'inherit'] },
  ).trim();
}
