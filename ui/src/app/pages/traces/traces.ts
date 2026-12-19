import {
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { DatePipe, LowerCasePipe } from '@angular/common';
import { httpResource } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { Params, RouterLink } from '@angular/router';
import { HlmButton } from '@spartan-ng/helm/button';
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
import { environmentPhrase, GlobalFilters, widerRange } from '../../core/filters';
import { keysetList } from '../../core/keyset-list';
import { TraceFilters, TracePage, TraceSummary } from '../../core/models';
import { ProjectsStore } from '../../core/projects';
import { toQueryParams } from '../../core/query-params';
import { WINDOW_PARAM } from '../../core/time-window';
import { param, urlSearch, urlState } from '../../core/url-state';
import { FilterChip, FilterChips } from '../../shared/filter-chips';
import {
  Shortcut,
  ShortcutGroup,
  ariaKeys,
  commandFor,
  isLetterKey,
  isPageShortcut,
  matches,
} from '../../shared/keyboard';
import { pageWindow } from '../../shared/page-window';
import { ProjectLegend } from '../../shared/project-legend';
import { RowLinks } from '../../shared/row-links';
import { HELP_SHORTCUT, ShortcutsHelp } from '../../shared/shortcuts-help';
import { formatDuration, FULL_TIMESTAMP, projectColor, timeAgo } from '../../shared/ui';

const BASE = API_BASE;

@Component({
  selector: 'app-traces',
  imports: [
    DatePipe,
    LowerCasePipe,
    FormsModule,
    RouterLink,
    HlmButton,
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
    FilterChips,
    ProjectLegend,
    ShortcutsHelp,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col', '(document:keydown)': 'onKeydown($event)' },
  templateUrl: './traces.html',
})
export class TracesPage {
  readonly filters = inject(GlobalFilters);
  readonly projects = inject(ProjectsStore);

  readonly formatDuration = formatDuration;
  readonly projectColor = projectColor;
  readonly timeAgo = timeAgo;
  readonly FULL_TIMESTAMP = FULL_TIMESTAMP;
  readonly ariaKeys = ariaKeys;
  readonly keys = LIST_KEYS;
  readonly shortcuts = LIST_SHORTCUTS;
  readonly shortcutsOpen = signal(false);

  readonly rows = new RowLinks(
    inject<ElementRef<HTMLElement>>(ElementRef).nativeElement,
    'a[data-trace-link]',
  );
  private readonly searchBox = viewChild<ElementRef<HTMLInputElement>>('searchBox');

  private readonly url = urlState({
    has_errors: param.flag(),
    min_duration: param.number(),
    max_duration: param.number(),
    release: param.string(),
    name: param.string(),
    op: param.string(),
    no_op: param.flag(),
    window: WINDOW_PARAM,
  });

  readonly hasErrors = this.url.select('has_errors');
  readonly minDuration = this.url.select('min_duration');
  readonly maxDuration = this.url.select('max_duration');
  readonly release = this.url.select('release');
  readonly name = this.url.select('name');
  readonly op = this.url.select('op');
  readonly noOp = this.url.select('no_op');
  readonly window = this.url.select('window');
  readonly windowChips = pageWindow({
    window: this.window,
    clear: () => this.url.set({ window: null }, { replaceUrl: true }),
  });
  readonly search = urlSearch();

  private readonly list = keysetList<TracePage, TraceSummary>({
    request: () => ({
      url: `${BASE}/traces`,
      params: toQueryParams<TraceFilters>({
        project: this.filters.project(),
        environment: this.filters.environments(),
        release: this.release(),
        from: this.window()?.from ?? this.filters.from(),
        to: this.window()?.to ?? undefined,
        has_errors: this.hasErrors(),
        min_duration: this.minDuration(),
        max_duration: this.maxDuration(),
        query: this.search.query(),
        name: this.name(),
        op: this.op(),
        no_op: this.noOp(),
      }),
    }),
    items: (page) => page.traces,
  });

  readonly traces = this.list.items;
  readonly loading = this.list.loading;
  readonly nextCursor = this.list.nextCursor;
  readonly failed = this.list.failed;

  readonly showFailed = computed(() => this.failed() && this.traces().length === 0);

  private readonly anyTrace = httpResource<TracePage>(() =>
    this.traces().length === 0 && !this.loading() && !this.failed()
      ? {
          url: `${BASE}/traces`,
          params: toQueryParams<TraceFilters>({ project: this.filters.project() }),
        }
      : undefined,
  );

  readonly neverReceived = computed(
    () => this.anyTrace.hasValue() && this.anyTrace.value().traces.length === 0,
  );

  readonly showEmpty = computed(
    () =>
      this.traces().length === 0 && !this.loading() && !this.failed() && !this.anyTrace.isLoading(),
  );

  readonly hasSearch = computed(() => this.search.query().trim() !== '');

  readonly hasFilters = computed(() => this.hasErrors() || this.filterChips().length > 0);

  readonly widenTo = computed(() => (this.window() ? null : widerRange(this.filters.range())));

  readonly emptyTitle = computed(() => {
    if (this.neverReceived()) return 'No traces yet.';
    const lead = this.hasErrors() ? 'No traces with errors' : 'No traces';
    const matched = [
      ...(this.hasSearch() ? [`“${this.search.query()}”`] : []),
      ...(this.filterChips().length > 0 ? ['the current filters'] : []),
    ];
    const match = matched.length > 0 ? `match ${matched.join(' and ')}` : null;
    const where = environmentPhrase(this.filters.environments());
    const when = this.window() ? 'in the selected time window' : this.filters.rangePhrase();
    return `${[lead, match, where, when].filter(Boolean).join(' ')}.`;
  });

  readonly filterChips = computed<FilterChip[]>(() => {
    const min = this.minDuration();
    const max = this.maxDuration();
    const release = this.release();
    const name = this.name();
    const op = this.op();
    return [
      ...(name ? [{ key: 'name', label: 'name', value: name }] : []),
      ...(op ? [{ key: 'op', label: 'op', value: op }] : []),
      ...(this.noOp() ? [{ key: 'no_op', label: 'op', op: 'is', value: 'not set' }] : []),
      ...(min != null
        ? [{ key: 'min_duration', label: 'duration', op: '≥', value: formatDuration(min) }]
        : []),
      ...(max != null
        ? [{ key: 'max_duration', label: 'duration', op: '≤', value: formatDuration(max) }]
        : []),
      ...(release ? [{ key: 'release', label: 'release', value: release }] : []),
    ];
  });

  readonly projectIds = computed(() => [...new Set(this.traces().map((t) => t.project_id))]);

  readonly performanceLink = computed<{ path: string; params: Params; label: string }>(() => {
    const name = this.name();
    const projects = this.projectIds();
    const release = this.release() || null;
    if (name && projects.length === 1 && (this.op() || this.noOp())) {
      return {
        path: '/performance/group',
        params: this.filters.linkParams({
          group_project: projects[0],
          name,
          op: this.op() || null,
          release,
        }),
        label: 'Open Transaction Group',
      };
    }
    return {
      path: '/performance',
      params: this.filters.linkParams({ query: name || this.search.query() || null, release }),
      label: 'Group by transaction',
    };
  });

  loadMore(): void {
    this.list.loadMore();
  }

  retry(): void {
    this.list.retry();
  }

  removeFilter(key: string): void {
    if (key === 'min_duration' || key === 'max_duration') {
      this.url.set({ [key]: undefined });
    } else if (key === 'release' || key === 'name' || key === 'op') {
      this.url.set({ [key]: '' });
    } else if (key === 'no_op') {
      this.url.set({ no_op: false });
    }
  }

  clearWindow(): void {
    this.url.set({ window: null });
  }

  clearFilters(): void {
    this.url.set({
      has_errors: false,
      min_duration: undefined,
      max_duration: undefined,
      release: '',
      name: '',
      op: '',
      no_op: false,
    });
  }

  showAllEnvironments(): void {
    this.filters.setEnvironments([]);
  }

  toggleErrorsOnly(): void {
    this.url.set({ has_errors: !this.hasErrors() });
  }

  onKeydown(event: KeyboardEvent): void {
    if (event.target === this.searchBox()?.nativeElement) {
      if (matches(LIST_KEYS.fromSearch, event.key)) {
        event.preventDefault();
        this.rows.step(1);
        return;
      }
      if (matches(LIST_KEYS.clearSearch, event.key) && this.search.text() !== '') {
        event.preventDefault();
        this.search.clear();
        return;
      }
    }
    if (!isPageShortcut(event) || this.shortcutsOpen()) return;
    const command = commandFor(event.key, LIST_KEYS);
    const action = command && this.actionFor(command, event.key);
    if (!action) return;
    event.preventDefault();
    action();
  }

  private actionFor(command: ListCommand, key: string): (() => void) | null {
    switch (command) {
      case 'search':
        return () => this.searchBox()?.nativeElement.focus();
      case 'help':
        return () => this.shortcutsOpen.set(true);
      case 'nextTrace':
      case 'previousTrace':
        return isLetterKey(key) || this.rows.hasFocus()
          ? () => this.rows.step(command === 'nextTrace' ? 1 : -1)
          : null;
      default:
        return null;
    }
  }
}

const LIST_KEYS = {
  nextTrace: { keys: ['j', 'ArrowDown'], action: 'Next trace' },
  previousTrace: { keys: ['k', 'ArrowUp'], action: 'Previous trace' },
  open: { keys: ['Enter'], action: 'Open the trace' },
  search: { keys: ['/'], action: 'Search' },
  fromSearch: { keys: ['ArrowDown'], action: 'From search to the first trace' },
  clearSearch: { keys: ['Escape'], action: 'Clear the search' },
  help: HELP_SHORTCUT,
} as const satisfies Record<string, Shortcut>;

type ListCommand = keyof typeof LIST_KEYS;

const LIST_SHORTCUTS: readonly ShortcutGroup[] = [
  {
    title: 'Traces list',
    shortcuts: [
      LIST_KEYS.nextTrace,
      LIST_KEYS.previousTrace,
      LIST_KEYS.open,
      LIST_KEYS.search,
      LIST_KEYS.fromSearch,
      LIST_KEYS.clearSearch,
    ],
  },
  { title: 'Help', shortcuts: [LIST_KEYS.help] },
];
