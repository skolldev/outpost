import { LogRecord, TraceDetail, TraceError, TraceSpan, TraceTransaction } from '../../core/models';
import { Level, mostSevere, resolveLevel } from '../../shared/level-badge';
import { formatDuration, projectColor } from '../../shared/ui';

export interface WaterfallRow {
  key: string;
  kind: 'transaction' | 'span';
  spanId: string;
  projectId: number;
  title: string;
  op: string | null;
  status: string | null;
  depth: number;
  parentKey: string | null;
  hasChildren: boolean;
  offsetMs: number;
  durationMs: number;
  leftPct: number;
  widthPct: number;
  endPct: number;
  color: string;
  errors: TraceError[];
  errorMarkers: ErrorMarker[];
  errorSummary: string;
  transaction?: TraceTransaction;
  span?: TraceSpan;
}

export interface ErrorMarker {
  error: TraceError;
  leftPct: number;
  offsetMs: number;
  label: string;
}

export interface LogEntry {
  id: string;
  offsetMs: number;
  level: string;
  body: string;
  timestamp: string;
  record: LogRecord;
}

export interface LogMarker {
  id: string;
  leftPct: number;
  nearEnd: boolean;
  level: Level;
  label: string;
  entries: LogEntry[];
}

export interface ErrorTarget {
  error: TraceError;
  spanKey: string;
  spanTitle: string;
}

export interface WaterfallSummary {
  durationLabel: string;
  durationTitle: string;
  spanCountLabel: string;
  environmentNames: string[];
  projectIds: number[];
  resourceSpanCount: number;
}

export type SpanLocation = 'shown' | 'hidden-resource' | 'not-received';

export interface TimeWindow {
  start: number;
  total: number;
}

export interface AxisTick {
  left: number;
  text: string;
}

export interface TraceWaterfall {
  readonly rows: readonly WaterfallRow[];
  readonly window: TimeWindow;
  readonly axis: readonly AxisTick[];
  readonly logMarkers: readonly LogMarker[];
  readonly unlinkedErrors: readonly ErrorMarker[];
  readonly unlinkedErrorsTitle: string;
  readonly errorTargets: readonly ErrorTarget[];
  readonly summary: WaterfallSummary;
  locate(key: string): SpanLocation;
  visible(collapsed: ReadonlySet<string>): WaterfallRow[];
  ancestorsOf(key: string): string[];
  nextErrorSpan(current: string | null): string | null;
}

export interface WaterfallOptions {
  showResources: boolean;
}

export function traceWaterfall(trace: TraceDetail, options: WaterfallOptions): TraceWaterfall {
  const window = timeWindow(trace);
  const rows = waterfallRows(trace, window, options);
  const shown = new Set(rows.map((row) => row.key));
  const received = new Set(trace.spans.map((span) => span.span_id));
  const locate = (key: string): SpanLocation =>
    shown.has(key) ? 'shown' : received.has(key) ? 'hidden-resource' : 'not-received';
  const unlinked = trace.errors
    .filter((error) => !error.span_id || !shown.has(error.span_id))
    .map((error) => errorMarker(error, window, unlinkedReason(error.span_id, locate)))
    .sort((a, b) => a.offsetMs - b.offsetMs);
  const parents = new Map(rows.map((row) => [row.key, row.parentKey]));
  const targets = errorTargets(trace);
  const onHiddenSpan = unlinked.some(
    ({ error }) => error.span_id !== null && locate(error.span_id) === 'hidden-resource',
  );
  return {
    rows,
    window,
    axis: axisTicks(window.total),
    logMarkers: logMarkers(trace.logs, window),
    unlinkedErrors: unlinked,
    unlinkedErrorsTitle: onHiddenSpan
      ? 'Errors not on a shown span'
      : 'Errors not linked to a span',
    errorTargets: targets,
    summary: summary(trace, rows, window, options),
    locate,
    visible: (collapsed) => visibleRows(rows, collapsed),
    ancestorsOf: (key) => {
      const ancestors: string[] = [];
      for (let parent = parents.get(key); parent; parent = parents.get(parent)) {
        ancestors.push(parent);
      }
      return ancestors;
    },
    nextErrorSpan: (current) => nextErrorSpan(targets, current),
  };
}

