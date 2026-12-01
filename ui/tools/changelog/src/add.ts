import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { cancel, intro, isCancel, outro, select, text } from '@clack/prompts';

import { CHANGE_TYPE_LABELS, CHANGE_TYPES, ENTRY_DIR } from './config.ts';
import {
  type ChangeEntry,
  type Entry,
  parseType,
  serializeEntry,
  validateSummary,
} from './entry.ts';
import { CliError } from './errors.ts';
import { formatMarkdown } from './format.ts';
import { randomName } from './words.ts';

export type AddOptions = { type?: string; message?: string; empty: boolean };

/** Builds an entry from flags alone. Returns `undefined` when flags are missing and prompting is needed. */
export function entryFromFlags(options: AddOptions): Entry | undefined {
  if (options.empty) return { kind: 'empty' };

  const type = options.type !== undefined ? parseType(options.type) : undefined;
  const summaryError = options.message !== undefined ? validateSummary(options.message) : undefined;
  if (summaryError) throw new CliError(summaryError);

  if (type && options.message !== undefined) {
    return { kind: 'change', type, summary: options.message.trim() };
  }
  return undefined;
}

async function promptForEntry(options: AddOptions): Promise<ChangeEntry | undefined> {
  intro('New changelog entry');

  const type =
    options.type !== undefined
      ? parseType(options.type)
      : await select({
          message: 'What kind of change is it?',
          options: CHANGE_TYPES.map((value) => ({ value, label: CHANGE_TYPE_LABELS[value] })),
        });
  if (isCancel(type)) return cancelled();

  const summary =
    options.message ??
    (await text({
      message: 'Summary (one line, written for Outpost users)',
      placeholder: 'Failed uptime checks now show why they failed.',
      validate: (value) => validateSummary(value ?? ''),
    }));
  if (isCancel(summary)) return cancelled();

  return { kind: 'change', type, summary: summary.trim() };
}

/** Writes the entry under a fresh random name and returns its repo-relative path. */
export async function writeEntry(
  root: string,
  entry: Entry,
  random: () => number = Math.random,
): Promise<string> {
  const dir = join(root, ENTRY_DIR);
  mkdirSync(dir, { recursive: true });

  let name = `${randomName(random)}.md`;
  for (let attempt = 0; existsSync(join(dir, name)); attempt++) {
    if (attempt > 100) throw new CliError(`Could not find a free file name in ${ENTRY_DIR}/.`);
    name = `${randomName(random)}.md`;
  }

  const path = join(dir, name);
  writeFileSync(path, await formatMarkdown(serializeEntry(entry), path));
  return `${ENTRY_DIR}/${name}`;
}

export async function add(
  root: string,
  options: AddOptions,
  interactive: boolean,
): Promise<string | undefined> {
  const fromFlags = entryFromFlags(options);
  if (!fromFlags && !interactive) {
    throw new CliError(
      'Missing --type or --message, and no terminal to prompt in. Pass both flags.',
    );
  }

  const entry = fromFlags ?? (await promptForEntry(options));
  if (!entry) return undefined;

  const path = await writeEntry(root, entry);
  if (fromFlags) console.log(`Created ${path}`);
  else outro(`Created ${path}`);
  return path;
}

function cancelled(): undefined {
  cancel('No entry created.');
  return undefined;
}
