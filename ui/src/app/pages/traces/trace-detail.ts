import {
  afterNextRender,
  afterRenderEffect,
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  ElementRef,
  inject,
  Injector,
  DestroyRef,
  input,
  LOCALE_ID,
  signal,
  untracked,
} from '@angular/core';
import { DatePipe, formatDate } from '@angular/common';
import { HttpErrorResponse, httpResource } from '@angular/common/http';
import { Params, RouterLink } from '@angular/router';
import { NgIconComponent, provideIcons } from '@ng-icons/core';
import { lucideCheck, lucideChevronRight, lucideCopy } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmBadge } from '@spartan-ng/helm/badge';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { HlmSwitch } from '@spartan-ng/helm/switch';
import { HlmPopoverImports } from '@spartan-ng/helm/popover';
import { HlmDropdownMenuImports } from '@spartan-ng/helm/dropdown-menu';

import { API_BASE } from '../../core/api-base';
import { Feedback } from '../../core/feedback';
import { GlobalFilters } from '../../core/filters';
import { logContextParams, traceLogsParams } from '../../core/log-context';
import { LogRecord, TraceDetail, TraceError, TraceSpan, TraceTransaction } from '../../core/models';
import { PageTitle } from '../../core/page-title';
import { ProjectsStore } from '../../core/projects';
import { param, urlState } from '../../core/url-state';
import { valueOr } from '../../core/value-or';
import {
  Shortcut,
  ShortcutGroup,
  ariaKeys,
  commandFor,
  isPageShortcut,
} from '../../shared/keyboard';
import { Level, LEVEL_COLOR, LevelBadge, mostSevere, resolveLevel } from '../../shared/level-badge';
import { ProjectLegend } from '../../shared/project-legend';
import { HELP_SHORTCUT, ShortcutsHelp } from '../../shared/shortcuts-help';
import { formatDuration, PRECISE_TIMESTAMP, projectColor } from '../../shared/ui';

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
  startMs: number;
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
  markerLeft: string;
  hitAreaLeft: string;
  offsetMs: number;
  label: string;
}

interface TimeWindow {
  start: number;
  total: number;
}

interface LogEntry {
  id: string;
  offsetMs: number;
  level: string;
  body: string;
  timestamp: string;
  record: LogRecord;
}

interface LogMarker {
  id: string;
  leftPct: number;
  nearEnd: boolean;
  level: Level;
  label: string;
  entries: LogEntry[];
}

interface TraceRelease {
  projectId: number;
  version: string;
  params: Params;
}

interface ErrorTarget {
  error: TraceError;
  spanKey: string;
  spanTitle: string;
}

interface IssueLink {
  issueId: number;
  label: string;
  params: Params;
}

interface DataEntry {
  key: string;
  value: string;
  raw: string | null;
  link: { commands: unknown[]; params: Params } | null;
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
    DatePipe,
    RouterLink,
    HlmButton,
    HlmBadge,
    HlmSpinner,
    HlmSwitch,
    HlmPopoverImports,
    HlmDropdownMenuImports,
    LevelBadge,
    NgIconComponent,
    ProjectLegend,
    ShortcutsHelp,
  ],
  providers: [provideIcons({ lucideCheck, lucideChevronRight, lucideCopy })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'flex min-h-0 flex-1 flex-col',
    '(document:keydown)': 'onDocumentKeydown($event)',
  },
  templateUrl: './trace-detail.html',
})
export class TraceDetailPage {
  readonly filters = inject(GlobalFilters);
  readonly projects = inject(ProjectsStore);
  private readonly pageTitle = inject(PageTitle);
  private readonly feedback = inject(Feedback);
  private readonly locale = inject(LOCALE_ID);

  readonly traceId = input.required<string>();

  readonly formatDuration = formatDuration;
  readonly projectColor = projectColor;
  readonly withoutSpan = { span: null };
  readonly ariaKeys = ariaKeys;
  readonly keys = TREE_KEYS;
  readonly shortcuts = TREE_SHORTCUTS;
  readonly shortcutsOpen = signal(false);
  readonly traceIdCopied = signal(false);
  private copiedReset: ReturnType<typeof setTimeout> | undefined;
  readonly preciseTimestamp = PRECISE_TIMESTAMP;
  readonly panelAnnouncement = signal('');

