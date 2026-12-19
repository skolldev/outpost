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

import { Clipboard } from '../../core/clipboard';
import { RELEASE_PAGE } from '../../core/release-link';
import { API_BASE } from '../../core/api-base';
import { Feedback } from '../../core/feedback';
import { GlobalFilters } from '../../core/filters';
import { logContextParams, traceLogsParams } from '../../core/log-context';
import { LogRecord, TraceDetail } from '../../core/models';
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
import { LEVEL_COLOR, LevelBadge, resolveLevel } from '../../shared/level-badge';
import { ProjectLegend } from '../../shared/project-legend';
import { HELP_SHORTCUT, ShortcutsHelp } from '../../shared/shortcuts-help';
import { formatDuration, PRECISE_TIMESTAMP, projectColor } from '../../shared/ui';
import { SpanDataLink, spanData } from './span-data';
import { traceWaterfall, WaterfallRow } from './trace-waterfall';

interface TraceRelease {
  projectId: number;
  version: string;
  params: Params;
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
  private readonly clipboard = inject(Clipboard);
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

  readonly waterfall = computed(() =>
    traceWaterfall(this.trace() ?? NO_TRACE, { showResources: this.showResources() }),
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
    if (span) this.revealSpan(span);
    this.pageTitle.name(`${this.waterfall().rows[0]?.title ?? trace.trace_id} · Trace`);
    const firstError = this.waterfall().errorTargets[0];
    if (!span && firstError) {
      this.revealSpan(firstError.spanKey);
      this.url.set({ span: firstError.spanKey }, { replaceUrl: true });
    }
    this.focusWaterfallOnArrival(span || firstError?.spanKey || null);
  }

  readonly collapsed = signal<ReadonlySet<string>>(new Set());

  readonly visibleRows = computed(() => this.waterfall().visible(this.collapsed()));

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

  readonly activeUnlinkedError = signal(0);

  readonly unlinkedFocusIndex = computed(() =>
    Math.min(this.activeUnlinkedError(), this.waterfall().unlinkedErrors.length - 1),
  );

  onUnlinkedErrorKeydown(event: KeyboardEvent, index: number): void {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const last = this.waterfall().unlinkedErrors.length - 1;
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

  markerLeft(leftPct: number): string {
    return centredWithin(leftPct, ERROR_MARKER_WIDTH);
  }

  hitAreaLeft(leftPct: number): string {
    return centredWithin(leftPct, ERROR_HIT_AREA_WIDTH);
  }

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

  logRecordLink(record: LogRecord): Params {
    return this.filters.linkParams(logContextParams(record));
  }

  readonly errorCount = computed(() => this.trace()?.errors.length ?? 0);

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
    return key ? (this.waterfall().rows.find((row) => row.key === key) ?? null) : null;
  });

  readonly missingSpan = computed<string | null>(() => {
    const key = this.spanId();
    if (!key || !this.trace()) return null;
    return this.waterfall().locate(key) === 'not-received' ? key : null;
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
    const next = this.waterfall().nextErrorSpan(this.activeKey() ?? this.selected()?.key ?? null);
    if (next) this.goToErrorSpan(next);
  }

  private revealSpan(key: string): void {
    if (this.waterfall().locate(key) === 'hidden-resource') this.showResources.set(true);
  }

  private expandAncestors(key: string): void {
    const next = new Set(this.collapsed());
    for (const parent of this.waterfall().ancestorsOf(key)) next.delete(parent);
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
    } else if (command === 'nextError' && this.waterfall().errorTargets.length > 0) {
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
    void this.clipboard.copy(id, 'trace id').then((copied) => {
      if (!copied) {
        this.feedback.error('Couldn’t copy the trace ID.');
        return;
      }
      this.traceIdCopied.set(true);
      clearTimeout(this.copiedReset);
      this.copiedReset = setTimeout(() => this.traceIdCopied.set(false), COPIED_FEEDBACK_MS);
    });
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
    return [key, ...this.waterfall().ancestorsOf(key)].find((k) => this.rowElement(k)) ?? null;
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
    if (selected && this.waterfall().locate(selected.key) !== 'shown') {
      this.url.set({ span: '' });
    }
  }

  levelColor(level: string): string {
    return LEVEL_COLOR[resolveLevel(level)];
  }

  dataEntries(row: WaterfallRow): DataEntry[] {
    return spanData(row, this.trace()?.errors ?? []).map(({ key, value, epochMs, link }) =>
      epochMs === null
        ? { key, value, raw: null, link: link && this.dataLink(link) }
        : {
            key,
            value: formatDate(epochMs, PRECISE_TIMESTAMP, this.locale),
            raw: value,
            link: null,
          },
    );
  }

  private releaseParams(projectId: number, version: string): Params {
    return this.filters.linkParams({ project: [projectId], release: version });
  }

  private dataLink(link: SpanDataLink): DataEntry['link'] {
    switch (link.kind) {
      case 'release':
        return {
          commands: [RELEASE_PAGE],
          params: this.releaseParams(link.projectId, link.version),
        };
      case 'transaction':
        return { commands: ['/traces'], params: this.filters.linkParams({ name: link.name }) };
      case 'event':
        return {
          commands: ['/issues', link.issueId],
          params: this.filters.linkParams({ event: link.eventId }),
        };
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
    title: 'Trace waterfall',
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

const NO_TRACE: TraceDetail = { trace_id: '', transactions: [], spans: [], errors: [], logs: [] };
const COPIED_FEEDBACK_MS = 1500;
const ERROR_MARKER_WIDTH = '0.5rem';
const ERROR_HIT_AREA_WIDTH = '1.5rem';

function centredWithin(leftPct: number, width: string): string {
  return `clamp(0px, calc(${leftPct}% - ${width} / 2), calc(100% - ${width}))`;
}

function isInMenu(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest('[role="menu"]') !== null;
}

function isNotFound(error: unknown): boolean {
  return error instanceof HttpErrorResponse && error.status === 404;
}
