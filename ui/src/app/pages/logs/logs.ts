import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  ElementRef,
  inject,
  Injector,
  linkedSignal,
  afterNextRender,
  LOCALE_ID,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { httpResource } from '@angular/common/http';
import { DatePipe, formatDate, formatNumber, LowerCasePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { NgIconComponent, provideIcons } from '@ng-icons/core';
import {
  lucideChevronRight,
  lucideChevronsDownUp,
  lucideChevronsUpDown,
  lucideWaypoints,
} from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmButtonGroup } from '@spartan-ng/helm/button-group';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmKbd } from '@spartan-ng/helm/kbd';
import { HlmBadge } from '@spartan-ng/helm/badge';
import { HlmSwitch } from '@spartan-ng/helm/switch';
import { HlmTableImports } from '@spartan-ng/helm/table';
import {
  HlmEmpty,
  HlmEmptyHeader,
  HlmEmptyTitle,
  HlmEmptyDescription,
  HlmEmptyContent,
} from '@spartan-ng/helm/empty';

import { API_BASE } from '../../core/api-base';
import { latestValue } from '../../core/latest-value';
import { valueOr } from '../../core/value-or';
import { GlobalFilters, environmentPhrase, widerRange } from '../../core/filters';
import { traceLogsParams } from '../../core/log-context';
import { keysetList } from '../../core/keyset-list';
import { LogFilters, LogPage, LogRecord, LogTimeline } from '../../core/models';
import { Preferences } from '../../core/preferences';
import { ProjectsStore } from '../../core/projects';
import { toQueryParams } from '../../core/query-params';
import { Session } from '../../core/session';
import { ParamCodec, param, urlSearch, urlState } from '../../core/url-state';
import { FilterChip, FilterChips } from '../../shared/filter-chips';
import { LEVEL_COLOR, LevelBadge, resolveLevel } from '../../shared/level-badge';
import { ProjectLabel } from '../../shared/project-label';
import { ariaKeys, keyLabel } from '../../shared/keyboard';
import { LogTimelineChart, TimelineWindow } from '../../shared/log-timeline';
import { ShortcutsHelp } from '../../shared/shortcuts-help';
import {
  equalityWinsPerKey,
  FieldFilter,
  formatAttr,
  isRecordField,
  parseAttr,
  parseAttrNot,
  splitByExclusion,
  withFilter,
} from './attribute-filters';
import { ClippedText } from './clipped-text';
import { logContext } from './log-context-view';
import { LogContextBar } from './log-context-bar';
import { LogFilterBuilder } from './log-filter-builder';
import { LivePause, liveTail } from './live-tail';
import { LOG_KEYS, logKeyboard, ROW_TOGGLE } from './log-keyboard';
import { LEVEL_KEYS, LOG_LEVELS, LogLevel } from './log-levels';
import { COPY_FEEDBACK_MS, LogRecordDetail } from './log-record-detail';

interface ChartLayout {
  slim: boolean;
  card: string;
  header: string;
  title: string;
  toggleLabel: string;
  toggleIcon: string;
}

const CHART_LAYOUTS: Record<'full' | 'slim', ChartLayout> = {
  full: {
    slim: false,
    card: 'px-3 pt-1.5 pb-2',
    header: 'mb-1 flex items-center gap-2',
    title: '',
    toggleLabel: 'Collapse the volume chart to a strip',
    toggleIcon: 'lucideChevronsDownUp',
  },
  slim: {
    slim: true,
    card: 'flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-1.5',
    header: 'contents',
    title: 'shrink-0 max-sm:sr-only',
    toggleLabel: 'Expand the volume chart',
    toggleIcon: 'lucideChevronsUpDown',
  },
};

const BASE = API_BASE;

const MINUTE_MS = 60_000;
const SECOND_MS = 1000;

interface TraceCoverage {
  shown: number;
  total: number;
}

const formatFilters = (filters: FieldFilter[]) => (filters.length ? formatAttr(filters) : null);

const ATTR: ParamCodec<FieldFilter[]> = { parse: parseAttr, format: formatFilters };

const ATTR_NOT: ParamCodec<FieldFilter[]> = { parse: parseAttrNot, format: formatFilters };

const WINDOW: ParamCodec<TimelineWindow | null> = {
  parse: (raw) => {
    const [from, to] = (raw[0] ?? '').split('..');
    if (!from || !to) return null;
    const bounds = [Date.parse(from), Date.parse(to)];
    if (bounds.some(Number.isNaN) || bounds[0] >= bounds[1]) return null;
    return { from, to };
  },
  format: (selection) => (selection ? `${selection.from}..${selection.to}` : null),
};

