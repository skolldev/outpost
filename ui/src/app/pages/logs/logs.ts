import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  afterRenderEffect,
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
import { Params, RouterLink } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { NgIconComponent, provideIcons } from '@ng-icons/core';
import {
  lucideChevronRight,
  lucideChevronsDownUp,
  lucideChevronsUpDown,
  lucideListFilter,
  lucidePlus,
  lucideWaypoints,
  lucideX,
} from '@ng-icons/lucide';
import { HlmButton, buttonVariants } from '@spartan-ng/helm/button';
import { HlmButtonGroup } from '@spartan-ng/helm/button-group';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmLabel } from '@spartan-ng/helm/label';
import { HlmPopoverImports } from '@spartan-ng/helm/popover';
import { provideBrnPopoverDefaultOptions } from '@spartan-ng/brain/popover';
import { HlmAutocompleteImports } from '@spartan-ng/helm/autocomplete';
import { HlmKbd } from '@spartan-ng/helm/kbd';
import { HlmBadge } from '@spartan-ng/helm/badge';
import { HlmSwitch } from '@spartan-ng/helm/switch';
import { hlm } from '@spartan-ng/helm/utils';
import { HlmTableImports } from '@spartan-ng/helm/table';
import {
  HlmEmpty,
  HlmEmptyHeader,
  HlmEmptyTitle,
  HlmEmptyDescription,
  HlmEmptyContent,
} from '@spartan-ng/helm/empty';

import { Api } from '../../core/api';
import { API_BASE } from '../../core/api-base';
import { latestValue } from '../../core/latest-value';
import { valueOr } from '../../core/value-or';
import { GlobalFilters, environmentPhrase, widerRange } from '../../core/filters';
import {
  CONTEXT_PADDINGS,
  ContextPadding,
  decodeBack,
  encodeBack,
  traceLogsParams,
} from '../../core/log-context';
import { keysetList } from '../../core/keyset-list';
import { LogFilters, LogPage, LogRecord, LogTimeline } from '../../core/models';
import { Preferences } from '../../core/preferences';
import { ProjectsStore } from '../../core/projects';
import { RangeHold } from '../../core/range-hold';
import { toQueryParams } from '../../core/query-params';
import { Session } from '../../core/session';
import { ParamCodec, param, urlSearch, urlState } from '../../core/url-state';
import { FilterChip, FilterChips } from '../../shared/filter-chips';
import { LEVEL_COLOR, LevelBadge, resolveLevel } from '../../shared/level-badge';
import { ProjectLabel } from '../../shared/project-label';
import {
  Shortcut,
  ShortcutGroup,
  ariaKeys,
  commandFor,
  isPageShortcut,
  keyLabel,
  matches,
} from '../../shared/keyboard';
import { LogTimelineChart, TIMELINE_SHORTCUTS, TimelineWindow } from '../../shared/log-timeline';
import { HELP_SHORTCUT, ShortcutsHelp } from '../../shared/shortcuts-help';
import {
  FieldFilter,
  formatAttr,
  isFilterable,
  isFilterableKey,
  isRecordField,
  isSdkKey,
  keySuggestions,
  suggestionsMatching,
  parseAttr,
  valueSuggestions,
} from './attribute-filters';
import { ClippedText } from './clipped-text';
import { LogRelated, RELATED_KEYS, RelatedCommand } from './log-related';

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

interface DetailEntry {
  key: string;
  text: string;
  filterable: boolean;
  note?: string;
}

const BASE = API_BASE;
const LIVE_BUFFER = 500;
const COPY_FEEDBACK_MS = 1500;
const ARRIVAL_TICK_MS = 5000;
export const LIVE_TAIL_HOLD = 'Live tail ignores the time range';

export type LiveConnection = 'connecting' | 'open' | 'reconnecting' | 'closed';

type FocusReturn = { kind: 'record'; id: string } | { kind: 'results'; from: Element };

interface CopyOutcome {
  readonly id: string;
  readonly copied: boolean;
}
const MINUTE_MS = 60_000;
const SECOND_MS = 1000;

interface ContextTarget {
  id: string;
  at: string;
  atMs: number;
  padding: ContextPadding;
  wider: ContextPadding[];
  from: string;
  boundary: string;
  to: string;
}

const iso = (ms: number) => new Date(ms).toISOString();

interface ContextProject {
  id: number;
  name: string;
  pressed: 'all' | 'only' | null;
}

interface TraceCoverage {
  shown: number;
  total: number;
}

