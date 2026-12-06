import { CHANGE_TYPES, type ChangeType, isChangeType } from './config.ts';
import { CliError } from './errors.ts';

export interface ChangeEntry {
  kind: 'change';
  type: ChangeType;
  summary: string;
}
interface EmptyEntry {
  kind: 'empty';
}
export type Entry = ChangeEntry | EmptyEntry;

export class EntryError extends CliError {}

const FRONTMATTER = /^---[ \t]*\n((?:.*\n)*?)---[ \t]*(?:\n|$)([\s\S]*)$/;

const SENTENCE_BREAK = /[.!?]\s+(?=\p{Lu})/u;
const MAX_SENTENCES = 2;
const RELEASE_NOTE_SHAPE =
  'A release note is one sentence, plus at most one more for what the user must know or do (CODING_STANDARDS.md).';

export function validateSummary(summary: string): string | undefined {
  const trimmed = summary.trim();
  if (trimmed === '') return 'Summary must not be empty.';
  if (/[\r\n]/.test(trimmed)) return 'Summary must be a single line.';
  if (trimmed.includes(';')) {
    return `Summary joins clauses with a semicolon. ${RELEASE_NOTE_SHAPE}`;
  }
  const sentences = trimmed.split(SENTENCE_BREAK).length;
  if (sentences > MAX_SENTENCES) return `Summary has ${sentences} sentences. ${RELEASE_NOTE_SHAPE}`;
  return undefined;
}

const JOINED_CHANGES = /,\s+and\s/;

export function summaryWarning(summary: string): string | undefined {
  if (!JOINED_CHANGES.test(summary)) return undefined;
  return 'The summary joins clauses with ", and". If it announces two changes, add one entry per change (CODING_STANDARDS.md).';
}

export function parseType(value: string): ChangeType {
  const type = value
    .trim()
    .replace(/^['"]|['"]$/g, '')
    .toLowerCase();
  if (!isChangeType(type)) {
    throw new EntryError(`Unknown type "${value}". Expected one of: ${CHANGE_TYPES.join(', ')}.`);
  }
  return type;
}

export function parseEntry(text: string): Entry {
  const match = FRONTMATTER.exec(text.replace(/\r\n/g, '\n'));
  if (!match) throw new EntryError('Missing frontmatter block (--- ... ---).');

  const fields = parseFrontmatter(match[1] ?? '');
  const summary = (match[2] ?? '').trim();

  if (fields.size === 0 && summary === '') return { kind: 'empty' };

  const type = fields.get('type');
  if (type === undefined) throw new EntryError('Missing "type" field.');

  const summaryError = validateSummary(summary);
  if (summaryError) throw new EntryError(summaryError);

  return { kind: 'change', type: parseType(type), summary };
}

export function serializeEntry(entry: Entry): string {
  if (entry.kind === 'empty') return '---\n---\n';
  return `---\ntype: ${entry.type}\n---\n\n${entry.summary.trim()}\n`;
}

function parseFrontmatter(block: string): Map<string, string> {
  const fields = new Map<string, string>();
  for (const line of block.split('\n')) {
    if (line.trim() === '') continue;
    const field = /^(\w+):(.*)$/.exec(line);
    if (!field) throw new EntryError(`Cannot parse frontmatter line "${line}".`);
    const [, key = '', value = ''] = field;
    if (key !== 'type') throw new EntryError(`Unknown frontmatter field "${key}".`);
    fields.set(key, value.trim());
  }
  return fields;
}
