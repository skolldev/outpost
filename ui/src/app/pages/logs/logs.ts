import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  afterRenderEffect,
  ElementRef,
  inject,
  LOCALE_ID,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { httpResource } from '@angular/common/http';
import { DatePipe, formatDate, LowerCasePipe } from '@angular/common';
import { Params, RouterLink } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { NgIconComponent, provideIcons } from '@ng-icons/core';
import { lucideListFilter, lucideWaypoints, lucideX } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmButtonGroup } from '@spartan-ng/helm/button-group';
import { HlmInput } from '@spartan-ng/helm/input';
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

import { Api } from '../../core/api';
import { API_BASE } from '../../core/api-base';
import { latestValue } from '../../core/latest-value';
import { GlobalFilters, environmentPhrase, widerRange } from '../../core/filters';
import { CONTEXT_PADDINGS, ContextPadding } from '../../core/log-context';
import { keysetList } from '../../core/keyset-list';
import { LogFilters, LogPage, LogRecord, LogTimeline } from '../../core/models';
import { toQueryParams } from '../../core/query-params';
import { Session } from '../../core/session';
import { ParamCodec, param, urlSearch, urlState } from '../../core/url-state';
import { FilterChip, FilterChips } from '../../shared/filter-chips';
import { LevelBadge } from '../../shared/level-badge';
import { LogTimelineChart, TimelineWindow } from '../../shared/log-timeline';
import {
  FieldFilter,
  formatAttr,
  isFilterable,
  isFilterableKey,
  isRecordField,
  keySuggestions,
  parseAttr,
  valueSuggestions,
} from './attribute-filters';
import { LogRelated } from './log-related';

interface DetailEntry {
  key: string;
  text: string;
  filterable: boolean;
}

const BASE = API_BASE;
const LIVE_BUFFER = 500;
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
    LogTimelineChart,
    LogRelated,
    NgIconComponent,
    HlmButton,
    HlmButtonGroup,
    HlmInput,
    HlmBadge,
    HlmSwitch,
    HlmTableImports,
    HlmEmpty,
    HlmEmptyHeader,
    HlmEmptyTitle,
    HlmEmptyDescription,
    HlmEmptyContent,
  ],
  providers: [provideIcons({ lucideListFilter, lucideWaypoints, lucideX })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  templateUrl: './logs.html',
})
export class LogsPage {
  private readonly api = inject(Api);
  readonly filters = inject(GlobalFilters);
  readonly session = inject(Session);

  readonly allLevels = ['trace', 'debug', 'info', 'warn', 'error', 'fatal'];
  readonly liveBuffer = LIVE_BUFFER;

