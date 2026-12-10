import {
  afterRenderEffect,
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  ElementRef,
  inject,
  input,
  signal,
} from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { Params, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmBadge } from '@spartan-ng/helm/badge';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { HlmSwitch } from '@spartan-ng/helm/switch';
import { HlmPopoverImports } from '@spartan-ng/helm/popover';

import { Api } from '../../core/api';
import { GlobalFilters } from '../../core/filters';
import { logContextParams, traceLogsParams } from '../../core/log-context';
import { LogRecord, TraceDetail, TraceError, TraceSpan, TraceTransaction } from '../../core/models';
import { ProjectsStore } from '../../core/projects';
import { param, urlState } from '../../core/url-state';
import { LEVEL_COLOR, LevelBadge, resolveLevel } from '../../shared/level-badge';
import { ProjectLegend } from '../../shared/project-legend';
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
  startMs: number;
  durationMs: number;
  leftPct: number;
  widthPct: number;
  endPct: number;
  color: string;
  errors: TraceError[];
  transaction?: TraceTransaction;
  span?: TraceSpan;
}

interface LogMarker {
  id: string;
  leftPct: number;
  offsetMs: number;
  level: string;
  body: string;
  timestamp: string;
  record: LogRecord;
}

interface TraceRelease {
  projectId: number;
  version: string;
  params: Params;
}

interface AxisTick {
  left: number;
  text: string;
}

const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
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
  24 * HOUR_MS,
];
const MAX_AXIS_TICKS = 5;
const LAST_TICK_MAX_LEFT_PCT = 90;

