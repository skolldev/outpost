import { TraceError } from '../../core/models';
import { WaterfallRow } from './trace-waterfall';

export type SpanDataLink =
  | { kind: 'release'; projectId: number; version: string }
  | { kind: 'transaction'; name: string }
  | { kind: 'event'; issueId: number; eventId: string };

export interface SpanDataEntry {
  key: string;
  value: string;
  epochMs: number | null;
  link: SpanDataLink | null;
}

export function spanData(row: WaterfallRow, errors: readonly TraceError[]): SpanDataEntry[] {
  const raw = (row.span?.data ?? row.transaction?.data ?? {}) as Record<string, unknown>;
  const flat: Record<string, unknown> = { ...raw };
  if (raw['data'] && typeof raw['data'] === 'object' && !Array.isArray(raw['data'])) {
    delete flat['data'];
    Object.assign(flat, raw['data']);
  }
  return Object.entries(flat)
    .filter(([key, value]) => !HIDDEN_KEYS.has(key) && value !== null && typeof value !== 'object')
    .map(([key, value]) => {
      const text = String(value);
      const epoch = EPOCH_KEYS.has(key) ? epochMs(value) : null;
      return {
        key,
        value: text,
        epochMs: epoch,
        link: epoch === null ? link(key, text, row, errors) : null,
      };
    });
}

function link(
  key: string,
  value: string,
  row: WaterfallRow,
  errors: readonly TraceError[],
): SpanDataLink | null {
  switch (key) {
    case 'release':
      return { kind: 'release', projectId: row.projectId, version: value };
    case 'transaction':
      return { kind: 'transaction', name: value };
    case 'event_id': {
      const error = errors.find((candidate) => sameEventId(candidate.id, value));
      return error ? { kind: 'event', issueId: error.issue_id, eventId: error.id } : null;
    }
    default:
      return null;
  }
}

function epochMs(value: unknown): number | null {
  const n = Number(value);
  if (n >= EPOCH_SECONDS_FROM && n < EPOCH_MILLIS_FROM) return n * 1000;
  if (n >= EPOCH_MILLIS_FROM && n < EPOCH_MILLIS_UNTIL) return n;
  return null;
}

function sameEventId(a: string, b: string): boolean {
  const normalize = (id: string) => id.replaceAll('-', '').toLowerCase();
  return normalize(a) === normalize(b);
}

const EPOCH_KEYS = new Set<string>(['timestamp', 'start_timestamp']);
const EPOCH_SECONDS_FROM = 1e9;
const EPOCH_MILLIS_FROM = 1e11;
const EPOCH_MILLIS_UNTIL = 1e14;
const HIDDEN_KEYS = new Set<string>([
  'spans',
  'sentry.op',
  'sentry.origin',
  'network.protocol.name',
  'http.request.fetch_start',
  'http.request.worker_start',
  'http.request.redirect_start',
  'http.request.redirect_end',
  'http.request.connect_start',
  'http.request.connection_end',
  'http.request.request_start',
  'http.request.response_start',
  'http.request.response_end',
  'http.request.domain_lookup_start',
  'http.request.domain_lookup_end',
  'http.request.secure_connection_start',
]);