@Component({
  selector: 'app-logs',
  imports: [
    DatePipe,
    LowerCasePipe,
    RouterLink,
    FormsModule,
    FilterChips,
    LevelBadge,
    ProjectLabel,
    LogTimelineChart,
    LogFilterBuilder,
    LogRecordDetail,
    LogContextBar,
    ClippedText,
    NgIconComponent,
    ShortcutsHelp,
    HlmButton,
    HlmButtonGroup,
    HlmInput,
    HlmKbd,
    HlmBadge,
    HlmSwitch,
    HlmTableImports,
    HlmEmpty,
    HlmEmptyHeader,
    HlmEmptyTitle,
    HlmEmptyDescription,
    HlmEmptyContent,
  ],
  providers: [
    provideIcons({
      lucideChevronRight,
      lucideChevronsDownUp,
      lucideChevronsUpDown,
      lucideWaypoints,
    }),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'flex min-h-0 flex-1 flex-col',
    '(document:keydown)': 'keyboard.onKeydown($event)',
  },
  templateUrl: './logs.html',
})
export class LogsPage {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  readonly filters = inject(GlobalFilters);
  readonly session = inject(Session);
  private readonly projects = inject(ProjectsStore);
  private readonly preferences = inject(Preferences);

  readonly levelKeys = LOG_LEVELS.map((level) => ({
    level,
    shortcut: LEVEL_KEYS[level],
    color: LEVEL_COLOR[resolveLevel(level)],
  }));
  readonly allLevelsKey = LOG_KEYS.allLevels;

  readonly showProject = computed(
    () => this.projects.severalProjects() && this.filters.project().length !== 1,
  );
  readonly columnCount = computed(() => (this.showProject() ? 5 : 4));

  readonly keys = LOG_KEYS;
  readonly ariaKeys = ariaKeys;
  readonly keyLabel = keyLabel;
  private readonly searchBox = viewChild<ElementRef<HTMLInputElement>>('searchBox');
  private readonly tableContainer = viewChild<ElementRef<HTMLElement>>('tableContainer');
  private readonly filterBuilder = viewChild(LogFilterBuilder);

  private readonly url = urlState({
    level: param.strings(),
    trace_id: param.string(),
    release: param.string(),
    attr: ATTR,
    attr_not: ATTR_NOT,
    window: WINDOW,
    live: param.flag(),
    context: param.string(),
    at: param.string(),
    pad: param.number(),
    back: param.string(),
  });

  readonly selectedLevels = this.url.select('level');
  readonly traceId = this.url.select('trace_id');
  readonly release = this.url.select('release');
  private readonly equalFilters = this.url.select('attr');
  private readonly excludedFilters = this.url.select('attr_not');
  readonly attributeFilters = computed(() =>
    equalityWinsPerKey(this.equalFilters(), this.excludedFilters()),
  );
  readonly window = this.url.select('window');
  private readonly locale = inject(LOCALE_ID);

  readonly windowLabel = computed(() => {
    const selection = this.window();
    if (!selection) return null;
    const from = Date.parse(selection.from);
    const to = Date.parse(selection.to);
    const time = to - from < MINUTE_MS ? 'HH:mm:ss.SSS' : 'HH:mm:ss';
    const sameDay = formatDate(from, 'yMMdd', this.locale) === formatDate(to, 'yMMdd', this.locale);
    return `${formatDate(from, `MMM d, ${time}`, this.locale)} – ${formatDate(
      to,
      sameDay ? time : `MMM d, ${time}`,
      this.locale,
    )}`;
  });
  readonly windowChip = computed<FilterChip[]>(() => {
    const label = this.windowLabel();
    return label
      ? [
          {
            key: 'window',
            value: label,
            removeLabel: 'Clear the selected time window',
          },
        ]
      : [];
  });
  readonly search = urlSearch();

  readonly context = logContext({
    id: this.url.select('context'),
    at: this.url.select('at'),
    pad: this.url.select('pad'),
    back: this.url.select('back'),
    levels: this.selectedLevels,
    query: this.search.query,
    pageParams: this.url.params,
    host: this.host.nativeElement,
  });

