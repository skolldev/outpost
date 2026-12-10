import {
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { DatePipe } from '@angular/common';
import { httpResource } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { HlmBadge } from '@spartan-ng/helm/badge';
import { HlmAlert, HlmAlertDescription, HlmAlertTitle } from '@spartan-ng/helm/alert';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmKbd } from '@spartan-ng/helm/kbd';
import { HlmNativeSelect, HlmNativeSelectOption } from '@spartan-ng/helm/native-select';
import { HlmTableImports } from '@spartan-ng/helm/table';
import {
  HlmEmpty,
  HlmEmptyHeader,
  HlmEmptyTitle,
  HlmEmptyDescription,
} from '@spartan-ng/helm/empty';

import { API_BASE } from '../../core/api-base';
import { GlobalFilters } from '../../core/filters';
import { latestValue } from '../../core/latest-value';
import {
  Release,
  TransactionGroup,
  TransactionGroupFilters,
  TransactionGroupPage,
  TransactionGroupSort,
} from '../../core/models';
import { ProjectsStore } from '../../core/projects';
import { valueOr } from '../../core/value-or';
import { toQueryParams } from '../../core/query-params';
import { param, urlSearch, urlState } from '../../core/url-state';
import {
  Shortcut,
  ShortcutGroup,
  ariaKeys,
  commandFor,
  isLetterKey,
  isPageShortcut,
  matches,
} from '../../shared/keyboard';
import { ProjectLegend } from '../../shared/project-legend';
import { HELP_SHORTCUT, ShortcutsHelp } from '../../shared/shortcuts-help';
import { RangeClampNotice } from './range-clamp-notice';
import {
  formatDuration,
  formatTotalDuration,
  FULL_TIMESTAMP,
  projectColor,
  timeAgo,
} from '../../shared/ui';

const BASE = API_BASE;

const HIGH_CARDINALITY_GROUPS = 5_000;

const SORTS: { value: TransactionGroupSort; label: string }[] = [
  { value: 'total_ms', label: 'Sort: total time' },
  { value: 'p95', label: 'Sort: p95' },
  { value: 'p50', label: 'Sort: p50' },
  { value: 'count', label: 'Sort: received' },
];

const DEFAULT_SORT: TransactionGroupSort = 'total_ms';

