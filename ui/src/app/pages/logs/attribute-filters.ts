import { LogRecord } from '../../core/models';

export interface FieldFilter {
  key: string;
  value: string;
  excluded?: boolean;
}

const RECORD_FIELDS = {
  trace_id: (record) => record.trace_id,
  release: (record) => record.release,
} satisfies Record<string, (record: LogRecord) => unknown>;

export type RecordField = keyof typeof RECORD_FIELDS;

const SDK_ALIASES_OF_RECORD_FIELDS = new Set([
  'sentry.environment',
  'sentry.release',
  'sentry.trace.parent_span_id',
]);

const SDK_PREFIX = 'sentry.';

const MAX_VALUE_SUGGESTIONS = 50;

export function isRecordField(key: string): key is RecordField {
  return Object.hasOwn(RECORD_FIELDS, key);
}

export function isSdkKey(key: string): boolean {
  return key.startsWith(SDK_PREFIX);
}

export function isFilterableKey(key: string): boolean {
  return key.length > 0 && !key.includes('=');
}

export function isFilterable(value: unknown): value is string | number | boolean {
  return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean';
}

export function parseAttr(raw: readonly string[]): FieldFilter[] {
  const byKey = new Map<string, string>();
  for (const entry of raw) {
    const eq = entry.indexOf('=');
    if (eq <= 0) continue;
    const key = entry.slice(0, eq);
    byKey.delete(key);
    byKey.set(key, entry.slice(eq + 1));
  }
  return [...byKey].map(([key, value]) => ({ key, value }));
}

export function parseAttrNot(raw: readonly string[]): FieldFilter[] {
  const filters: FieldFilter[] = [];
  for (const entry of raw) {
    const eq = entry.indexOf('=');
    if (eq <= 0) continue;
    const filter = { key: entry.slice(0, eq), value: entry.slice(eq + 1), excluded: true };
    if (!filters.some((other) => sameFilter(other, filter))) filters.push(filter);
  }
  return filters;
}

export function formatAttr(filters: readonly FieldFilter[]): string[] {
  return filters.map(({ key, value }) => `${key}=${value}`);
}

export function equalityWinsPerKey(
  equal: readonly FieldFilter[],
  excluded: readonly FieldFilter[],
): FieldFilter[] {
  const pinned = new Set(equal.map((filter) => filter.key));
  return [...equal, ...excluded.filter((filter) => !pinned.has(filter.key))];
}

export function splitByExclusion(filters: readonly FieldFilter[]): {
  equal: FieldFilter[];
  excluded: FieldFilter[];
} {
  return {
    equal: filters.filter((filter) => !filter.excluded),
    excluded: filters.filter((filter) => filter.excluded),
  };
}

export function withFilter(filters: readonly FieldFilter[], added: FieldFilter): FieldFilter[] {
  const excluded = added.excluded === true;
  const kept = filters.filter(
    (filter) => filter.key !== added.key || (excluded && filter.excluded === true),
  );
  return kept.some((filter) => sameFilter(filter, added)) ? kept : [...kept, added];
}

function sameFilter(a: FieldFilter, b: FieldFilter): boolean {
  return a.key === b.key && a.value === b.value;
}

export function keySuggestions(records: readonly LogRecord[]): string[] {
  const counts = new Map<string, number>();
  for (const record of records) {
    for (const [key, value] of Object.entries(record.attributes)) {
      if (SDK_ALIASES_OF_RECORD_FIELDS.has(key) || !isFilterable(value)) continue;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  const keys = byFrequency(counts);
  return [
    ...Object.keys(RECORD_FIELDS),
    ...keys.filter((key) => !isSdkKey(key)),
    ...keys.filter(isSdkKey),
  ];
}

export function valueSuggestions(records: readonly LogRecord[], key: string): string[] {
  if (!key) return [];
  const read = isRecordField(key)
    ? RECORD_FIELDS[key]
    : (record: LogRecord) => record.attributes[key];
  const counts = new Map<string, number>();
  for (const record of records) {
    const value = read(record);
    if (!isFilterable(value)) continue;
    const text = String(value);
    counts.set(text, (counts.get(text) ?? 0) + 1);
  }
  return byFrequency(counts).slice(0, MAX_VALUE_SUGGESTIONS);
}

function byFrequency(counts: Map<string, number>): string[] {
  return [...counts.keys()].sort((a, b) => counts.get(b)! - counts.get(a)! || a.localeCompare(b));
}

export function suggestionsMatching(suggestions: readonly string[], typed: string): string[] {
  const needle = typed.trim().toLowerCase();
  return suggestions.filter((suggestion) => suggestion.toLowerCase().includes(needle));
}