  readonly filterChips = computed<FilterChip[]>(() =>
    [
      ...(this.traceId() ? [{ key: 'trace_id', value: this.traceId() }] : []),
      ...(this.release() ? [{ key: 'release', value: this.release() }] : []),
      ...this.attributeFilters(),
    ].map(attributeChip),
  );

  readonly live = this.url.select('live');
  private readonly scrolledDown = signal(false);
  readonly expanded = signal<ReadonlySet<string>>(new Set());
  readonly announcement = signal('');
  readonly filterStops = signal<ReadonlyMap<string, string>>(new Map());

  private readonly baseFilters = computed<LogFilters>(() => ({
    project: this.filters.project(),
    environment: this.filters.environments(),
    level: this.selectedLevels(),
    query: this.search.query(),
    trace_id: this.traceId(),
    release: this.release(),
    attr: formatAttr(splitByExclusion(this.attributeFilters()).equal),
    attr_not: formatAttr(splitByExclusion(this.attributeFilters()).excluded),
  }));

  private readonly tracePage = httpResource<LogPage>(() => {
    const traceId = this.traceId();
    if (!traceId || this.live() || this.context.target()) return undefined;
    return { url: `${BASE}/logs`, params: toQueryParams<LogFilters>({ trace_id: traceId }) };
  });

  private readonly wholeTracePage = valueOr(this.tracePage, undefined);

  private readonly traceTotal = computed(() => {
    const page = this.wholeTracePage();
    return page && !page.next_cursor ? page.logs.length : null;
  });

  private readonly timelineFilters = computed<LogFilters>(() => ({
    ...this.baseFilters(),
    from: this.filters.from(),
  }));

  private readonly list = keysetList<LogPage, LogRecord>({
    request: () => {
      if (this.live() || this.context.target()) return undefined;
      return { url: `${BASE}/logs`, params: toQueryParams<LogFilters>(this.currentFilters()) };
    },
    items: (page) => page.logs,
  });

  private readonly timeline = httpResource<LogTimeline>(() =>
    this.live() || this.context.target() || this.traceId()
      ? undefined
      : { url: `${BASE}/logs/timeline`, params: toQueryParams<LogFilters>(this.timelineFilters()) },
  );

  readonly timelineData = latestValue(this.timeline);

  readonly traceCoverage = computed<TraceCoverage | null>(() => {
    const total = this.traceTotal();
    const listComplete = !this.loading() && !this.failed() && !this.nextCursor();
    if (total === null || !listComplete) return null;
    const shown = this.logs().length;
    return shown < total ? { shown, total } : null;
  });

  readonly traceLogsParams = traceLogsParams;

  readonly logs = this.list.items;
  readonly loading = computed(() =>
    this.context.target() ? this.context.older.loading() : this.list.loading(),
  );
  readonly nextCursor = computed(() =>
    this.context.target() ? this.context.older.nextCursor() : this.list.nextCursor(),
  );
  readonly failed = computed(() =>
    this.context.target() ? this.context.older.failed() : this.list.failed(),
  );
  private readonly leavingContext = linkedSignal<{ inContext: boolean; loading: boolean }, boolean>(
    {
      source: () => ({ inContext: !!this.context.target(), loading: this.list.loading() }),
      computation: (now, before) => now.inContext || (!!before?.value && now.loading),
    },
  );

  readonly olderRows = computed(() =>
    this.leavingContext() ? this.context.older.rows() : this.logs(),
  );

  readonly rows = computed(() => (this.context.target() ? this.context.rows() : this.olderRows()));

  readonly showFailed = computed(() => this.failed() && this.rows().length === 0);

  readonly showEmpty = computed(
    () =>
      this.rows().length === 0 &&
      !this.loading() &&
      !this.live() &&
      !this.failed() &&
      !this.context.target(),
  );

  private readonly chartExpected = computed(
    () => !this.live() && !this.context.target() && !this.traceId(),
  );

  private readonly chartTotal = computed(() => {
    const data = this.timelineData();
    if (!data || !this.chartExpected()) return null;
    const bucketMs = data.bucket_seconds * SECOND_MS;
    const origin = Date.parse(data.from);
    const selection = this.window();
    const from = selection ? Date.parse(selection.from) : origin;
    const to = selection ? Date.parse(selection.to) : Infinity;
    const onGrid = (ms: number) => ms >= origin && (ms - origin) % bucketMs === 0;
    if (selection && !(onGrid(from) && onGrid(to))) return null;
    return data.buckets
      .filter((bucket) => {
        const start = Date.parse(bucket.start);
        return start >= from && start < to;
      })
      .reduce((sum, bucket) => sum + Object.values(bucket.counts).reduce((a, n) => a + n, 0), 0);
  });