@Component({
  selector: 'app-performance',
  imports: [
    DatePipe,
    FormsModule,
    RouterLink,
    HlmBadge,
    HlmAlert,
    HlmAlertTitle,
    HlmAlertDescription,
    HlmInput,
    HlmKbd,
    HlmNativeSelect,
    HlmNativeSelectOption,
    HlmTableImports,
    HlmEmpty,
    HlmEmptyHeader,
    HlmEmptyTitle,
    HlmEmptyDescription,
    ProjectLegend,
    RangeClampNotice,
    ShortcutsHelp,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col', '(document:keydown)': 'onKeydown($event)' },
  templateUrl: './performance.html',
})
export class PerformancePage {
  readonly filters = inject(GlobalFilters);
  readonly projects = inject(ProjectsStore);

  readonly formatDuration = formatDuration;
  readonly projectColor = projectColor;
  readonly sorts = SORTS;
  readonly timeAgo = timeAgo;
  readonly FULL_TIMESTAMP = FULL_TIMESTAMP;
  readonly ariaKeys = ariaKeys;
  readonly keys = LIST_KEYS;
  readonly shortcuts = LIST_SHORTCUTS;
  readonly shortcutsOpen = signal(false);

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly searchBox = viewChild<ElementRef<HTMLInputElement>>('searchBox');

  private readonly url = urlState({
    sort: param.oneOf(
      SORTS.map((option) => option.value),
      DEFAULT_SORT,
    ),
    release: param.string(),
  });

  readonly sort = this.url.select('sort');
  readonly release = this.url.select('release');
  readonly search = urlSearch();

  readonly releaseProject = computed<number | undefined>(() => {
    const selected = this.filters.project();
    if (selected.length === 1) return selected[0];
    if (selected.length > 1) return undefined;
    const all = this.projects.projects();
    return all.length === 1 ? all[0].id : undefined;
  });

  private readonly releaseList = httpResource<Release[]>(
    () => {
      const project = this.releaseProject();
      return project == null ? undefined : { url: `${BASE}/releases`, params: { project } };
    },
    { defaultValue: [] },
  );

  private readonly releaseRows = valueOr(this.releaseList, []);

  readonly releases = computed<string[]>(() => {
    const versions = this.releaseRows().map((release) => release.version);
    const chosen = this.release();
    return chosen && !versions.includes(chosen) ? [chosen, ...versions] : versions;
  });

  readonly releaseFilterUnavailable = computed(
    () => this.releases().length === 0 && this.releaseProject() === undefined,
  );

  private readonly page = httpResource<TransactionGroupPage>(() => ({
    url: `${BASE}/transaction-groups`,
    params: toQueryParams<TransactionGroupFilters>({
      project: this.filters.project(),
      environment: this.filters.environments(),
      release: this.release(),
      query: this.search.query(),
      sort: this.sort(),
      from: this.filters.from(),
    }),
  }));

  private readonly latest = latestValue(this.page);

  readonly loading = this.page.isLoading;
  readonly error = computed(() => (this.page.error() ? 'Could not load Performance data.' : null));
  readonly groups = computed<TransactionGroup[]>(() => this.latest()?.groups ?? []);
  readonly rangeClamped = computed(() => this.latest()?.range_clamped ?? false);
  readonly truncated = computed(() => this.latest()?.truncated ?? false);

  readonly distinctGroups = computed(() => this.latest()?.distinct_groups ?? 0);

  readonly highCardinality = computed(() => this.distinctGroups() > HIGH_CARDINALITY_GROUPS);

  readonly projectIds = computed(() => [...new Set(this.groups().map((g) => g.project_id))]);

  readonly groupKey = (group: TransactionGroup): string =>
    JSON.stringify([group.project_id, group.name, group.op]);

  readonly formatCount = (count: number): string => count.toLocaleString();

  readonly formatTotal = formatTotalDuration;

  onSortChange(event: Event): void {
    this.url.set({ sort: (event.target as HTMLSelectElement).value as TransactionGroupSort });
  }

  onReleaseChange(event: Event): void {
    this.url.set({ release: (event.target as HTMLSelectElement).value });
  }

  openFromRow(event: MouseEvent): void {
    const target = event.target as Element;
    if (target.closest('a, button')) return;
    if (window.getSelection()?.toString()) return;
    (event.currentTarget as Element)
      .querySelector<HTMLAnchorElement>('a[data-group-link]')
      ?.click();
  }

  onKeydown(event: KeyboardEvent): void {
    if (
      event.target === this.searchBox()?.nativeElement &&
      matches(LIST_KEYS.fromSearch, event.key)
    ) {
      event.preventDefault();
      this.focusRow(1);
      return;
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
      case 'nextGroup':
      case 'previousGroup':
        return isLetterKey(key) || this.focusedRow() >= 0
          ? () => this.focusRow(command === 'nextGroup' ? 1 : -1)
          : null;
      default:
        return null;
    }
  }

  private rowLinks(): HTMLAnchorElement[] {
    return [...this.host.nativeElement.querySelectorAll<HTMLAnchorElement>('a[data-group-link]')];
  }

  private focusedRow(): number {
    return this.rowLinks().indexOf(document.activeElement as HTMLAnchorElement);
  }

  private focusRow(step: 1 | -1): void {
    const links = this.rowLinks();
    if (links.length === 0) return;
    const current = this.focusedRow();
    const next =
      current < 0
        ? step > 0
          ? 0
          : links.length - 1
        : Math.min(Math.max(current + step, 0), links.length - 1);
    links[next].focus();
  }
}

const LIST_KEYS = {
  nextGroup: { keys: ['j', 'ArrowDown'], action: 'Next Transaction Group' },
  previousGroup: { keys: ['k', 'ArrowUp'], action: 'Previous Transaction Group' },
  open: { keys: ['Enter'], action: 'Open the Transaction Group' },
  search: { keys: ['/'], action: 'Search' },
  fromSearch: { keys: ['ArrowDown'], action: 'From search to the first Transaction Group' },
  help: HELP_SHORTCUT,
} as const satisfies Record<string, Shortcut>;

type ListCommand = keyof typeof LIST_KEYS;

const LIST_SHORTCUTS: readonly ShortcutGroup[] = [
  {
    title: 'Performance',
    shortcuts: [
      LIST_KEYS.nextGroup,
      LIST_KEYS.previousGroup,
      LIST_KEYS.open,
      LIST_KEYS.search,
      LIST_KEYS.fromSearch,
    ],
  },
  { title: 'Help', shortcuts: [LIST_KEYS.help] },
];