@Component({
  selector: 'app-trace-detail',
  imports: [
    RouterLink,
    HlmButton,
    HlmBadge,
    HlmSpinner,
    HlmSwitch,
    HlmPopoverImports,
    LevelBadge,
    ProjectLegend,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  templateUrl: './trace-detail.html',
})
export class TraceDetailPage {
  private readonly api = inject(Api);
  readonly filters = inject(GlobalFilters);
  readonly projects = inject(ProjectsStore);

  readonly traceId = input.required<string>();

  readonly formatDuration = formatDuration;
  readonly projectColor = projectColor;
  readonly withoutSpan = { span: null };

  readonly trace = signal<TraceDetail | null>(null);
  readonly loading = signal(true);
  readonly problem = signal<'not-found' | 'failed' | null>(null);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly url = urlState({ span: param.string() });
  readonly spanId = this.url.select('span');
  readonly showLogs = signal(true);
  readonly showResources = signal(false);

  readonly resourceSpanCount = computed(
    () => this.trace()?.spans.filter((span) => isResourceOp(span.op)).length ?? 0,
  );

  constructor() {
    effect(() => {
      const id = this.traceId();
      void this.load(id);
    });

    afterRenderEffect(() => {
      const key = this.selected()?.key;
      if (!key) return;
      this.host.nativeElement
        .querySelector(`[data-span-id="${CSS.escape(key)}"]`)
        ?.scrollIntoView?.({ block: 'nearest' });
    });
  }

  reload(): void {
    void this.load(this.traceId());
  }

  private async load(id: string): Promise<void> {
    this.loading.set(true);
    this.problem.set(null);
    try {
      const trace = await firstValueFrom(this.api.trace(id));
      const span = this.spanId();
      if (trace.spans.some((s) => s.span_id === span && isResourceOp(s.op))) {
        this.showResources.set(true);
      }
      this.trace.set(trace);
    } catch (error) {
      this.trace.set(null);
      this.problem.set(isNotFound(error) ? 'not-found' : 'failed');
    } finally {
      this.loading.set(false);
    }
  }

  private readonly window = computed(() => {
    const t = this.trace();
    if (!t) return { start: 0, end: 1 };
    const starts: number[] = [];
    const ends: number[] = [];
    for (const txn of t.transactions) {
      starts.push(ms(txn.start_ts));
      ends.push(ms(txn.end_ts));
    }
    for (const span of t.spans) {
      starts.push(ms(span.start_ts));
      ends.push(ms(span.end_ts));
    }
    for (const error of t.errors) {
      starts.push(ms(error.timestamp));
      ends.push(ms(error.timestamp));
    }
    for (const logRecord of t.logs) {
      starts.push(ms(logRecord.timestamp));
      ends.push(ms(logRecord.timestamp));
    }
    const start = starts.length ? Math.min(...starts) : 0;
    const end = ends.length ? Math.max(...ends) : start + 1;
    return { start, end: Math.max(end, start + 1) };
  });

  readonly totalMs = computed(() => {
    const w = this.window();
    return w.end - w.start;
  });

  readonly rows = computed<WaterfallRow[]>(() => {
    const t = this.trace();
    if (!t) return [];
    const { start } = this.window();
    const total = this.totalMs();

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

    const byId = new Map<string, Node>();
    const nodes: Node[] = [];
    for (const txn of t.transactions) {
      const node: Node = {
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
      };
      byId.set(txn.span_id, node);
      nodes.push(node);
    }
    for (const span of t.spans) {
      if (!this.showResources() && isResourceOp(span.op)) continue;
      if (byId.has(span.span_id)) continue;
      const node: Node = {
        kind: 'span',
        spanId: span.span_id,
        parentSpanId: span.parent_span_id,
        startMs: ms(span.start_ts),
        endMs: ms(span.end_ts),
        projectId: span.project_id,
        title: span.description ?? span.op ?? span.span_id,
        op: span.op,
        status: span.status,
        span,
        children: [],
      };
      byId.set(span.span_id, node);
      nodes.push(node);
    }

    const roots: Node[] = [];
    for (const node of nodes) {
      const parent = node.parentSpanId ? byId.get(node.parentSpanId) : undefined;
      if (parent) parent.children.push(node);
      else roots.push(node);
    }

    const errorsBySpan = new Map<string, TraceError[]>();
    for (const error of t.errors) {
      const key = error.span_id && byId.has(error.span_id) ? error.span_id : roots[0]?.spanId;
      if (!key) continue;
      const list = errorsBySpan.get(key) ?? [];
      list.push(error);
      errorsBySpan.set(key, list);
    }

    const rows: WaterfallRow[] = [];
    const walk = (node: Node, depth: number): void => {
      const duration = Math.max(0, node.endMs - node.startMs);
      const offset = node.startMs - start;
      const leftPct = total > 0 ? (offset / total) * 100 : 0;
      const widthPct = total > 0 ? Math.max(0.5, (duration / total) * 100) : 100;
      rows.push({
        key: node.spanId,
        kind: node.kind,
        spanId: node.spanId,
        projectId: node.projectId,
        title: node.title,
        op: node.op,
        status: node.status,
        depth,
        startMs: offset,
        durationMs: duration,
        leftPct,
        widthPct,
        endPct: Math.min(100, leftPct + widthPct),
        color: projectColor(node.projectId),
        errors: errorsBySpan.get(node.spanId) ?? [],
        transaction: node.transaction,
        span: node.span,
      });
      node.children
        .sort((a, b) => a.startMs - b.startMs)
        .forEach((child) => walk(child, depth + 1));
    };
    roots.sort((a, b) => a.startMs - b.startMs).forEach((root) => walk(root, 0));
    return rows;
  });

  readonly projectIds = computed(() => {
    const ids = new Set<number>();
    for (const row of this.rows()) ids.add(row.projectId);
    return [...ids];
  });

  readonly logMarkers = computed<LogMarker[]>(() => {
    const t = this.trace();
    if (!t) return [];
    const { start } = this.window();
    const total = this.totalMs();
    return t.logs.map((logRecord) => ({
      id: logRecord.id,
      leftPct:
        total > 0
          ? Math.min(100, Math.max(0, ((ms(logRecord.timestamp) - start) / total) * 100))
          : 0,
      offsetMs: ms(logRecord.timestamp) - start,
      level: logRecord.level,
      body: logRecord.body,
      timestamp: logRecord.timestamp,
      record: logRecord,
    }));
  });

  private readonly rootTransaction = computed<TraceTransaction | null>(() => {
    const transactions = this.trace()?.transactions ?? [];
    return transactions.reduce<TraceTransaction | null>(
      (root, txn) => (root === null || outranks(txn, root) ? txn : root),
      null,
    );
  });

  private readonly formattedDurations = computed(() => {
    const root = this.rootTransaction();
    const window = formatDuration(this.totalMs());
    const received = root ? formatDuration(root.duration_ms) : null;
    return { root, received, window, windowDiffers: received !== window };
  });

  readonly durationLabel = computed(() => {
    const { received, window, windowDiffers } = this.formattedDurations();
    const windowLabel = `${window} window`;
    if (received === null) return windowLabel;
    return windowDiffers ? `${received} root · ${windowLabel}` : received;
  });

  readonly durationTitle = computed(() => {
    const { root, windowDiffers } = this.formattedDurations();
    const rootPart = root ? `Duration received for the root transaction, ${root.name}.` : '';
    const windowPart = windowDiffers
      ? 'Window: from the first to the last transaction, span, error or log record received for this trace.'
      : '';
    return [rootPart, windowPart].filter(Boolean).join(' ');
  });

  readonly spanCountLabel = computed(() => {
    const t = this.trace();
    const count = t?.spans.length ?? 0;
    const spans = `${count} ${count === 1 ? 'span' : 'spans'}`;
    if (!t || this.showResources()) return spans;
    const drawnAsTransactions = new Set(t.transactions.map((txn) => txn.span_id));
    const hidden = t.spans.filter(
      (span) => isResourceOp(span.op) && !drawnAsTransactions.has(span.span_id),
    ).length;
    return hidden > 0 ? `${spans} (${hidden} hidden)` : spans;
  });

  readonly environmentNames = computed<string[]>(() => [
    ...new Set(this.trace()?.transactions.map((txn) => txn.environment) ?? []),
  ]);

  readonly releases = computed<TraceRelease[]>(() => {
    const byKey = new Map<string, TraceRelease>();
    for (const txn of this.trace()?.transactions ?? []) {
      if (!txn.release) continue;
      const key = `${txn.project_id}:${txn.release}`;
      if (byKey.has(key)) continue;
      byKey.set(key, {
        projectId: txn.project_id,
        version: txn.release,
        params: this.filters.linkParams({ project: [txn.project_id], release: txn.release }),
      });
    }
    return [...byKey.values()];
  });

  readonly traceLogsLink = computed<Params>(() => traceLogsParams(this.traceId()));

  readonly axisTicks = computed<AxisTick[]>(() => {
    const total = this.totalMs();
    const step =
      AXIS_STEPS_MS.find((candidate) => total / candidate <= MAX_AXIS_TICKS) ??
      Math.ceil(total / MAX_AXIS_TICKS / (24 * HOUR_MS)) * 24 * HOUR_MS;
    const ticks: AxisTick[] = [];
    for (let index = 0; index * step <= total; index++) {
      const at = index * step;
      const left = (at / total) * 100;
      if (left > LAST_TICK_MAX_LEFT_PCT) break;
      ticks.push({ left, text: axisLabel(at) });
    }
    return ticks;
  });

  logRecordLink(record: LogRecord): Params {
    return this.filters.linkParams(logContextParams(record));
  }

  readonly errorCount = computed(() => this.trace()?.errors.length ?? 0);
  readonly logCount = computed(() => this.trace()?.logs.length ?? 0);

  readonly selected = computed<WaterfallRow | null>(() => {
    const key = this.spanId();
    return key ? (this.rows().find((row) => row.key === key) ?? null) : null;
  });

  readonly missingSpan = computed<string | null>(() => {
    const key = this.spanId();
    const t = this.trace();
    if (!key || !t) return null;
    const received =
      t.transactions.some((txn) => txn.span_id === key) ||
      t.spans.some((span) => span.span_id === key);
    return received ? null : key;
  });

  select(row: WaterfallRow): void {
    this.url.set({ span: this.selected()?.key === row.key ? '' : row.key });
  }

  toggleLogs(): void {
    this.showLogs.set(!this.showLogs());
  }

  toggleResources(): void {
    const selected = this.selected();
    this.showResources.set(!this.showResources());
    if (!this.showResources() && selected && isResourceOp(selected.op)) {
      this.url.set({ span: '' });
    }
  }

  levelColor(level: string): string {
    return LEVEL_COLOR[resolveLevel(level)];
  }

  dataEntries(row: WaterfallRow): [string, string][] {
    const raw = (row.span?.data ?? row.transaction?.data ?? {}) as Record<string, unknown>;
    const flat: Record<string, unknown> = { ...raw };
    if (raw['data'] && typeof raw['data'] === 'object' && !Array.isArray(raw['data'])) {
      delete flat['data'];
      Object.assign(flat, raw['data'] as Record<string, unknown>);
    }
    return Object.entries(flat)
      .filter(([key]) => !HIDDEN_DATA_KEYS.has(key) && key !== 'spans')
      .filter(([, value]) => value !== null && typeof value !== 'object')
      .map(([key, value]) => [key, String(value)]);
  }
}

const HIDDEN_DATA_KEYS = new Set<string>([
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

function isResourceOp(op: string | null): boolean {
  return op?.startsWith('resource.') ?? false;
}

function isNotFound(error: unknown): boolean {
  return error instanceof HttpErrorResponse && error.status === 404;
}
