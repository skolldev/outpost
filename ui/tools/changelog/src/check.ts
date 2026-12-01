import { posix } from 'node:path';

import { CHANGELOG_PATH, ENTRY_DIR } from './config.ts';
import { CliError } from './errors.ts';
import { changesSince, type FileChange } from './git.ts';
import { isEntryFile, readPending } from './pending.ts';

/**
 * Fails unless the branch adds at least one entry, and every pending entry is valid.
 * A release branch (one that runs `generate`) adds none, so consuming entries or updating the changelog also counts.
 */
export function check(root: string, base: string): string[] {
  let changes: FileChange[];
  try {
    changes = changesSince(root, base, [ENTRY_DIR, CHANGELOG_PATH]);
  } catch (error) {
    throw new CliError(
      `Could not diff against "${base}": ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  const entries = (status: string) =>
    changes.filter(
      (change) => change.status === status && isEntryFile(posix.basename(change.path)),
    );
  const isRelease =
    entries('D').length > 0 || changes.some((change) => change.path === CHANGELOG_PATH);

  const problems = [...readPending(root).errors];
  if (entries('A').length === 0 && !isRelease) {
    problems.unshift(
      `No changelog entry added since ${base}. Run \`pnpm changelog\` in ui/ to add one, ` +
        'or `pnpm changelog add --empty` if this change needs none.',
    );
  }
  return problems;
}