  private readonly traceResource = httpResource<TraceDetail>(
    () => `${API_BASE}/traces/${encodeURIComponent(this.traceId())}`,
  );
  readonly trace = valueOr<TraceDetail | null>(this.traceResource, null);
  readonly loading = this.traceResource.isLoading;
  readonly problem = computed<'not-found' | 'failed' | null>(() => {
    const error = this.traceResource.error();
    if (!error) return null;
    return isNotFound(error) ? 'not-found' : 'failed';
  });
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private readonly url = urlState({ span: param.string() });
  readonly spanId = this.url.select('span');
  readonly showLogs = signal(true);
  readonly showResources = signal(false);

  readonly resourceSpanCount = computed(
    () => this.trace()?.spans.filter((span) => isResourceOp(span.op)).length ?? 0,
  );

  constructor() {
    effect(() => {
      const trace = this.trace();
      if (trace) untracked(() => this.onTraceLoaded(trace));
    });

    let panelWasOpen = false;
    effect(() => {
      const row = this.selected();
      if (!row) this.panelAnnouncement.set('');
      else if (!panelWasOpen) this.panelAnnouncement.set(`Details: ${row.title}`);
      panelWasOpen = row !== null;
    });

    inject(DestroyRef).onDestroy(() => clearTimeout(this.copiedReset));

    afterRenderEffect(() => {
      const key = this.selected()?.key;
      if (!key) return;
      this.host.nativeElement
        .querySelector(`[data-span-id="${CSS.escape(key)}"]`)
        ?.scrollIntoView?.({ block: 'nearest' });
    });
  }

  reload(): void {
    this.traceResource.reload();
  }

  private onTraceLoaded(trace: TraceDetail): void {
    const span = this.spanId();
    if (trace.spans.some((s) => s.span_id === span && isResourceOp(s.op))) {
      this.showResources.set(true);
    }
    this.pageTitle.name(`${this.rows()[0]?.title ?? trace.trace_id} · Trace`);
    const firstError = this.errorTargets()[0];
    if (!span && firstError) {
      this.revealSpan(firstError.spanKey);
      this.url.set({ span: firstError.spanKey }, { replaceUrl: true });
    }
    this.focusWaterfallOnArrival(span || firstError?.spanKey || null);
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
      if (!error.span_id || !byId.has(error.span_id)) continue;
      const list = errorsBySpan.get(error.span_id) ?? [];
      list.push(error);
      errorsBySpan.set(error.span_id, list);
    }

