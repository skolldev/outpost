import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  ElementRef,
  inject,
  linkedSignal,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { httpResource } from '@angular/common/http';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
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
} from '@spartan-ng/helm/empty';
import { HlmSpinner } from '@spartan-ng/helm/spinner';

import { Api } from '../../core/api';
import { API_BASE } from '../../core/api-base';
import { GlobalFilters } from '../../core/filters';
import { keysetList } from '../../core/keyset-list';
import { LogFilters, LogPage, LogRecord, LogTimeline } from '../../core/models';
import { toQueryParams } from '../../core/query-params';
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

const BASE = API_BASE;
const LIVE_BUFFER = 500;

/** Field filters as repeated `attr=key=value` params, one chip per key. */
const ATTR: ParamCodec<FieldFilter[]> = {
  parse: (raw) => parseAttr(raw),
  format: (filters) => (filters.length ? formatAttr(filters) : null),
};

/**
 * The brush selection as `window=<fromISO>..<toISO>`, kept as one opaque URL param
 * rather than split into `GlobalFilters` (ADR 0011). Anything else reads as no
 * selection, since the list request, the chart and the clear chip's `DatePipe` all
 * handle malformed input badly.
 */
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

/** Logs page: Kibana-lite filterable stream with SSE live tail. */
@Component({
  selector: 'app-logs',
  imports: [
    DatePipe,
    FormsModule,
    FilterChips,
    LevelBadge,
    LogTimelineChart,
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
    HlmSpinner,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  templateUrl: './logs.html',
})
export class LogsPage {
  private readonly api = inject(Api);
  readonly filters = inject(GlobalFilters);

  readonly allLevels = ['trace', 'debug', 'info', 'warn', 'error', 'fatal'];
  readonly liveBuffer = LIVE_BUFFER;

  // Page-local filter state lives in the URL (shareable), like everywhere else.
  private readonly url = urlState({
    level: param.strings(),
    trace_id: param.string(),
    release: param.string(),
    attr: ATTR,
    window: WINDOW,
  });

  readonly selectedLevels = this.url.select('level');
  readonly traceId = this.url.select('trace_id');
  readonly release = this.url.select('release');
  readonly attributeFilters = this.url.select('attr');
  readonly window = this.url.select('window');
  readonly search = urlSearch();

  /** Every active field filter as one chip each — columns and Attributes alike. */
  readonly filterChips = computed<FilterChip[]>(() =>
    [
      ...(this.traceId() ? [{ key: 'trace_id', value: this.traceId() }] : []),
      ...(this.release() ? [{ key: 'release', value: this.release() }] : []),
      ...this.attributeFilters(),
    ].map(({ key, value }) => ({ key, label: key, value })),
  );

  readonly live = signal(false);
  // True once live streaming has started, so a filter change while live clears the buffer but entering live does not.
  private wasLive = false;
  readonly expanded = signal<ReadonlySet<string>>(new Set());
  readonly copiedId = signal<string | null>(null);

  // Add-filter builder; suggestions come from already-loaded records, so they're free but incomplete.
  readonly builderOpen = signal(false);
  readonly draftKey = signal('');
  readonly draftValue = signal('');
  readonly keySuggestions = computed(() => keySuggestions(this.logs()));
  readonly valueSuggestions = computed(() => valueSuggestions(this.logs(), this.draftKey().trim()));
  readonly canSubmitDraft = computed(() => isFilterableKey(this.draftKey().trim()));
  private readonly keyInput = viewChild<ElementRef<HTMLInputElement>>('keyInput');

  /**
   * Filters shared by the list, timeline and SSE tail requests, minus time bounds.
   * Every input changes only when its own value does, so a brush drag — which only
   * moves `window` — leaves this, and with it the chart request, alone (ADR 0011).
   */
  private readonly baseFilters = computed<LogFilters>(() => ({
    project: this.filters.project(),
    environment: this.filters.environments(),
    level: this.selectedLevels(),
    query: this.search.query(),
    trace_id: this.traceId(),
    release: this.release(),
    attr: formatAttr(this.attributeFilters()),
  }));

  /**
   * The chart's filters: the global range, deliberately not the brush — feeding the
   * selection back in would collapse the chart onto it on every drag (ADR 0011).
   */
  private readonly timelineFilters = computed<LogFilters>(() => ({
    ...this.baseFilters(),
    from: this.filters.from(),
  }));

  /** Everything the stream is filtered by; a live tail reconnects when it changes. */
  private readonly filterKey = computed(() =>
    JSON.stringify({
      ...this.timelineFilters(),
      window: this.window(),
    }),
  );

  // Live mode owns `logs` via SSE; returning undefined here keeps the list idle (no fetch, no spinner) until live ends.
  private readonly list = keysetList<LogPage, LogRecord>({
    request: () =>
      this.live()
        ? undefined
        : { url: `${BASE}/logs`, params: toQueryParams<LogFilters>(this.currentFilters()) },
    items: (page) => page.logs,
  });

  // Separate resource from the list's — refetches on cursor/brush, neither of which the chart needs; idle while live.
  private readonly timeline = httpResource<LogTimeline>(() =>
    this.live()
      ? undefined
      : { url: `${BASE}/logs/timeline`, params: toQueryParams<LogFilters>(this.timelineFilters()) },
  );

  /**
   * The last chart that loaded, held while a filter change refetches. A new request
   * puts the resource back to `loading` with no value, which would unmount the chart
   * and redraw it a moment later. An error or going idle still clears it.
   */
  readonly timelineData = linkedSignal<
    { loading: boolean; value: LogTimeline | undefined },
    LogTimeline | undefined
  >({
    source: () => ({
      loading: this.timeline.isLoading(),
      value: this.timeline.hasValue() ? this.timeline.value() : undefined,
    }),
    computation: (next, previous) => (next.loading ? (previous?.value ?? next.value) : next.value),
  });

  readonly logs = this.list.items;
  readonly loading = this.list.loading;
  readonly nextCursor = this.list.nextCursor;

  constructor() {
    effect(() => this.keyInput()?.nativeElement.focus());

    // SSE live tail: prepends new records while live.
    effect((onCleanup) => {
      if (!this.live()) return;
      this.filterKey(); // reconnect when filters change
      // Reconnect (filter change while live) clears stale buffered records; entering live keeps what the resource already fetched.
      if (this.wasLive) this.logs.set([]);
      this.wasLive = true;
      // Base filters only: a tail has no window, and `currentFilters` would race the brush-clearing navigation and bind to a stale window.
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

    // Scope change makes the brush meaningless (selection outside new range empties the stream); skip the first run so a shared URL's selection survives.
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

  /**
   * The list's filters. A brush selection replaces the range-derived `from` and
   * supplies `to` outright — it's the window, not an added bound.
   */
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

  toggleLive(): void {
    // Leaving live: drop the buffer; the list's request comes back, so it starts again from page one on its own.
    if (this.live()) {
      this.logs.set([]);
      this.wasLive = false;
    } else if (this.window()) {
      // Entering live: a closed past window contradicts a live tail, and the SSE endpoint ignores time bounds anyway, so clear the selection.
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

  /** Typed text is trimmed here, not in `addFilter`: a clicked value is already exactly what a record holds. */
  submitDraft(): void {
    if (!this.canSubmitDraft()) return;
    this.addFilter(this.draftKey().trim(), this.draftValue().trim());
  }

  /**
   * Narrows the stream to records whose field equals `value` exactly (ADR-0018 —
   * textual equality). One chip per key: a second value replaces the first rather
   * than ANDing.
   */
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

  attrEntries(record: LogRecord): { key: string; text: string; filterable: boolean }[] {
    return Object.entries(record.attributes).map(([key, value]) => ({
      key,
      text: typeof value === 'object' ? JSON.stringify(value) : String(value),
      filterable: isFilterable(value) && isFilterableKey(key),
    }));
  }

  copyJson(record: LogRecord): void {
    void navigator.clipboard.writeText(JSON.stringify(record, null, 2)).then(() => {
      this.copiedId.set(record.id);
      setTimeout(() => this.copiedId.set(null), 1500);
    });
  }
}