function isResourceOp(op: string | null): boolean {
  return op?.startsWith('resource.') ?? false;
}

function timeWindow(trace: TraceDetail): TimeWindow {
  const starts: number[] = [];
  const ends: number[] = [];
  for (const timed of [...trace.transactions, ...trace.spans]) {
    starts.push(ms(timed.start_ts));
    ends.push(ms(timed.end_ts));
  }
  for (const instant of [...trace.errors, ...trace.logs]) {
    starts.push(ms(instant.timestamp));
    ends.push(ms(instant.timestamp));
  }
  const start = starts.length ? Math.min(...starts) : 0;
  const end = ends.length ? Math.max(...ends) : start;
  return { start, total: Math.max(end - start, 1) };
}

interface Node {
  kind: 'transaction' | 'span';
  spanId: string;
  parentSpanId: string | null;
  startMs: number;
  endMs: number;
  projectId: number;
  title: string;
  op: string | null;
  status: string | null;
  transaction?: TraceTransaction;
  span?: TraceSpan;
  children: Node[];
}

function waterfallRows(
  trace: TraceDetail,
  window: TimeWindow,
  { showResources }: WaterfallOptions,
): WaterfallRow[] {
  const byId = new Map<string, Node>();
  for (const txn of trace.transactions) {
    byId.set(txn.span_id, {
      kind: 'transaction',
      spanId: txn.span_id,
      parentSpanId: txn.parent_span_id,
      startMs: ms(txn.start_ts),
      endMs: ms(txn.end_ts),
      projectId: txn.project_id,
      title: txn.name,
      op: txn.op,
      status: txn.status,
      transaction: txn,
      children: [],
    });
  }
  for (const span of trace.spans) {
    if (byId.has(span.span_id) || (!showResources && isResourceOp(span.op))) continue;
    byId.set(span.span_id, {
      kind: 'span',
      spanId: span.span_id,
      parentSpanId: span.parent_span_id,
      startMs: ms(span.start_ts),
      endMs: ms(span.end_ts),
      projectId: span.project_id,
      title: spanTitle(span),
      op: span.op,
      status: span.status,
      span,
      children: [],
    });
  }

  const roots: Node[] = [];
  for (const node of byId.values()) {
    const parent = node.parentSpanId ? byId.get(node.parentSpanId) : undefined;
    if (parent) parent.children.push(node);
    else roots.push(node);
  }

  const errorsBySpan = new Map<string, TraceError[]>();
  for (const error of trace.errors) {
    if (!error.span_id) continue;
    errorsBySpan.set(error.span_id, [...(errorsBySpan.get(error.span_id) ?? []), error]);
  }

  const rows: WaterfallRow[] = [];
  const walk = (node: Node, depth: number, parentKey: string | null): void => {
    const duration = Math.max(0, node.endMs - node.startMs);
    const offset = node.startMs - window.start;
    const leftPct = (offset / window.total) * 100;
    const widthPct = Math.max(MIN_BAR_PCT, (duration / window.total) * 100);
    const errors = errorsBySpan.get(node.spanId) ?? [];
    const errorMarkers = errors.map((error) => errorMarker(error, window));
    rows.push({
      key: node.spanId,
      kind: node.kind,
      spanId: node.spanId,
      projectId: node.projectId,
      title: node.title,
      op: node.op,
      status: node.status,
      depth,
      parentKey,
      hasChildren: node.children.length > 0,
      offsetMs: offset,
      durationMs: duration,
      leftPct,
      widthPct,
      endPct: Math.min(100, leftPct + widthPct),
      color: projectColor(node.projectId),
      errors,
      errorMarkers,
      errorSummary: errorSummary(errorMarkers),
      transaction: node.transaction,
      span: node.span,
    });
    byStart(node.children).forEach((child) => walk(child, depth + 1, node.spanId));
  };
  byStart(roots).forEach((root) => walk(root, 0, null));
  return rows;
}

function byStart(nodes: Node[]): Node[] {
  return [...nodes].sort((a, b) => a.startMs - b.startMs);
}

function spanTitle(span: TraceSpan): string {
  return span.description ?? span.op ?? span.span_id;
}