  readonly count = computed<string | null>(() => {
    if (this.live() || this.showFailed()) return null;
    if (this.chartExpected() && this.timeline.isLoading()) return null;
    const total = this.chartTotal();
    if (total !== null) return this.recordCount(total);
    if (this.loading()) return null;
    const shown = this.logs().length;
    if (this.nextCursor()) return `${formatNumber(shown, this.locale)}+ log records`;
    return this.recordCount(shown);
  });

  private recordCount(count: number): string {
    return count === 1 ? '1 log record' : `${formatNumber(count, this.locale)} log records`;
  }

  readonly failureDetail = computed(() => {
    const failure = this.context.target() ? this.context.older.failure() : this.list.failure();
    switch (failure?.kind) {
      case 'http':
        return `The Outpost server answered the log search with HTTP ${failure.status}. Try again in a moment.`;
      case 'unreadable':
        return 'The Outpost server’s answer to the log search couldn’t be read. Try again in a moment.';
      default:
        return 'The Outpost server sent no response to the log search. Check your connection, then try again.';
    }
  });

  private readonly paused = computed<LivePause | null>(() => {
    if (this.scrolledDown()) return 'scrolled-down';
    return this.rows().some((record) => this.expanded().has(record.id)) ? 'record-open' : null;
  });

  readonly tail = liveTail({
    enabled: this.live,
    filters: this.baseFilters,
    paused: this.paused,
    rows: this.list.items,
  });

  readonly hasSearch = computed(() => this.search.query().trim() !== '');

  readonly hasFilters = computed(
    () => this.selectedLevels().length > 0 || this.filterChips().length > 0,
  );

  readonly isNarrowed = computed(
    () =>
      this.hasSearch() ||
      this.hasFilters() ||
      !!this.window() ||
      this.filters.environments().length > 0,
  );

  readonly widenTo = computed(() => (this.window() ? null : widerRange(this.filters.range())));

  readonly noVolume = computed(() => {
    const data = this.timelineData();
    return (
      !!data &&
      data.buckets.every((bucket) => Object.values(bucket.counts).every((count) => count === 0))
    );
  });

  private readonly emptyUnnarrowedRange = computed(() => this.noVolume() && !this.isNarrowed());

  readonly chartDisplay = this.preferences.logChart;

  readonly chartLayout = computed(
    () => CHART_LAYOUTS[this.chartDisplay() === 'slim' ? 'slim' : 'full'],
  );

  readonly showChart = computed(
    () =>
      !this.live() &&
      !this.context.target() &&
      !this.traceId() &&
      !this.emptyUnnarrowedRange() &&
      this.chartDisplay() !== 'hidden',
  );

  readonly showWindowChip = computed(() => !this.live() && !!this.window());

  readonly keyboard = logKeyboard({
    host: this.host.nativeElement,
    searchBox: this.searchBox,
    filterBuilder: this.filterBuilder,
    context: this.context,
    rows: this.rows,
    loading: this.loading,
    showChart: this.showChart,
    toggleLevel: (level) => this.toggleLevel(level),
    showAllLevels: () => this.showAllLevels(),
    toggleLive: () => this.toggleLive(),
  });

  toggleChartSize(): void {
    this.preferences.setLogChart(this.chartDisplay() === 'slim' ? 'full' : 'slim');
  }

  private readonly scopePhrase = computed(() => {
    const matched = [
      ...(this.hasSearch() ? [`“${this.search.query()}”`] : []),
      ...(this.hasFilters() ? ['the current filters'] : []),
    ];
    const match = matched.length > 0 ? `match ${matched.join(' and ')}` : null;
    const where = environmentPhrase(this.filters.environments());
    const when = this.window() ? 'in the selected time window' : this.filters.rangePhrase();
    return [match, where, when].filter(Boolean).join(' ');
  });

  readonly endOfResults = computed(
    () =>
      this.context.endOfResults() ??
      `${['No older log records', this.scopePhrase()].filter(Boolean).join(' ')}.`,
  );

  readonly emptyTitle = computed(
    () => `${['No log records', this.scopePhrase()].filter(Boolean).join(' ')}.`,
  );

  readonly resultAnnouncement = computed(() => (this.showEmpty() ? this.emptyTitle() : ''));