const ATTR: ParamCodec<FieldFilter[]> = {
  parse: (raw) => parseAttr(raw),
  format: (filters) => (filters.length ? formatAttr(filters) : null),
};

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
    LogRelated,
    ClippedText,
    NgIconComponent,
    ShortcutsHelp,
    HlmButton,
    HlmButtonGroup,
    HlmInput,
    HlmLabel,
    HlmPopoverImports,
    HlmAutocompleteImports,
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
    provideBrnPopoverDefaultOptions({ role: null }),
    provideIcons({
      lucideChevronRight,
      lucideChevronsDownUp,
      lucideChevronsUpDown,
      lucideListFilter,
      lucidePlus,
      lucideWaypoints,
      lucideX,
    }),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col', '(document:keydown)': 'onKeydown($event)' },
  templateUrl: './logs.html',
})
export class LogsPage {
  private readonly api = inject(Api);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  readonly filters = inject(GlobalFilters);
  readonly session = inject(Session);
  private readonly projects = inject(ProjectsStore);
  private readonly preferences = inject(Preferences);
  private readonly rangeHold = inject(RangeHold);

  readonly levelKeys = LEVELS.map((level) => ({
    level,
    shortcut: LEVEL_KEYS[level],
    color: LEVEL_COLOR[resolveLevel(level)],
  }));
  readonly allLevelsKey = LOG_KEYS.allLevels;

  readonly showProject = computed(
    () => this.projects.severalProjects() && this.filters.project().length !== 1,
  );
  readonly columnCount = computed(() => (this.showProject() ? 5 : 4));
  readonly liveBuffer = LIVE_BUFFER;

  readonly shortcutsOpen = signal(false);
  readonly shortcuts = computed<readonly ShortcutGroup[]>(() => {
    const inContext = !!this.contextTarget();
    return [
      {
        title: 'Logs',
        shortcuts: inContext
          ? [...RECORD_SHORTCUTS, ...SEARCH_SHORTCUTS]
          : [...RECORD_SHORTCUTS, LOG_KEYS.addFilter, ...SEARCH_SHORTCUTS, LOG_KEYS.liveTail],
      },
      LEVEL_SHORTCUTS,
      ...(inContext ? [this.contextShortcuts()] : []),
      ...(this.showChart() ? [TIMELINE_SHORTCUTS] : []),
      { title: 'Help', shortcuts: [LOG_KEYS.help] },
    ];
  });
  private readonly contextShortcuts = computed<ShortcutGroup>(() => ({
    title: 'Context',
    shortcuts: this.contextTarget()?.wider.length
      ? [LOG_KEYS.widenContext, LOG_KEYS.leaveContext]
      : [LOG_KEYS.leaveContext],
  }));
  readonly keys = LOG_KEYS;
  readonly attributeFilterClass = hlm(
    buttonVariants({ variant: 'ghost', size: 'icon-xs' }),
    'shrink-0 text-muted-foreground hover:text-foreground',
  );
  readonly ariaKeys = ariaKeys;
  readonly keyLabel = keyLabel;
  private readonly searchBox = viewChild<ElementRef<HTMLInputElement>>('searchBox');
  private readonly tableContainer = viewChild<ElementRef<HTMLElement>>('tableContainer');

