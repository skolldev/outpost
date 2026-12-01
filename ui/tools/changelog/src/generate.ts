import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { type ChangelogItem, mergeIntoChangelog } from './changelog.ts';
import { CHANGELOG_PATH, ENTRY_DIR } from './config.ts';
import { CliError } from './errors.ts';
import { formatMarkdown } from './format.ts';
import { addedTimestamps } from './git.ts';
import { readPending, sortByAdded } from './pending.ts';

export type GenerateOptions = { date: string; dryRun: boolean };

export type GenerateResult = {
  // Absent when only empty entries were pending: they are consumed without touching the changelog.
  changelog?: { path: string; content: string };
  consumed: string[];
};

export async function generate(root: string, options: GenerateOptions): Promise<GenerateResult> {
  const { entries, errors } = readPending(root);
  if (errors.length > 0) {
    throw new CliError(`Invalid changelog entries, nothing was written:\n${errors.join('\n')}`);
  }

  const sorted = sortByAdded(entries, addedTimestamps(root, ENTRY_DIR));
  const items: ChangelogItem[] = sorted.flatMap(({ entry }) =>
    entry.kind === 'change' ? [{ type: entry.type, summary: entry.summary }] : [],
  );

  let changelog: GenerateResult['changelog'];
  if (items.length > 0) {
    const file = join(root, CHANGELOG_PATH);
    const existing = existsSync(file) ? readFileSync(file, 'utf8') : '';
    changelog = {
      path: CHANGELOG_PATH,
      content: await formatMarkdown(mergeIntoChangelog(existing, options.date, items), file),
    };
  }

  if (!options.dryRun) {
    if (changelog) writeFileSync(join(root, changelog.path), changelog.content);
    for (const { path } of entries) unlinkSync(path);
  }

  return { changelog, consumed: entries.map(({ name }) => `${ENTRY_DIR}/${name}`) };
}

/** Today's date in local time, as `YYYY-MM-DD`. */
export function today(now: Date = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}