function visibleRows(
  rows: readonly WaterfallRow[],
  collapsed: ReadonlySet<string>,
): WaterfallRow[] {
  const visible: WaterfallRow[] = [];
  let hiddenBelowDepth: number | null = null;
  for (const row of rows) {
    if (hiddenBelowDepth !== null && row.depth > hiddenBelowDepth) continue;
    hiddenBelowDepth = collapsed.has(row.key) ? row.depth : null;
    visible.push(row);
  }
  return visible;
}

function errorTargets(trace: TraceDetail): ErrorTarget[] {
  const titles = new Map<string, string>();
  for (const txn of trace.transactions) titles.set(txn.span_id, txn.name);
  for (const span of trace.spans) {
    if (!titles.has(span.span_id)) titles.set(span.span_id, spanTitle(span));
  }
  return [...trace.errors]
    .sort((a, b) => ms(a.timestamp) - ms(b.timestamp))
    .flatMap((error) => {
      const title = error.span_id ? titles.get(error.span_id) : undefined;
      return title ? [{ error, spanKey: error.span_id!, spanTitle: title }] : [];
    });
}

function nextErrorSpan(targets: readonly ErrorTarget[], current: string | null): string | null {
  const index = targets.findIndex((target) => target.spanKey === current);
  const isOther = (target: ErrorTarget) => target.spanKey !== current;
  const next = targets.slice(index + 1).find(isOther) ?? targets.find(isOther) ?? targets[0];
  return next?.spanKey ?? null;
}

function summary(
  trace: TraceDetail,
  rows: readonly WaterfallRow[],
  window: TimeWindow,
  { showResources }: WaterfallOptions,
): WaterfallSummary {
  const root = trace.transactions.reduce<TraceTransaction | null>(
    (best, txn) => (best === null || outranks(txn, best) ? txn : best),
    null,
  );
  const windowText = formatDuration(window.total);
  const received = root ? formatDuration(root.duration_ms) : null;
  const windowDiffers = received !== windowText;
  const durationLabel =
    received === null
      ? `${windowText} window`
      : windowDiffers
        ? `${received} root · ${windowText} window`
        : received;
  const durationTitle = [
    root ? `Duration received for the root transaction, ${root.name}.` : '',
    windowDiffers ? WINDOW_TITLE : '',
  ]
    .filter(Boolean)
    .join(' ');

  const count = trace.spans.length;
  const spans = `${count} ${count === 1 ? 'span' : 'spans'}`;
  const drawnAsTransactions = new Set(trace.transactions.map((txn) => txn.span_id));
  const resourceSpans = trace.spans.filter((span) => isResourceOp(span.op));
  const hidden = showResources
    ? 0
    : resourceSpans.filter((span) => !drawnAsTransactions.has(span.span_id)).length;

  return {
    durationLabel,
    durationTitle,
    spanCountLabel: hidden > 0 ? `${spans} (${hidden} hidden)` : spans,
    environmentNames: [...new Set(trace.transactions.map((txn) => txn.environment))],
    projectIds: [...new Set(rows.map((row) => row.projectId))],
    resourceSpanCount: resourceSpans.length,
  };
}

function outranks(a: TraceTransaction, b: TraceTransaction): boolean {
  const aIsParentless = a.parent_span_id === null;
  if (aIsParentless !== (b.parent_span_id === null)) return aIsParentless;
  const aStart = micros(a.start_ts);
  const bStart = micros(b.start_ts);
  if (aStart !== bStart) return aStart < bStart;
  return a.id < b.id;
}

function micros(iso: string): number {
  const fraction = /\.(\d+)Z$/.exec(iso)?.[1] ?? '';
  const belowMillis = Number(fraction.padEnd(6, '0').slice(3, 6));
  return ms(iso) * 1000 + belowMillis;
}

function errorMarker(error: TraceError, window: TimeWindow, note = ''): ErrorMarker {
  const offsetMs = ms(error.timestamp) - window.start;
  return {
    error,
    leftPct: windowPct(offsetMs, window),
    offsetMs,
    label: `${errorTitle(error)} at +${formatDuration(offsetMs)}${note}`,
  };
}

function errorTitle(error: TraceError): string {
  const type = error.exception_type ?? 'Error';
  return error.message ? `${type}: ${error.message}` : type;
}