  constructor() {
    let expandedFor: string | null = null;
    effect(() => {
      const id = this.context.target()?.id ?? null;
      if (!id) return;
      untracked(() => {
        if (this.live()) this.toggleLive();
        if (expandedFor !== id) this.expanded.set(new Set([id]));
        expandedFor = id;
      });
    });

    let lastScope: string | null = null;
    effect(() => {
      const scope = JSON.stringify([
        this.filters.project(),
        this.filters.environments(),
        this.filters.range(),
      ]);
      const changed = lastScope !== null && lastScope !== scope;
      lastScope = scope;
      if (changed && untracked(() => this.window())) {
        untracked(() => this.url.set({ window: null }));
      }
    });
  }

  private currentFilters(): LogFilters {
    const selection = this.window();
    return {
      ...this.baseFilters(),
      from: selection ? selection.from : this.filters.from(),
      to: selection ? selection.to : undefined,
    };
  }

  selectWindow(selection: TimelineWindow | null): void {
    this.url.set({ window: selection });
  }

  loadMore(): void {
    if (this.context.target()) this.context.older.loadMore();
    else this.list.loadMore();
  }

  retry(): void {
    if (this.context.target()) this.context.older.retry();
    else this.list.retry();
  }

  clearFilters(): void {
    this.url.set({ level: [], trace_id: '', release: '', attr: [], attr_not: [] });
  }

  showAllEnvironments(): void {
    this.filters.setEnvironments([]);
  }

  toggleLive(): void {
    this.url.set({ live: !this.live() });
  }

  reconnect(): void {
    this.tail.reconnect();
    this.afterRender(() =>
      this.host.nativeElement.querySelector<HTMLElement>('[role="switch"]')?.focus(),
    );
  }

  showPending(): void {
    this.tail.flush();
    const container = this.tableContainer()?.nativeElement;
    if (container) container.scrollTop = 0;
    this.scrolledDown.set(false);
    this.keyboard.focusFirstRecord();
  }

  onTableScroll(event: Event): void {
    this.scrolledDown.set((event.target as HTMLElement).scrollTop > 1);
  }

  toggleLevel(level: LogLevel): void {
    const levels = this.selectedLevels().includes(level)
      ? this.selectedLevels().filter((l) => l !== level)
      : [...this.selectedLevels(), level];
    this.url.set({ level: levels });
  }

  showAllLevels(): void {
    this.url.set({ level: [] });
  }

  private afterRender(focus: () => void): void {
    afterNextRender(focus, { injector: this.injector });
  }

  announce(message: string): void {
    this.announcement.set(message);
    setTimeout(() => this.announcement.set(''), COPY_FEEDBACK_MS);
  }

  rememberFilterStop(id: string, key: string): void {
    this.filterStops.update((stops) => new Map(stops).set(id, key));
  }

  addFilter(filter: FieldFilter): void {
    if (isRecordField(filter.key)) {
      this.url.set({ [filter.key]: filter.value });
      return;
    }
    this.setAttributeFilters(withFilter(this.attributeFilters(), filter));
  }

  removeFilter(chipKey: string): void {
    if (isRecordField(chipKey)) {
      this.url.set({ [chipKey]: '' });
      return;
    }
    this.setAttributeFilters(
      this.attributeFilters().filter((filter) => attributeChip(filter).key !== chipKey),
    );
  }

  private setAttributeFilters(filters: readonly FieldFilter[]): void {
    const { equal, excluded } = splitByExclusion(filters);
    this.url.set({ attr: equal, attr_not: excluded });
  }

  toggleExpanded(id: string): void {
    const expanded = new Set(this.expanded());
    if (!expanded.delete(id)) {
      expanded.add(id);
    }
    this.expanded.set(expanded);
  }

  toggleFromRow(event: MouseEvent): void {
    if ((event.target as Element).closest('a, button')) return;
    if (window.getSelection()?.toString()) return;
    const toggle = (event.currentTarget as Element).querySelector<HTMLButtonElement>(ROW_TOGGLE);
    toggle?.focus();
    toggle?.click();
  }
}

function attributeChip({ key, value, excluded }: FieldFilter): FilterChip {
  if (!excluded) return { key, label: key, value };
  return {
    key: JSON.stringify(['≠', key, value]),
    label: key,
    op: '≠',
    value,
    removeLabel: `Remove ${key} ≠ ${value} filter`,
  };
}