  private readonly url = urlState({
    level: param.strings(),
    trace_id: param.string(),
    release: param.string(),
    attr: ATTR,
    window: WINDOW,
    context: param.string(),
    at: param.string(),
    pad: param.number(),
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
  readonly search = urlSearch();

  private readonly contextId = this.url.select('context');
  private readonly contextAt = this.url.select('at');
  private readonly contextPad = this.url.select('pad');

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

  readonly filterChips = computed<FilterChip[]>(() =>
    [
      ...(this.traceId() ? [{ key: 'trace_id', value: this.traceId() }] : []),
      ...(this.release() ? [{ key: 'release', value: this.release() }] : []),
      ...this.attributeFilters(),
    ].map(({ key, value }) => ({ key, label: key, value })),
  );

  readonly live = signal(false);
  private wasLive = false;
  readonly expanded = signal<ReadonlySet<string>>(new Set());
  readonly copiedId = signal<string | null>(null);

  readonly builderOpen = signal(false);
  readonly draftKey = signal('');
  readonly draftValue = signal('');
  readonly keySuggestions = computed(() => keySuggestions(this.logs()));
  readonly valueSuggestions = computed(() => valueSuggestions(this.logs(), this.draftKey().trim()));
  readonly canSubmitDraft = computed(() => isFilterableKey(this.draftKey().trim()));
  private readonly keyInput = viewChild<ElementRef<HTMLInputElement>>('keyInput');

  private readonly baseFilters = computed<LogFilters>(() => ({
    project: this.filters.project(),
    environment: this.filters.environments(),
    level: this.selectedLevels(),
    query: this.search.query(),
    trace_id: this.traceId(),
    release: this.release(),
    attr: formatAttr(this.attributeFilters()),
  }));

  private readonly timelineFilters = computed<LogFilters>(() => ({
    ...this.baseFilters(),
    from: this.filters.from(),
  }));

  private readonly liveTailReconnectKey = computed(() =>
    JSON.stringify({
      ...this.timelineFilters(),
      window: this.window(),
    }),
  );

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
    this.live() || this.contextTarget()
      ? undefined
      : { url: `${BASE}/logs/timeline`, params: toQueryParams<LogFilters>(this.timelineFilters()) },
  );

  readonly timelineData = latestValue(this.timeline);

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

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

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

  readonly emptyTitle = computed(() => {
    const matched = [
      ...(this.hasSearch() ? [`“${this.search.query()}”`] : []),
      ...(this.hasFilters() ? ['the current filters'] : []),
    ];
    const match = matched.length > 0 ? `match ${matched.join(' and ')}` : null;
    const where = environmentPhrase(this.filters.environments());
    const when = this.window() ? 'in the selected time window' : this.filters.rangePhrase();
    return `${['No log records', match, where, when].filter(Boolean).join(' ')}.`;
  });

  constructor() {
    effect(() => this.keyInput()?.nativeElement.focus());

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

    effect((onCleanup) => {
      if (!this.live()) return;
      this.liveTailReconnectKey();
      if (this.wasLive) this.logs.set([]);
      this.wasLive = true;
      const source = new EventSource(this.api.logTailUrl(untracked(() => this.baseFilters())));
      source.onmessage = (message: MessageEvent<string>) => {
        let record: LogRecord;
        try {
          record = JSON.parse(message.data) as LogRecord;
        } catch {
          return;
        }
        this.logs.update((list) => [record, ...list].slice(0, LIVE_BUFFER));
      };
      onCleanup(() => source.close());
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
    return { project: this.filters.project(), environment: this.filters.environments() };
  }

  contextLink(seconds: number): Params {
    const target = this.contextTarget()!;
    return this.filters.linkParams({ context: target.id, at: target.at, pad: seconds });
  }

  fullListLink(): Params {
    const target = this.contextTarget()!;
    return this.filters.linkParams({ window: `${target.from}..${target.to}` });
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
    if (this.live()) {
      this.logs.set([]);
      this.wasLive = false;
    } else if (this.window()) {
      this.url.set({ window: null });
    }
    this.live.set(!this.live());
  }

  toggleLevel(level: string): void {
    const levels = this.selectedLevels().includes(level)
      ? this.selectedLevels().filter((l) => l !== level)
      : [...this.selectedLevels(), level];
    this.url.set({ level: levels });
  }

  openBuilder(): void {
    this.builderOpen.set(true);
  }

  closeBuilder(): void {
    this.builderOpen.set(false);
    this.draftKey.set('');
    this.draftValue.set('');
  }

  submitDraft(): void {
    if (!this.canSubmitDraft()) return;
    this.addFilter(this.draftKey().trim(), this.draftValue().trim());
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

  detailEntries(record: LogRecord): DetailEntry[] {
    const fields: DetailEntry[] = [
      { key: 'trace_id', text: record.trace_id, filterable: true },
      { key: 'span_id', text: record.span_id, filterable: false },
      { key: 'release', text: record.release, filterable: true },
      {
        key: 'severity',
        text: record.severity_number === null ? null : String(record.severity_number),
        filterable: false,
      },
    ].filter((entry): entry is DetailEntry => entry.text !== null);
    const attributes = Object.entries(record.attributes).map(([key, value]) => ({
      key,
      text: typeof value === 'object' ? JSON.stringify(value) : String(value),
      filterable: isFilterable(value) && isFilterableKey(key),
    }));
    return [...fields, ...attributes];
  }

  copyJson(record: LogRecord): void {
    void navigator.clipboard.writeText(JSON.stringify(record, null, 2)).then(() => {
      this.copiedId.set(record.id);
      setTimeout(() => this.copiedId.set(null), 1500);
    });
  }
}
