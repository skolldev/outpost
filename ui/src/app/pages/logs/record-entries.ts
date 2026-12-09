import { LogRecord } from '../../core/models';
import { isFilterable, isFilterableKey, isSdkKey } from './attribute-filters';

export interface DetailEntry {
  key: string;
  text: string;
  filterable: boolean;
  excludable?: boolean;
  note?: string;
}

export function detailEntries(record: LogRecord): DetailEntry[] {
  const fields: DetailEntry[] = [
    { key: 'trace_id', text: record.trace_id, filterable: true },
    { key: 'span_id', text: record.span_id, filterable: false },
    { key: 'release', text: record.release, filterable: true },
    {
      key: 'severity_number',
      text: record.severity_number === null ? null : String(record.severity_number),
      filterable: false,
      note: 'OpenTelemetry, 1–24',
    },
  ].filter((entry): entry is DetailEntry => entry.text !== null);
  const repeatedFields: Record<string, string | null> = {
    'sentry.release': record.release,
    'sentry.environment': record.environment,
  };
  const attributes = Object.entries(record.attributes)
    .filter(
      ([key, value]) => !(Object.hasOwn(repeatedFields, key) && value === repeatedFields[key]),
    )
    .map(([key, value]) => {
      const filterable = isFilterable(value) && isFilterableKey(key);
      return {
        key,
        text: typeof value === 'object' ? JSON.stringify(value) : String(value),
        filterable,
        excludable: filterable,
      };
    });
  return [
    ...fields,
    ...attributes.filter((entry) => !isSdkKey(entry.key)),
    ...attributes.filter((entry) => isSdkKey(entry.key)),
  ];
}

export function filterableEntries(record: LogRecord): DetailEntry[] {
  return detailEntries(record).filter((entry) => entry.filterable);
}
