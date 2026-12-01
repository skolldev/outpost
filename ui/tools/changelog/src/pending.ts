import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { ENTRY_DIR, ENTRY_DIR_README } from './config.ts';
import { type Entry, EntryError, parseEntry } from './entry.ts';

export type PendingEntry = { name: string; path: string; entry: Entry };

export const isEntryFile = (name: string): boolean =>
  name.endsWith('.md') && name !== ENTRY_DIR_README;

export function readPending(root: string): { entries: PendingEntry[]; errors: string[] } {
  const dir = join(root, ENTRY_DIR);
  const entries: PendingEntry[] = [];
  const errors: string[] = [];
  if (!existsSync(dir)) return { entries, errors };

  for (const name of readdirSync(dir).filter(isEntryFile).sort()) {
    const path = join(dir, name);
    try {
      entries.push({ name, path, entry: parseEntry(readFileSync(path, 'utf8')) });
    } catch (error) {
      if (!(error instanceof EntryError)) throw error;
      errors.push(`${ENTRY_DIR}/${name}: ${error.message}`);
    }
  }
  return { entries, errors };
}

/** Oldest-committed first; entries not committed yet go last, by name. */
export function sortByAdded(
  entries: readonly PendingEntry[],
  timestamps: ReadonlyMap<string, number>,
): PendingEntry[] {
  return [...entries].sort((a, b) => {
    const ta = timestamps.get(a.name) ?? Number.POSITIVE_INFINITY;
    const tb = timestamps.get(b.name) ?? Number.POSITIVE_INFINITY;
    return ta === tb ? a.name.localeCompare(b.name) : ta - tb;
  });
}
