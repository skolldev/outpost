import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  ElementRef,
  inject,
  Injector,
  afterNextRender,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { DatePipe, LowerCasePipe } from '@angular/common';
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

import { GlobalFilters, widerRange } from '../../core/filters';
import { traceLogsParams } from '../../core/log-context';
import { LogFilters } from '../../core/models';
import { ProjectsStore } from '../../core/projects';
import { Session } from '../../core/session';
import { TimeWindow, WINDOW_PARAM } from '../../core/time-window';
import { ParamCodec, param, urlSearch, urlState } from '../../core/url-state';
import { FilterChip, FilterChips } from '../../shared/filter-chips';
import { LEVEL_COLOR, LevelBadge, resolveLevel } from '../../shared/level-badge';
import { ProjectLabel } from '../../shared/project-label';
import { ariaKeys, keyLabel } from '../../shared/keyboard';
import { LogTimelineChart } from '../../shared/log-timeline';
import { pageWindow } from '../../shared/page-window';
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
import { logResults } from './log-results';
import { logVolume } from './log-volume';

const formatFilters = (filters: FieldFilter[]) => (filters.length ? formatAttr(filters) : null);

const ATTR: ParamCodec<FieldFilter[]> = { parse: parseAttr, format: formatFilters };

const ATTR_NOT: ParamCodec<FieldFilter[]> = { parse: parseAttrNot, format: formatFilters };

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
    window: WINDOW_PARAM,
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

  private readonly timelineFilters = computed<LogFilters>(() => ({
    ...this.baseFilters(),
    from: this.filters.from(),
  }));

  protected readonly listFilters = computed<LogFilters>(() => {
    const selection = this.window();
    return {
      ...this.baseFilters(),
      from: selection ? selection.from : this.filters.from(),
      to: selection?.to ?? undefined,
    };
  });

  readonly traceLogsParams = traceLogsParams;

  readonly hasSearch = computed(() => this.search.query().trim() !== '');

  readonly hasFilters = computed(
    () => this.selectedLevels().length > 0 || this.filterChips().length > 0,
  );

  readonly results = logResults({
    live: this.live,
    filters: this.listFilters,
    traceId: this.traceId,
    context: this.context,
    volume: () => this.volume,
    query: this.search.query,
    filtered: this.hasFilters,
    window: this.window,
  });

  private readonly paused = computed<LivePause | null>(() => {
    if (this.scrolledDown()) return 'scrolled-down';
    return this.results.rows().some((record) => this.expanded().has(record.id))
      ? 'record-open'
      : null;
  });

  readonly tail = liveTail({
    enabled: this.live,
    filters: this.baseFilters,
    paused: this.paused,
    rows: this.results.logs,
  });

  readonly isNarrowed = computed(
    () =>
      this.hasSearch() ||
      this.hasFilters() ||
      !!this.window() ||
      this.filters.environments().length > 0,
  );

  readonly widenTo = computed(() => (this.window() ? null : widerRange(this.filters.range())));

  readonly volume = logVolume({
    enabled: computed(() => !this.live() && !this.context.target() && !this.traceId()),
    filters: this.timelineFilters,
    window: this.window,
    narrowed: this.isNarrowed,
  });

  readonly windowChips = pageWindow({
    window: this.window,
    clear: () => this.url.set({ window: null }, { replaceUrl: true }),
  });

  readonly showWindowChip = computed(() => !this.live() && !!this.window());

  readonly keyboard = logKeyboard({
    host: this.host.nativeElement,
    searchBox: this.searchBox,
    filterBuilder: this.filterBuilder,
    context: this.context,
    rows: this.results.rows,
    loading: this.results.loading,
    showChart: this.volume.visible,
    toggleLevel: (level) => this.toggleLevel(level),
    showAllLevels: () => this.showAllLevels(),
    toggleLive: () => this.toggleLive(),
  });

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
  }

  selectWindow(selection: TimeWindow | null): void {
    this.url.set({ window: selection });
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
