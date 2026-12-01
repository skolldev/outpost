import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { type ChangelogItem, latestVersion, mergeIntoChangelog } from './changelog.ts';
import { CHANGELOG_PATH, ENTRY_DIR } from './config.ts';
import { CliError } from './errors.ts';
import { formatMarkdown } from './format.ts';
import { addedTimestamps } from './git.ts';
import { readPending, sortByAdded } from './pending.ts';
import { BUILD_FILE, compareVersions, currentVersion, nextVersion } from './version.ts';

export interface GenerateOptions {
  date: string;
  dryRun: boolean;
  version?: string;
  isPublished: (version: string) => boolean;
}

export interface GenerateResult {
  changelog?: { path: string; content: string };
  version?: string;
  folded?: string;
  consumed: string[];
}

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
  let version: string | undefined;
  let folded: string | undefined;
  if (items.length > 0) {
    const file = join(root, CHANGELOG_PATH);
    const existing = existsSync(file) ? readFileSync(file, 'utf8') : '';
    const current = currentVersion(root);
    const latest = latestVersion(existing);
    const published = options.isPublished(current);
    const unpublished = latest === current && !published ? current : undefined;
    version =
      options.version ??
      nextVersion(
        current,
        items.map((item) => item.type),
      );
    checkNewer(version, current, { published, hasSection: latest === current });
    folded = unpublished;
    changelog = {
      path: CHANGELOG_PATH,
      content: await formatMarkdown(
        mergeIntoChangelog(existing, { version, date: options.date }, items, unpublished),
        file,
      ),
    };
  }

  if (!options.dryRun) {
    if (changelog) writeFileSync(join(root, changelog.path), changelog.content);
    for (const { path } of entries) unlinkSync(path);
  }

  return {
    changelog,
    version,
    folded,
    consumed: entries.map(({ name }) => `${ENTRY_DIR}/${name}`),
  };
}

function checkNewer(
  version: string,
  current: string,
  { published, hasSection }: { published: boolean; hasSection: boolean },
): void {
  const order = compareVersions(version, current);
  if (order > 0 || (order === 0 && !published && !hasSection)) return;
  const reason =
    order < 0 ? '' : published ? ', which is already published' : ', whose release never published';
  throw new CliError(
    `Version ${version} must be newer than ${current}, the version in ${BUILD_FILE}${reason}.`,
  );
}

export function today(now: Date = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}