    const rows: WaterfallRow[] = [];
    const walk = (node: Node, depth: number, parentKey: string | null): void => {
      const duration = Math.max(0, node.endMs - node.startMs);
      const offset = node.startMs - start;
      const leftPct = total > 0 ? (offset / total) * 100 : 0;
      const widthPct = total > 0 ? Math.max(0.5, (duration / total) * 100) : 100;
      const errors = errorsBySpan.get(node.spanId) ?? [];
      const errorMarkers = errors.map((error) => errorMarker(error, { start, total }));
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
        startMs: offset,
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
      node.children
        .sort((a, b) => a.startMs - b.startMs)
        .forEach((child) => walk(child, depth + 1, node.spanId));
    };
    roots.sort((a, b) => a.startMs - b.startMs).forEach((root) => walk(root, 0, null));
    return rows;
  });

  readonly collapsed = signal<ReadonlySet<string>>(new Set());

  readonly visibleRows = computed<WaterfallRow[]>(() => {
    const collapsed = this.collapsed();
    const visible: WaterfallRow[] = [];
    let hiddenBelowDepth: number | null = null;
    for (const row of this.rows()) {
      if (hiddenBelowDepth !== null && row.depth > hiddenBelowDepth) continue;
      hiddenBelowDepth = collapsed.has(row.key) ? row.depth : null;
      visible.push(row);
    }
    return visible;
  });

  readonly activeKey = signal<string | null>(null);

  readonly focusKey = computed<string | null>(() => {
    const visible = this.visibleRows();
    const isVisible = (key: string | null | undefined) =>
      key != null && visible.some((row) => row.key === key);
    const active = this.activeKey();
    if (isVisible(active)) return active;
    const selected = this.selected()?.key;
    if (isVisible(selected)) return selected!;
    return visible[0]?.key ?? null;
  });

  readonly projectIds = computed(() => {
    const ids = new Set<number>();
    for (const row of this.rows()) ids.add(row.projectId);
    return [...ids];
  });

  readonly logMarkers = computed<LogMarker[]>(() => {
    const t = this.trace();
    if (!t) return [];
    const window = this.timeWindow();
    const entries = t.logs
      .map((logRecord) => ({
        id: logRecord.id,
        offsetMs: ms(logRecord.timestamp) - window.start,
        level: logRecord.level,
        body: logRecord.body,
        timestamp: logRecord.timestamp,
        record: logRecord,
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
  });

  private readonly receivedSpanIds = computed<ReadonlySet<string>>(() => {
    const t = this.trace();
    return new Set([
      ...(t?.transactions.map((txn) => txn.span_id) ?? []),
      ...(t?.spans.map((span) => span.span_id) ?? []),
    ]);
  });

  private readonly timeWindow = computed<TimeWindow>(() => ({
    start: this.window().start,
    total: this.totalMs(),
  }));

  readonly unlinkedErrors = computed<ErrorMarker[]>(() => {
    const t = this.trace();
    if (!t) return [];
    const window = this.timeWindow();
    const received = this.receivedSpanIds();
    const drawn = new Set(this.rows().map((row) => row.key));
    return t.errors
      .filter((error) => !error.span_id || !drawn.has(error.span_id))
      .map((error) => errorMarker(error, window, unlinkedReason(error.span_id, received)))
      .sort((a, b) => a.offsetMs - b.offsetMs);
  });

  readonly unlinkedErrorsTitle = computed(() => {
    const received = this.receivedSpanIds();
    const onHiddenSpan = this.unlinkedErrors().some(
      (marker) => marker.error.span_id !== null && received.has(marker.error.span_id),
    );
    return onHiddenSpan ? 'Errors not on a shown span' : 'Errors not linked to a span';
  });

  readonly activeUnlinkedError = signal(0);

  readonly unlinkedFocusIndex = computed(() =>
    Math.min(this.activeUnlinkedError(), this.unlinkedErrors().length - 1),
  );

  onUnlinkedErrorKeydown(event: KeyboardEvent, index: number): void {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const last = this.unlinkedErrors().length - 1;
    const target = {
      ArrowRight: Math.min(index + 1, last),
      ArrowLeft: Math.max(index - 1, 0),
      Home: 0,
      End: last,
    }[event.key];
    if (target === undefined) return;
    event.preventDefault();
    this.activeUnlinkedError.set(target);
    this.host.nativeElement.querySelectorAll<HTMLElement>('[data-unlinked-error]')[target]?.focus();
  }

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
        params: this.releaseParams(txn.project_id, txn.release),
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

  readonly errorTargets = computed<ErrorTarget[]>(() => {
    const t = this.trace();
    if (!t) return [];
    const titles = new Map<string, string>();
    for (const txn of t.transactions) titles.set(txn.span_id, txn.name);
    for (const span of t.spans) {
      if (!titles.has(span.span_id)) {
        titles.set(span.span_id, span.description ?? span.op ?? span.span_id);
      }
    }
    return [...t.errors]
      .sort((a, b) => ms(a.timestamp) - ms(b.timestamp))
      .flatMap((error) => {
        const spanTitle = error.span_id ? titles.get(error.span_id) : undefined;
        return spanTitle ? [{ error, spanKey: error.span_id!, spanTitle }] : [];
      });
  });

  readonly issueLinks = computed<IssueLink[]>(() => {
    const byIssue = new Map<number, IssueLink>();
    for (const error of this.trace()?.errors ?? []) {
      if (byIssue.has(error.issue_id)) continue;
      byIssue.set(error.issue_id, {
        issueId: error.issue_id,
        label: error.exception_type ?? error.message ?? `#${error.issue_id}`,
        params: this.filters.linkParams({ event: error.id }),
      });
    }
    return [...byIssue.values()];
  });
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

  toggleCollapsed(row: WaterfallRow): void {
    this.setCollapsed(row, !this.collapsed().has(row.key));
  }

  closePanel(): void {
    const row = this.selected();
    if (!row) return;
    this.url.set({ span: '' });
    this.focusRowAfterRender(row.key);
  }

  goToErrorSpan(key: string): void {
    this.revealSpan(key);
    this.expandAncestors(key);
    this.url.set({ span: key });
    this.focusRowAfterRender(key);
  }

  goToNextErrorSpan(): void {
    const targets = this.errorTargets();
    if (targets.length === 0) return;
    const current = this.activeKey() ?? this.selected()?.key;
    const index = targets.findIndex((target) => target.spanKey === current);
    const isOther = (target: ErrorTarget) => target.spanKey !== current;
    const next = targets.slice(index + 1).find(isOther) ?? targets.find(isOther) ?? targets[0];
    this.goToErrorSpan(next.spanKey);
  }

  private revealSpan(key: string): void {
    if (this.rows().some((row) => row.key === key)) return;
    const isResource = this.trace()?.spans.some(
      (span) => span.span_id === key && isResourceOp(span.op),
    );
    if (isResource) this.showResources.set(true);
  }

  private expandAncestors(key: string): void {
    const byKey = new Map(this.rows().map((row) => [row.key, row]));
    const next = new Set(this.collapsed());
    for (let parent = byKey.get(key)?.parentKey; parent; parent = byKey.get(parent)?.parentKey) {
      next.delete(parent);
    }
    if (next.size !== this.collapsed().size) this.collapsed.set(next);
  }

  onDocumentKeydown(event: KeyboardEvent): void {
    if (!isPageShortcut(event) || this.shortcutsOpen() || isInMenu(event.target)) return;
    const command = commandFor(event.key, {
      help: TREE_KEYS.help,
      close: TREE_KEYS.close,
      nextError: TREE_KEYS.nextError,
    });
    if (command === 'help') {
      event.preventDefault();
      this.shortcutsOpen.set(true);
    } else if (command === 'nextError' && this.errorTargets().length > 0) {
      event.preventDefault();
      this.goToNextErrorSpan();
    } else if (command === 'close' && this.selected() && this.escapeReachesPanel(event.target)) {
      event.preventDefault();
      this.closePanel();
    }
  }

  private escapeReachesPanel(target: EventTarget | null): boolean {
    return (
      target === document.body ||
      (target instanceof Node && this.host.nativeElement.contains(target))
    );
  }

  onRowKeydown(event: KeyboardEvent, row: WaterfallRow): void {
    if (event.target !== event.currentTarget || event.altKey || event.ctrlKey || event.metaKey) {
      return;
    }
    const command = commandFor(event.key, TREE_KEYS);
    const action = command && this.treeAction(command, row);
    if (!action) return;
    event.preventDefault();
    action();
  }

  private treeAction(command: TreeCommand, row: WaterfallRow): (() => void) | null {
    const visible = this.visibleRows();
    const index = visible.findIndex((candidate) => candidate.key === row.key);
    const expanded = row.hasChildren && !this.collapsed().has(row.key);
    switch (command) {
      case 'next':
        return () => this.moveTo(visible[Math.min(index + 1, visible.length - 1)].key);
      case 'previous':
        return () => this.moveTo(visible[Math.max(index - 1, 0)].key);
      case 'first':
        return () => this.moveTo(visible[0].key);
      case 'last':
        return () => this.moveTo(visible[visible.length - 1].key);
      case 'expand':
        if (!row.hasChildren) return null;
        return expanded
          ? () => this.moveTo(visible[index + 1].key)
          : () => this.setCollapsed(row, false);
      case 'collapse':
        if (expanded) return () => this.setCollapsed(row, true);
        return row.parentKey ? () => this.moveTo(row.parentKey!) : null;
      case 'open':
        return () => this.url.set({ span: row.key });
      default:
        return null;
    }
  }

  private setCollapsed(row: WaterfallRow, collapse: boolean): void {
    const next = new Set(this.collapsed());
    if (collapse) next.add(row.key);
    else next.delete(row.key);
    this.collapsed.set(next);
  }

  private moveTo(key: string): void {
    this.focusRow(key);
    const selected = this.selected();
    if (selected && selected.key !== key) this.url.set({ span: key }, { replaceUrl: true });
  }

  private focusWaterfallOnArrival(spanKey: string | null): void {
    const active = document.activeElement;
    const arriving = active === null || active === document.body || active.tagName === 'MAIN';
    if (!arriving) return;
    afterNextRender(
      () => {
        const target = (spanKey && this.nearestVisibleRow(spanKey)) || this.focusKey();
        if (target) this.focusRow(target);
      },
      { injector: this.injector },
    );
  }

  copyTraceId(id: string): void {
    navigator.clipboard.writeText(id).then(
      () => {
        this.traceIdCopied.set(true);
        clearTimeout(this.copiedReset);
        this.copiedReset = setTimeout(() => this.traceIdCopied.set(false), COPIED_FEEDBACK_MS);
      },
      () => this.feedback.error('Couldn’t copy the trace ID.'),
    );
  }

  private focusRow(key: string): void {
    this.activeKey.set(key);
    this.rowElement(key)?.focus();
  }

  private focusRowAfterRender(key: string): void {
    afterNextRender(
      () => {
        const target = this.nearestVisibleRow(key) ?? this.focusKey();
        if (target) this.focusRow(target);
      },
      { injector: this.injector },
    );
  }

  private nearestVisibleRow(key: string): string | null {
    const byKey = new Map(this.rows().map((row) => [row.key, row]));
    for (
      let row = byKey.get(key);
      row;
      row = row.parentKey ? byKey.get(row.parentKey) : undefined
    ) {
      if (this.rowElement(row.key)) return row.key;
    }
    return null;
  }

  private rowElement(key: string): HTMLElement | null {
    return this.host.nativeElement.querySelector<HTMLElement>(
      `[role="row"][data-span-id="${CSS.escape(key)}"]`,
    );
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

  dataEntries(row: WaterfallRow): DataEntry[] {
    const raw = (row.span?.data ?? row.transaction?.data ?? {}) as Record<string, unknown>;
    const flat: Record<string, unknown> = { ...raw };
    if (raw['data'] && typeof raw['data'] === 'object' && !Array.isArray(raw['data'])) {
      delete flat['data'];
      Object.assign(flat, raw['data'] as Record<string, unknown>);
    }
    return Object.entries(flat)
      .filter(([key]) => !HIDDEN_DATA_KEYS.has(key) && key !== 'spans')
      .filter(([, value]) => value !== null && typeof value !== 'object')
      .map(([key, value]) => {
        const text = String(value);
        const when = EPOCH_DATA_KEYS.has(key) ? epochMs(value) : null;
        return when === null
          ? { key, value: text, raw: null, link: this.dataLink(key, text, row) }
          : { key, value: formatDate(when, PRECISE_TIMESTAMP, this.locale), raw: text, link: null };
      });
  }

  private releaseParams(projectId: number, version: string): Params {
    return this.filters.linkParams({ project: [projectId], release: version });
  }

  private dataLink(key: string, value: string, row: WaterfallRow): DataEntry['link'] {
    switch (key) {
      case 'release':
        return { commands: ['/releases'], params: this.releaseParams(row.projectId, value) };
      case 'transaction':
        return { commands: ['/traces'], params: this.filters.linkParams({ name: value }) };
      case 'event_id': {
        const error = this.trace()?.errors.find((candidate) => sameEventId(candidate.id, value));
        return error
          ? {
              commands: ['/issues', error.issue_id],
              params: this.filters.linkParams({ event: error.id }),
            }
          : null;
      }
      default:
        return null;
    }
  }
}

const TREE_KEYS = {
  next: { keys: ['ArrowDown'], action: 'Next span' },
  previous: { keys: ['ArrowUp'], action: 'Previous span' },
  first: { keys: ['Home'], action: 'First span' },
  last: { keys: ['End'], action: 'Last span' },
  expand: { keys: ['ArrowRight'], action: 'Expand, or go to the first child span' },
  collapse: { keys: ['ArrowLeft'], action: 'Collapse, or go to the parent span' },
  open: { keys: ['Enter', ' '], action: 'Open the span details' },
  close: { keys: ['Escape'], action: 'Close the span details' },
  nextError: { keys: ['e'], action: 'Go to the next span with an error' },
  help: HELP_SHORTCUT,
} as const satisfies Record<string, Shortcut>;

type TreeCommand = keyof typeof TREE_KEYS;

const TREE_SHORTCUTS: readonly ShortcutGroup[] = [
  {
    title: 'Span waterfall',
    shortcuts: [
      TREE_KEYS.next,
      TREE_KEYS.previous,
      TREE_KEYS.first,
      TREE_KEYS.last,
      TREE_KEYS.expand,
      TREE_KEYS.collapse,
      TREE_KEYS.open,
      TREE_KEYS.close,
      TREE_KEYS.nextError,
    ],
  },
  { title: 'Help', shortcuts: [TREE_KEYS.help] },
];

const EPOCH_DATA_KEYS = new Set<string>(['timestamp', 'start_timestamp']);
const LOG_CLUSTER_PCT = 1.5;
const LOG_MARKER_FLIP_PCT = 95;
const COPIED_FEEDBACK_MS = 1500;
const EPOCH_SECONDS_FROM = 1e9;
const EPOCH_MILLIS_FROM = 1e11;
const EPOCH_MILLIS_UNTIL = 1e14;
function logMarkerLabel(entries: LogEntry[]): string {
  if (entries.length === 1) return `Log: ${entries[0].body}`;
  const first = formatDuration(entries[0].offsetMs);
  const last = formatDuration(entries[entries.length - 1].offsetMs);
  const span = first === last ? `at +${first}` : `from +${first} to +${last}`;
  return `${entries.length} log records ${span}`;
}

function epochMs(value: unknown): number | null {
  const n = Number(value);
  if (n >= EPOCH_SECONDS_FROM && n < EPOCH_MILLIS_FROM) return n * SECOND_MS;
  if (n >= EPOCH_MILLIS_FROM && n < EPOCH_MILLIS_UNTIL) return n;
  return null;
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

const ERROR_MARKER_WIDTH = '0.5rem';
const ERROR_HIT_AREA_WIDTH = '1.5rem';

function errorMarker(error: TraceError, window: TimeWindow, note = ''): ErrorMarker {
  const offsetMs = ms(error.timestamp) - window.start;
  const leftPct = windowPct(offsetMs, window);
  return {
    error,
    leftPct,
    markerLeft: centredWithin(leftPct, ERROR_MARKER_WIDTH),
    hitAreaLeft: centredWithin(leftPct, ERROR_HIT_AREA_WIDTH),
    offsetMs,
    label: `${errorTitle(error)} at +${formatDuration(offsetMs)}${note}`,
  };
}

function unlinkedReason(spanId: string | null, received: ReadonlySet<string>): string {
  if (spanId === null) return '';
  return received.has(spanId)
    ? `, on resource span ${spanId}, hidden with resource spans`
    : `, on span ${spanId}, which wasn’t received`;
}

function windowPct(offsetMs: number, window: TimeWindow): number {
  return window.total > 0 ? Math.min(100, Math.max(0, (offsetMs / window.total) * 100)) : 0;
}

function centredWithin(leftPct: number, width: string): string {
  return `clamp(0px, calc(${leftPct}% - ${width} / 2), calc(100% - ${width}))`;
}

function errorTitle(error: TraceError): string {
  const type = error.exception_type ?? 'Error';
  return error.message ? `${type}: ${error.message}` : type;
}

function errorSummary(markers: ErrorMarker[]): string {
  const count = `${markers.length} ${markers.length === 1 ? 'error' : 'errors'}`;
  return `${count}: ${markers.map((marker) => marker.label).join('; ')}`;
}

function sameEventId(a: string, b: string): boolean {
  const normalize = (id: string) => id.replaceAll('-', '').toLowerCase();
  return normalize(a) === normalize(b);
}

function isInMenu(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest('[role="menu"]') !== null;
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