function errorSummary(markers: ErrorMarker[]): string {
  const count = `${markers.length} ${markers.length === 1 ? 'error' : 'errors'}`;
  return `${count}: ${markers.map((marker) => marker.label).join('; ')}`;
}

function unlinkedReason(spanId: string | null, locate: (key: string) => SpanLocation): string {
  if (spanId === null) return '';
  return locate(spanId) === 'hidden-resource'
    ? `, on resource span ${spanId}, hidden with resource spans`
    : `, on span ${spanId}, which wasn’t received`;
}

function logMarkers(logs: readonly LogRecord[], window: TimeWindow): LogMarker[] {
  const entries = logs
    .map((record) => ({
      id: record.id,
      offsetMs: ms(record.timestamp) - window.start,
      level: record.level,
      body: record.body,
      timestamp: record.timestamp,
      record,
    }))
    .sort((a, b) => a.offsetMs - b.offsetMs);
  const groups: { leftPct: number; entries: LogEntry[] }[] = [];
  for (const entry of entries) {
    const leftPct = windowPct(entry.offsetMs, window);
    const last = groups.at(-1);
    if (last && leftPct - last.leftPct < LOG_CLUSTER_PCT) last.entries.push(entry);
    else groups.push({ leftPct, entries: [entry] });
  }
  return groups.map(({ leftPct, entries: grouped }) => ({
    id: grouped[0].id,
    leftPct,
    nearEnd: leftPct > LOG_MARKER_FLIP_PCT,
    level: mostSevere(grouped.map((entry) => resolveLevel(entry.level))),
    label: logMarkerLabel(grouped),
    entries: grouped,
  }));
}

function logMarkerLabel(entries: LogEntry[]): string {
  if (entries.length === 1) return `Log: ${entries[0].body}`;
  const first = formatDuration(entries[0].offsetMs);
  const last = formatDuration(entries[entries.length - 1].offsetMs);
  const span = first === last ? `at +${first}` : `from +${first} to +${last}`;
  return `${entries.length} log records ${span}`;
}

function windowPct(offsetMs: number, window: TimeWindow): number {
  return Math.min(100, Math.max(0, (offsetMs / window.total) * 100));
}

function axisTicks(total: number): AxisTick[] {
  const step =
    AXIS_STEPS_MS.find((candidate) => total / candidate <= MAX_AXIS_TICKS) ??
    Math.ceil(total / MAX_AXIS_TICKS / DAY_MS) * DAY_MS;
  const ticks: AxisTick[] = [];
  for (let at = 0; at <= total; at += step) {
    const left = (at / total) * 100;
    if (left > LAST_TICK_MAX_LEFT_PCT) break;
    ticks.push({ left, text: axisLabel(at) });
  }
  return ticks;
}

function axisLabel(at: number): string {
  if (at === 0) return '0';
  if (at < SECOND_MS) return `${at}ms`;
  if (at < MINUTE_MS) return `${+(at / SECOND_MS).toFixed(1)}s`;
  if (at < HOUR_MS) return `${+(at / MINUTE_MS).toFixed(1)}m`;
  return `${+(at / HOUR_MS).toFixed(1)}h`;
}

function ms(iso: string): number {
  return new Date(iso).getTime();
}

const WINDOW_TITLE =
  'Window: from the first to the last transaction, span, error or log record received for this trace.';
const MIN_BAR_PCT = 0.5;
const LOG_CLUSTER_PCT = 1.5;
const LOG_MARKER_FLIP_PCT = 95;
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const AXIS_STEPS_MS = [
  1,
  2,
  5,
  10,
  20,
  50,
  100,
  200,
  500,
  SECOND_MS,
  2 * SECOND_MS,
  5 * SECOND_MS,
  10 * SECOND_MS,
  15 * SECOND_MS,
  30 * SECOND_MS,
  MINUTE_MS,
  2 * MINUTE_MS,
  5 * MINUTE_MS,
  10 * MINUTE_MS,
  15 * MINUTE_MS,
  30 * MINUTE_MS,
  HOUR_MS,
  2 * HOUR_MS,
  6 * HOUR_MS,
  12 * HOUR_MS,
  DAY_MS,
];
const MAX_AXIS_TICKS = 5;
const LAST_TICK_MAX_LEFT_PCT = 90;
