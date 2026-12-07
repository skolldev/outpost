import { posix } from 'node:path';

import { ENTRY_DIR } from './config.ts';
import { CliError } from './errors.ts';
import { changesSince, changesVersionLine, type FileChange } from './git.ts';
import { isEntryFile, readPending } from './pending.ts';
import { BUILD_FILE } from './version.ts';

export function check(root: string, base: string): string[] {
  let changes: FileChange[];
  let isRelease: boolean;
  try {
    changes = changesSince(root, base, [ENTRY_DIR]);
    isRelease = changesVersionLine(root, base, BUILD_FILE);
  } catch (error) {
    throw new CliError(
      `Could not diff against "${base}": ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  const entries = (status: string) =>
    changes.filter(
      (change) => change.status === status && isEntryFile(posix.basename(change.path)),
    );
  const problems = [...readPending(root).errors];
  if (isRelease) return problems;

  const deleted = entries('D').length;
  if (entries('A').length + entries('M').length > 0) return problems;
  problems.unshift(
    deleted > 0
      ? `${deleted} changelog ${deleted === 1 ? 'entry' : 'entries'} deleted since ${base}, but ` +
          `${BUILD_FILE} keeps its version, so this is not a release. Restore them ` +
          '(`pnpm changelog generate` deletes every entry; preview it with `--dry-run`), ' +
          'or add an entry with `pnpm changelog add` if deleting them is intended.'
      : `No changelog entry added since ${base}. Run \`pnpm changelog\` in ui/ to add one, ` +
          'or `pnpm changelog add --empty` if this change needs none.',
  );
  return problems;
}