  private readonly url = urlState({
    level: param.strings(),
    trace_id: param.string(),
    release: param.string(),
    attr: ATTR,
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
  readonly attributeFilters = this.url.select('attr');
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

  private readonly contextId = this.url.select('context');
  private readonly contextAt = this.url.select('at');
  private readonly contextPad = this.url.select('pad');
  private readonly contextBack = this.url.select('back');

  readonly contextTarget = computed<ContextTarget | null>(
    () => {
      const id = this.contextId();
      const at = this.contextAt();
      const atMs = Date.parse(at);
      if (!id || Number.isNaN(atMs)) return null;
      const index = Math.max(
        0,
        CONTEXT_PADDINGS.findIndex((padding) => padding.seconds === this.contextPad()),
      );
      const padding = CONTEXT_PADDINGS[index];
      const padMs = padding.seconds * SECOND_MS;
      return {
        id,
        at,
        atMs,
        padding,
        wider: CONTEXT_PADDINGS.slice(index + 1),
        from: iso(atMs - padMs),
        boundary: iso(atMs + 1),
        to: iso(atMs + padMs),
      };
    },
    { equal: (a, b) => JSON.stringify(a) === JSON.stringify(b) },
  );

  readonly contextLabel = computed(() => {
    const target = this.contextTarget();
    return target
      ? `${target.padding.label} around ${formatDate(target.atMs, 'MMM d, HH:mm:ss.SSS', this.locale)}`
      : null;
  });

  readonly contextScopeLabel = computed(
    () => environmentPhrase(this.filters.environments()) ?? 'in all environments',
  );

  private readonly targetProjectId = linkedSignal<
    { target: string | undefined; seen: number | undefined },
    number | null
  >({
    source: () => {
      const target = this.contextTarget()?.id;
      return { target, seen: this.logs().find((record) => record.id === target)?.project_id };
    },
    computation: (source, previous) =>
      source.seen ?? (previous && previous.source.target === source.target ? previous.value : null),
  });

  readonly contextProject = computed<ContextProject | null>(() => {
    const target = this.contextTarget();
    if (!target || !this.projects.severalProjects()) return null;
    const selected = this.filters.project();
    const id = this.targetProjectId() ?? (selected.length === 1 ? selected[0] : null);
    if (id === null) return null;
    return {
      id,
      name: this.projects.name(id),
      pressed:
        selected.length === 0 ? 'all' : selected.length === 1 && selected[0] === id ? 'only' : null,
    };
  });

  readonly backForContextLinks = computed(() => {
    if (this.contextTarget()) return this.contextBack() || null;
    return (
      encodeBack({
        ...this.filters.linkParams(),
        ...this.url.params(),
        query: this.search.query(),
      }) || null
    );
  });

  readonly leaveContextLink = computed<Params>(() => {
    const back = this.contextBack();
    return back ? decodeBack(back) : this.filters.linkParams();
  });

  readonly filterChips = computed<FilterChip[]>(() =>
    [
      ...(this.traceId() ? [{ key: 'trace_id', value: this.traceId() }] : []),
      ...(this.release() ? [{ key: 'release', value: this.release() }] : []),
      ...this.attributeFilters(),
    ].map(({ key, value }) => ({ key, label: key, value })),
  );

  readonly live = this.url.select('live');
  private liveKey: string | null = null;
  readonly connection = signal<LiveConnection>('connecting');
  private readonly reconnects = signal(0);
  readonly liveBoundary = signal<string | null>(null);
  readonly pending = signal<readonly LogRecord[]>([]);
  private readonly lastArrival = signal<number | null>(null);
  private readonly now = signal(Date.now());
  private readonly scrolledDown = signal(false);
  readonly expanded = signal<ReadonlySet<string>>(new Set());
  readonly copyOutcome = signal<CopyOutcome | null>(null);
  readonly announcement = signal('');
  private readonly filterStops = signal<ReadonlyMap<string, string>>(new Map());
  private readonly focusReturn = signal<FocusReturn | null>(null);

  readonly builderOpen = signal(false);
  readonly draftKey = signal('');
  readonly draftValue = signal('');
  private readonly builderRecord = signal<LogRecord | null>(null);
  private readonly builderRecordEntries = computed(() => {
    const record = this.builderRecord();
    return record ? this.filterableEntries(record) : [];
  });
  readonly keySuggestions = computed(() => {
    const own = this.builderRecordEntries().map((entry) => entry.key);
    return [...own, ...keySuggestions(this.logs()).filter((key) => !own.includes(key))];
  });
  readonly valueSuggestions = computed(() => valueSuggestions(this.logs(), this.draftKey().trim()));
  private readonly draftValueField = viewChild('draftValueField', {
    read: ElementRef<HTMLElement>,
  });
  readonly matchingKeys = computed(() =>
    suggestionsMatching(this.keySuggestions(), this.draftKey()),
  );
  readonly matchingValues = computed(() =>
    suggestionsMatching(this.valueSuggestions(), this.draftValue()),
  );
  readonly canSubmitDraft = computed(
    () => isFilterableKey(this.draftKey().trim()) && this.draftValue().trim() !== '',
  );

  private readonly baseFilters = computed<LogFilters>(() => ({
    project: this.filters.project(),
    environment: this.filters.environments(),
    level: this.selectedLevels(),
    query: this.search.query(),
    trace_id: this.traceId(),
    release: this.release(),
    attr: formatAttr(this.attributeFilters()),
  }));

  private readonly tracePage = httpResource<LogPage>(() => {
    const traceId = this.traceId();
    if (!traceId || this.live() || this.contextTarget()) return undefined;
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

  private readonly liveTailReconnectKey = computed(() => JSON.stringify(this.baseFilters()));

  private readonly list = keysetList<LogPage, LogRecord>({
    request: () => {
      if (this.live()) return undefined;
      const target = this.contextTarget();
      const filters = target
        ? { ...this.contextScope(), from: target.from, to: target.boundary }
        : this.currentFilters();
      return { url: `${BASE}/logs`, params: toQueryParams<LogFilters>(filters) };
    },
    items: (page) => page.logs,
  });

  private readonly newer = keysetList<LogPage, LogRecord>({
    request: () => {
      const target = this.contextTarget();
      if (!target) return undefined;
      const filters: LogFilters = {
        ...this.contextScope(),
        from: target.boundary,
        to: target.to,
        order: 'asc',
      };
      return { url: `${BASE}/logs`, params: toQueryParams<LogFilters>(filters) };
    },
    items: (page) => page.logs,
  });

  private readonly timeline = httpResource<LogTimeline>(() =>
    this.live() || this.contextTarget() || this.traceId()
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
  readonly loading = this.list.loading;
  readonly nextCursor = this.list.nextCursor;
  readonly failed = this.list.failed;
  readonly newerCursor = this.newer.nextCursor;
  readonly newerLoading = this.newer.loading;
  readonly newerFailed = this.newer.failed;

  readonly rows = computed(() =>
    this.contextTarget() ? [...this.newer.items()].reverse().concat(this.logs()) : this.logs(),
  );

  readonly contextFiltered = computed(() => this.selectedLevels().length > 0 || this.hasSearch());

  readonly targetMissing = computed(() => {
    const target = this.contextTarget();
    return (
      !!target &&
      !this.loading() &&
      !this.failed() &&
      !this.logs().some((record) => record.id === target.id)
    );
  });

  readonly showFailed = computed(() => this.failed() && this.rows().length === 0);

  readonly showEmpty = computed(
    () =>
      this.rows().length === 0 &&
      !this.loading() &&
      !this.live() &&
      !this.failed() &&
      !this.contextTarget(),
  );

  private readonly chartExpected = computed(
    () => !this.live() && !this.contextTarget() && !this.traceId(),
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
    const failure = this.list.failure();
    switch (failure?.kind) {
      case 'http':
        return `The Outpost server answered the log search with HTTP ${failure.status}. Try again in a moment.`;
      case 'unreadable':
        return 'The Outpost server’s answer to the log search couldn’t be read. Try again in a moment.';
      default:
        return 'The Outpost server sent no response to the log search. Check your connection, then try again.';
    }
  });

  readonly paused = computed(
    () => this.scrolledDown() || this.logs().some((record) => this.expanded().has(record.id)),
  );

  readonly liveStatus = computed(() => {
    switch (this.connection()) {
      case 'connecting':
        return 'Connecting…';
      case 'reconnecting':
        return 'Reconnecting…';
      case 'closed':
        return 'Disconnected';
      case 'open':
        if (!this.paused()) return 'Streaming';
        return this.scrolledDown() ? 'Held while scrolled down' : 'Held while a record is open';
    }
  });

  readonly liveTone = computed(() => {
    switch (this.connection()) {
      case 'open':
        return this.paused() ? 'var(--muted-foreground)' : 'var(--level-success)';
      case 'closed':
        return 'var(--level-error)';
      default:
        return 'var(--level-warn)';
    }
  });

  readonly lastArrivalLabel = computed(() => {
    const at = this.lastArrival();
    if (at === null) return this.connection() === 'open' ? 'no records yet' : null;
    return `last record ${sinceLabel(this.now() - at)}`;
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
      !this.contextTarget() &&
      !this.traceId() &&
      !this.emptyUnnarrowedRange() &&
      this.chartDisplay() !== 'hidden',
  );

  readonly showWindowChip = computed(() => !this.live() && !!this.window());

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

  readonly endOfResults = computed(() => {
    const target = this.contextTarget();
    if (target) return `No older log records within ${target.padding.label}.`;
    return `${['No older log records', this.scopePhrase()].filter(Boolean).join(' ')}.`;
  });

  readonly emptyTitle = computed(
    () => `${['No log records', this.scopePhrase()].filter(Boolean).join(' ')}.`,
  );

  readonly resultAnnouncement = computed(() => (this.showEmpty() ? this.emptyTitle() : ''));

  constructor() {
    let expandedFor: string | null = null;
    effect(() => {
      const id = this.contextTarget()?.id ?? null;
      if (!id) return;
      untracked(() => {
        if (this.live()) this.toggleLive();
        if (expandedFor !== id) this.expanded.set(new Set([id]));
        expandedFor = id;
      });
    });

    let scrolledTo: string | null = null;
    afterRenderEffect(() => {
      const target = this.contextTarget();
      if (!target) {
        scrolledTo = null;
        return;
      }
      const view = `${target.id}|${target.padding.seconds}`;
      const settled = !this.loading() && !this.newerLoading();
      if (scrolledTo === view || !settled || !this.rows().some((r) => r.id === target.id)) return;
      scrolledTo = view;
      this.host.nativeElement
        .querySelector('tr[aria-current="true"]')
        ?.scrollIntoView?.({ block: 'center' });
    });

    afterRenderEffect(() => {
      const pending = this.focusReturn();
      if (!pending || this.loading() || this.newerLoading()) return;
      const left = pending.kind === 'record' ? !this.contextTarget() : !pending.from.isConnected;
      if (!left) return;
      this.focusReturn.set(null);
      const active = document.activeElement;
      if (active && active !== document.body) return;
      this.focusResults(pending.kind === 'record' ? pending.id : null);
    });

    effect((onCleanup) => {
      if (!this.live()) {
        untracked(() => this.leaveLive());
        return;
      }
      const key = this.liveTailReconnectKey();
      this.reconnects();
      untracked(() => this.enterLive(key));
      const source = new EventSource(this.api.logTailUrl(untracked(() => this.baseFilters())));
      source.onopen = () => this.connection.set('open');
      source.onerror = () =>
        this.connection.set(source.readyState === EventSource.CLOSED ? 'closed' : 'reconnecting');
      source.onmessage = (message: MessageEvent<string>) => {
        let record: LogRecord;
        try {
          record = JSON.parse(message.data) as LogRecord;
        } catch {
          return;
        }
        this.receive(record);
      };
      onCleanup(() => source.close());
    });

    effect((onCleanup) => {
      if (!this.live()) return;
      onCleanup(this.rangeHold.hold(LIVE_TAIL_HOLD));
      this.now.set(Date.now());
      const tick = setInterval(() => this.now.set(Date.now()), ARRIVAL_TICK_MS);
      onCleanup(() => clearInterval(tick));
    });

    effect(() => {
      if (this.live() && !this.paused() && this.pending().length > 0) {
        untracked(() => this.flushPending());
      }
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

  private contextScope(): LogFilters {
    return {
      project: this.filters.project(),
      environment: this.filters.environments(),
      level: this.selectedLevels(),
      query: this.search.query(),
    };
  }

  private contextFilterParams(): Params {
    return { level: this.selectedLevels(), query: this.search.query() || undefined };
  }

  contextLink(seconds: number): Params {
    const target = this.contextTarget()!;
    return this.filters.linkParams({
      ...this.contextFilterParams(),
      context: target.id,
      at: target.at,
      pad: seconds,
      back: this.contextBack() || undefined,
    });
  }

  fullListLink(): Params {
    const target = this.contextTarget()!;
    return this.filters.linkParams({
      ...this.contextFilterParams(),
      window: `${target.from}..${target.to}`,
    });
  }

  sameTraceAsTarget(record: LogRecord): boolean {
    const target = this.contextTarget();
    if (!target || record.id === target.id || !record.trace_id) return false;
    return this.logs().some((r) => r.id === target.id && r.trace_id === record.trace_id);
  }

  loadNewer(): void {
    this.newer.loadMore();
  }

  retryNewer(): void {
    this.newer.retry();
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
    this.list.loadMore();
  }

  retry(): void {
    this.list.retry();
  }

  clearFilters(): void {
    this.url.set({ level: [], trace_id: '', release: '', attr: [] });
  }

  showAllEnvironments(): void {
    this.filters.setEnvironments([]);
  }

  toggleLive(): void {
    this.url.set({ live: !this.live() });
  }

  reconnect(): void {
    this.reconnects.update((count) => count + 1);
    this.afterRender(() =>
      this.host.nativeElement.querySelector<HTMLElement>('[role="switch"]')?.focus(),
    );
  }

  showPending(): void {
    this.flushPending();
    const container = this.tableContainer()?.nativeElement;
    if (container) container.scrollTop = 0;
    this.scrolledDown.set(false);
    this.afterRender(() => this.rowToggles()[0]?.focus());
  }

  onTableScroll(event: Event): void {
    this.scrolledDown.set((event.target as HTMLElement).scrollTop > 1);
  }

  private enterLive(key: string): void {
    if (this.liveKey !== null && this.liveKey !== key) {
      this.clearLiveRows();
    } else if (this.liveKey === null) {
      this.liveBoundary.set(this.logs()[0]?.id ?? null);
    }
    this.liveKey = key;
    this.connection.set('connecting');
  }

  private leaveLive(): void {
    if (this.liveKey === null) return;
    this.liveKey = null;
    this.clearLiveRows();
  }

  private clearLiveRows(): void {
    this.logs.set([]);
    this.pending.set([]);
    this.liveBoundary.set(null);
    this.lastArrival.set(null);
  }

  private receive(record: LogRecord): void {
    const at = Date.now();
    this.now.set(at);
    this.lastArrival.set(at);
    const target = untracked(this.paused) ? this.pending : this.logs;
    target.update((list) => [record, ...list].slice(0, LIVE_BUFFER));
  }

  private flushPending(): void {
    const arrivals = this.pending();
    this.pending.set([]);
    this.logs.update((list) => [...arrivals, ...list].slice(0, LIVE_BUFFER));
  }

  toggleLevel(level: string): void {
    const levels = this.selectedLevels().includes(level)
      ? this.selectedLevels().filter((l) => l !== level)
      : [...this.selectedLevels(), level];
    this.url.set({ level: levels });
  }

  showAllLevels(): void {
    this.url.set({ level: [] });
  }

  onBuilderState(state: 'open' | 'closed'): void {
    if (state === 'open') this.builderOpen.set(true);
    else this.closeBuilder();
  }

  updateDraftKey(key: string): void {
    const filledIn = this.builderRecordValue(this.draftKey());
    this.draftKey.set(key);
    const value = this.draftValue();
    if (value === '' || value === filledIn) this.draftValue.set(this.builderRecordValue(key) ?? '');
  }

  private builderRecordValue(key: string): string | undefined {
    return this.builderRecordEntries().find((entry) => entry.key === key.trim())?.text;
  }

  private openBuilderFrom(record: LogRecord | null): void {
    this.builderRecord.set(record);
    this.builderOpen.set(true);
  }

  focusDraftValue(): void {
    this.draftValueField()?.nativeElement.querySelector('input')?.focus();
  }

  submitDraft(): void {
    if (!this.canSubmitDraft()) return;
    this.addFilter(this.draftKey().trim(), this.draftValue().trim());
  }

  private closeBuilder(): void {
    this.builderOpen.set(false);
    this.builderRecord.set(null);
    this.draftKey.set('');
    this.draftValue.set('');
  }

  private afterRender(focus: () => void): void {
    afterNextRender(focus, { injector: this.injector });
  }

  addFilter(key: string, value: string): void {
    if (!isFilterableKey(key)) return;
    this.closeBuilder();
    if (isRecordField(key)) {
      this.url.set({ [key]: value });
      return;
    }
    const others = this.attributeFilters().filter((filter) => filter.key !== key);
    this.url.set({ attr: [...others, { key, value }] });
  }

  removeFilter(key: string): void {
    if (isRecordField(key)) {
      this.url.set({ [key]: '' });
      return;
    }
    this.url.set({ attr: this.attributeFilters().filter((filter) => filter.key !== key) });
  }

  toggleExpanded(id: string): void {
    const expanded = new Set(this.expanded());
    if (!expanded.delete(id)) {
      expanded.add(id);
    }
    this.expanded.set(expanded);
  }

  readonly hasLineBreak = hasLineBreak;

  detailEntries(record: LogRecord): DetailEntry[] {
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
      .map(([key, value]) => ({
        key,
        text: typeof value === 'object' ? JSON.stringify(value) : String(value),
        filterable: isFilterable(value) && isFilterableKey(key),
      }));
    return [
      ...fields,
      ...attributes.filter((entry) => !isSdkKey(entry.key)),
      ...attributes.filter((entry) => isSdkKey(entry.key)),
    ];
  }

  private filterableEntries(record: LogRecord): DetailEntry[] {
    return this.detailEntries(record).filter((entry) => entry.filterable);
  }

  filterStop(record: LogRecord): string | null {
    const keys = this.filterableEntries(record).map((entry) => entry.key);
    const remembered = this.filterStops().get(record.id);
    return remembered !== undefined && keys.includes(remembered) ? remembered : (keys[0] ?? null);
  }

  rememberFilterStop(id: string, key: string): void {
    if (this.filterStops().get(id) === key) return;
    this.filterStops.update((stops) => new Map(stops).set(id, key));
  }

  moveFilterFocus(event: KeyboardEvent): void {
    const button = event.currentTarget as HTMLButtonElement;
    const buttons = [
      ...(button
        .closest('dl')
        ?.querySelectorAll<HTMLButtonElement>('button[data-attribute-filter]') ?? []),
    ];
    const index = buttons.indexOf(button);
    const next = filterListIndex(event.key, index, buttons.length);
    if (next === null) return;
    event.preventDefault();
    buttons[next].focus();
  }

  toggleFromRow(event: MouseEvent): void {
    if ((event.target as Element).closest('a, button')) return;
    if (window.getSelection()?.toString()) return;
    const toggle = (event.currentTarget as Element).querySelector<HTMLButtonElement>(
      'button[data-log-toggle]',
    );
    toggle?.focus();
    toggle?.click();
  }

  copyLabel(id: string): string {
    const outcome = this.copyOutcome();
    if (outcome?.id !== id) return 'Copy JSON';
    return outcome.copied ? 'Copied' : 'Couldn’t copy';
  }

  copyJson(record: LogRecord): void {
    const text = JSON.stringify(record, null, 2);
    const written = navigator.clipboard
      ? navigator.clipboard.writeText(text)
      : Promise.reject(new Error('Clipboard unavailable'));
    void written.then(
      () => this.reportCopy({ id: record.id, copied: true }),
      () => this.reportCopy({ id: record.id, copied: false }),
    );
  }

  private reportCopy(outcome: CopyOutcome): void {
    this.copyOutcome.set(outcome);
    this.announcement.set(
      outcome.copied
        ? 'Copied the log record as JSON.'
        : 'Couldn’t copy: the browser blocked clipboard access.',
    );
    setTimeout(() => {
      this.copyOutcome.set(null);
      this.announcement.set('');
    }, COPY_FEEDBACK_MS);
  }

  onKeydown(event: KeyboardEvent): void {
    if (
      event.target === this.searchBox()?.nativeElement &&
      matches(LOG_KEYS.fromSearch, event.key)
    ) {
      event.preventDefault();
      this.focusRow(1);
      return;
    }
    if (!isPageShortcut(event) || this.shortcutsOpen()) return;
    const command = commandFor(event.key, LOG_KEYS) ?? commandFor(event.key, LEVEL_KEYS);
    const action = command && this.actionFor(command, event.key);
    if (!action) return;
    event.preventDefault();
    action();
  }

  private actionFor(command: LogCommand | Level, key: string): (() => void) | null {
    if (isLevel(command)) return () => this.toggleLevel(command);
    switch (command) {
      case 'search': {
        const box = this.searchBox()?.nativeElement;
        return box ? () => box.focus() : null;
      }
      case 'help':
        return () => this.shortcutsOpen.set(true);
      case 'nextRecord':
      case 'previousRecord':
        return isLetterKey(key) || this.focusedRow() >= 0
          ? () => this.focusRow(command === 'nextRecord' ? 1 : -1)
          : null;
      case 'allLevels':
        return () => this.showAllLevels();
      case 'addFilter':
        return this.contextTarget() || this.builderOpen()
          ? null
          : () => this.openBuilderFrom(this.focusedRecord());
      case 'liveTail':
        return this.contextTarget() ? null : () => this.toggleLive();
      case 'toggle': {
        const toggle = this.rowToggles()[this.focusedRow()];
        return toggle ? () => toggle.click() : null;
      }
      case 'openTrace':
      case 'openContext':
      case 'openIssue':
        return this.follow(this.relatedLink(command));
      case 'widenContext':
        return this.follow(this.contextControl('a[data-widen-context]'));
      case 'leaveContext':
        return this.follow(this.contextControl('a[data-leave-context]'));
      default:
        return null;
    }
  }

  returnFocusToTarget(event: MouseEvent): void {
    const target = this.contextTarget();
    const opensElsewhere = event.ctrlKey || event.metaKey || event.shiftKey || event.altKey;
    if (target && !opensElsewhere) this.focusReturn.set({ kind: 'record', id: target.id });
  }

  focusResultsAfter(event: Event): void {
    this.focusReturn.set({ kind: 'results', from: event.currentTarget as Element });
  }

  private focusResults(recordId: string | null): void {
    const toggles = this.rowToggles();
    const toggle = toggles.find((t) => t.dataset['recordId'] === recordId) ?? toggles[0];
    (toggle ?? this.searchBox()?.nativeElement)?.focus();
  }

  private follow(link: HTMLElement | null | undefined): (() => void) | null {
    return link ? () => link.click() : null;
  }

  private contextControl(selector: string): HTMLElement | null {
    return this.contextTarget() ? this.host.nativeElement.querySelector(selector) : null;
  }

  private relatedLink(command: RelatedCommand): HTMLElement | null | undefined {
    return this.currentDetail()?.querySelector<HTMLElement>(
      `a[data-related-shortcut="${command}"]`,
    );
  }

  private currentDetail(): HTMLElement | null {
    const active = document.activeElement;
    const host = this.host.nativeElement;
    if (active instanceof HTMLButtonElement && active.matches('button[data-log-toggle]')) {
      const detailId = active.getAttribute('aria-controls');
      return detailId ? host.querySelector(`[id="${detailId}"]`) : null;
    }
    const focusedDetail = active?.closest<HTMLElement>('tr[data-log-detail]');
    if (focusedDetail && host.contains(focusedDetail)) return focusedDetail;
    const details = host.querySelectorAll<HTMLElement>('tr[data-log-detail]');
    return details.length === 1 ? details[0] : null;
  }

  private rowToggles(): HTMLButtonElement[] {
    return [
      ...this.host.nativeElement.querySelectorAll<HTMLButtonElement>('button[data-log-toggle]'),
    ];
  }

  private focusedRecord(): LogRecord | null {
    const id = this.rowToggles()[this.focusedRow()]?.dataset['recordId'];
    return this.rows().find((record) => record.id === id) ?? null;
  }

  private focusedRow(): number {
    return this.rowToggles().indexOf(document.activeElement as HTMLButtonElement);
  }

  private focusRow(step: 1 | -1): void {
    const toggles = this.rowToggles();
    if (toggles.length === 0) return;
    const current = this.focusedRow();
    const next =
      current < 0
        ? step > 0
          ? 0
          : toggles.length - 1
        : Math.min(Math.max(current + step, 0), toggles.length - 1);
    toggles[next].focus();
  }
}

function sinceLabel(elapsedMs: number): string {
  const seconds = Math.max(0, Math.floor(elapsedMs / SECOND_MS));
  if (seconds < 10) return 'just now';
  if (seconds < 60) return `${Math.floor(seconds / 10) * 10} s ago`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min ago`;
  return 'over an hour ago';
}

function filterListIndex(key: string, index: number, count: number): number | null {
  switch (key) {
    case 'ArrowDown':
      return Math.min(index + 1, count - 1);
    case 'ArrowUp':
      return Math.max(index - 1, 0);
    case 'Home':
      return 0;
    case 'End':
      return count - 1;
    default:
      return null;
  }
}

function hasLineBreak(text: string): boolean {
  return text.trim().includes('\n');
}

function isLetterKey(key: string): boolean {
  return key.length === 1;
}

const LEVEL_KEYS = {
  trace: { keys: ['1'], action: 'Show or hide trace' },
  debug: { keys: ['2'], action: 'Show or hide debug' },
  info: { keys: ['3'], action: 'Show or hide info' },
  warn: { keys: ['4'], action: 'Show or hide warn' },
  error: { keys: ['5'], action: 'Show or hide error' },
  fatal: { keys: ['6'], action: 'Show or hide fatal' },
} as const satisfies Record<string, Shortcut>;

type Level = keyof typeof LEVEL_KEYS;

const LEVELS = Object.keys(LEVEL_KEYS) as Level[];

function isLevel(command: string): command is Level {
  return Object.hasOwn(LEVEL_KEYS, command);
}

const LOG_KEYS = {
  nextRecord: { keys: ['j', 'ArrowDown'], action: 'Next log record' },
  previousRecord: { keys: ['k', 'ArrowUp'], action: 'Previous log record' },
  toggle: { keys: ['Enter', 'o'], action: 'Expand or collapse the log record' },
  search: { keys: ['/'], action: 'Search' },
  fromSearch: { keys: ['ArrowDown'], action: 'From search to the first log record' },
  allLevels: { keys: ['0'], action: 'All levels' },
  liveTail: { keys: ['l'], action: 'Turn live tail on or off' },
  addFilter: { keys: ['f'], action: 'Add filter' },
  ...RELATED_KEYS,
  widenContext: { keys: [']'], action: 'Widen the context' },
  leaveContext: { keys: ['Escape'], action: 'Leave context' },
  help: HELP_SHORTCUT,
} as const satisfies Record<string, Shortcut>;

type LogCommand = keyof typeof LOG_KEYS;

const RECORD_SHORTCUTS: readonly Shortcut[] = [
  LOG_KEYS.nextRecord,
  LOG_KEYS.previousRecord,
  LOG_KEYS.toggle,
  LOG_KEYS.openTrace,
  LOG_KEYS.openContext,
  LOG_KEYS.openIssue,
];

const SEARCH_SHORTCUTS: readonly Shortcut[] = [LOG_KEYS.search, LOG_KEYS.fromSearch];

const LEVEL_SHORTCUTS: ShortcutGroup = {
  title: 'Levels',
  shortcuts: [...LEVELS.map((level) => LEVEL_KEYS[level]), LOG_KEYS.allLevels],
};
