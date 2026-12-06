import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  afterRenderEffect,
  computed,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { DatePipe, DecimalPipe } from '@angular/common';
import { httpResource } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmButtonGroup } from '@spartan-ng/helm/button-group';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmKbd } from '@spartan-ng/helm/kbd';
import { HlmNativeSelect, HlmNativeSelectOption } from '@spartan-ng/helm/native-select';
import { HlmBadge } from '@spartan-ng/helm/badge';
import { HlmSkeleton } from '@spartan-ng/helm/skeleton';
import { HlmTableImports } from '@spartan-ng/helm/table';
import {
  HlmEmpty,
  HlmEmptyHeader,
  HlmEmptyTitle,
  HlmEmptyDescription,
  HlmEmptyContent,
} from '@spartan-ng/helm/empty';

import { API_BASE } from '../../core/api-base';
import { GlobalFilters, RANGES } from '../../core/filters';
import { IssueTrail } from '../../core/issue-trail';
import { KeysetRequest, keysetList } from '../../core/keyset-list';
import { Issue, IssueFilters, IssuePage } from '../../core/models';
import { ProjectsStore } from '../../core/projects';
import { toQueryParams } from '../../core/query-params';
import { param, urlSearch, urlState } from '../../core/url-state';
import {
  Shortcut,
  ShortcutGroup,
  ariaKeys,
  commandFor,
  isPageShortcut,
  keyLabel,
  matches,
} from '../../shared/keyboard';
import { HELP_SHORTCUT, ShortcutsHelp } from '../../shared/shortcuts-help';
import { ProjectLabel } from '../../shared/project-label';
import { Sparkline } from '../../shared/sparkline';
import { IssueStatusBadge } from '../../shared/issue-status-badge';
import { LevelBadge } from '../../shared/level-badge';
import { FULL_TIMESTAMP, timeAgo } from '../../shared/ui';

const BASE = API_BASE;

const STATUSES = ['unresolved', 'resolved', 'muted', ''] as const;
type Status = (typeof STATUSES)[number];

const SORTS = ['last_seen', 'count', 'first_seen'] as const;
type Sort = (typeof SORTS)[number];

const NEW_ISSUE_MS = 3_600_000;

@Component({
  selector: 'app-issues',
  imports: [
    DatePipe,
    DecimalPipe,
    FormsModule,
    RouterLink,
    Sparkline,
    LevelBadge,
    IssueStatusBadge,
    ProjectLabel,
    HlmButton,
    HlmButtonGroup,
    HlmInput,
    HlmKbd,
    HlmNativeSelect,
    HlmNativeSelectOption,
    HlmBadge,
    HlmSkeleton,
    HlmTableImports,
    HlmEmpty,
    HlmEmptyHeader,
    HlmEmptyTitle,
    HlmEmptyDescription,
    HlmEmptyContent,
    ShortcutsHelp,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col', '(document:keydown)': 'onKeydown($event)' },
  templateUrl: './issues.html',
})
export class IssuesPage {
  readonly filters = inject(GlobalFilters);
  private readonly projects = inject(ProjectsStore);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly trail = inject(IssueTrail);
  private readonly searchBox = viewChild.required<ElementRef<HTMLInputElement>>('searchBox');

  readonly statusTabs: { value: Status; label: string }[] = [
    { value: 'unresolved', label: 'Unresolved' },
    { value: 'resolved', label: 'Resolved' },
    { value: 'muted', label: 'Muted' },
    { value: '', label: 'All' },
  ];

  private readonly url = urlState({
    status: param.oneOf(STATUSES, 'unresolved'),
    sort: param.oneOf(SORTS, 'last_seen'),
  });

  readonly status = this.url.select('status');
  readonly sort = this.url.select('sort');
  readonly search = urlSearch();

  readonly timeAgo = timeAgo;
  readonly isNew = (issue: Issue) => Date.now() - Date.parse(issue.first_seen) < NEW_ISSUE_MS;
  readonly FULL_TIMESTAMP = FULL_TIMESTAMP;

  readonly showProject = computed(
    () => this.projects.severalProjects() && this.filters.project().length !== 1,
  );

  readonly shortcutsOpen = signal(false);
  readonly shortcuts = LIST_SHORTCUTS;
  readonly keys = LIST_KEYS;
  readonly ariaKeys = ariaKeys;
  readonly keyLabel = keyLabel;

  private readonly request = computed(() => ({
    url: `${BASE}/issues`,
    params: toQueryParams<IssueFilters>({
      project: this.filters.project(),
      environment: this.filters.environments(),
      from: this.filters.from(),
      status: this.status(),
      sort: this.sort(),
      query: this.search.query(),
    }),
  }));

  private readonly list = keysetList<IssuePage, Issue>({
    request: () => this.request(),
    items: (page) => page.issues,
  });

  readonly issues = this.list.items;
  readonly loading = this.list.loading;
  readonly nextCursor = this.list.nextCursor;
  readonly failed = this.list.failed;

  private readonly anyIssue = httpResource<IssuePage>(() =>
    this.issues().length === 0 && !this.loading()
      ? {
          url: `${BASE}/issues`,
          params: toQueryParams<IssueFilters>({ project: this.filters.project() }),
        }
      : undefined,
  );

  readonly neverReceived = computed(
    () => this.anyIssue.hasValue() && this.anyIssue.value().issues.length === 0,
  );

  readonly showFailed = computed(() => this.failed() && this.issues().length === 0);

  readonly showEmpty = computed(
    () =>
      this.issues().length === 0 && !this.loading() && !this.failed() && !this.anyIssue.isLoading(),
  );

  private readonly emptyTitle = computed(() => {
    const status = this.status() ? `${this.status()} ` : '';
    const query = this.search.query();
    if (query) return `No ${status}issues match “${query}”.`;
    const environments = this.filters.environments();
    const inEnvironments = environments.length > 0 ? ` in ${environments.join(', ')}` : '';
    const range = RANGES.find((r) => r.value === this.filters.range());
    const within =
      range?.hours && this.status() !== 'muted' ? ` in the ${range.label.toLowerCase()}` : '';
    return `No ${status}issues${inEnvironments}${within}.`;
  });

  readonly outcomeTitle = computed(() => {
    if (this.showFailed()) return 'Couldn’t load issues.';
    if (!this.showEmpty()) return '';
    return this.neverReceived() ? 'No issues yet.' : this.emptyTitle();
  });

  readonly count = computed(() => {
    const shown = this.issues().length;
    if (this.nextCursor()) return `${shown}+ issues`;
    return shown === 1 ? '1 issue' : `${shown} issues`;
  });

  private readonly nextPage = computed<KeysetRequest | null>(() => {
    const cursor = this.nextCursor();
    const { url, params } = this.request();
    return cursor ? { url, params: { ...params, cursor } } : null;
  });

  constructor() {
    afterRenderEffect(() => {
      const issues = this.issues();
      const nextPage = this.nextPage();
      if (issues.length === 0 || this.loading()) return;
      untracked(() => {
        if (this.stillLoadingTowardsReturn()) return;
        this.trail.record(
          issues.map((issue) => issue.id),
          nextPage,
        );
      });
    });
  }

  sparklineLabel(issue: Issue): string {
    const total = (issue.sparkline ?? []).reduce((sum, count) => sum + count, 0);
    return total === 1 ? '1 event in the last 14 days' : `${total} events in the last 14 days`;
  }

  loadMore(): void {
    this.list.loadMore();
  }

  retry(): void {
    this.list.retry();
  }

  setStatus(status: Status): void {
    this.url.set({ status });
  }

  onSortChange(event: Event): void {
    this.url.set({ sort: (event.target as HTMLSelectElement).value as Sort });
  }

  openFromRow(event: MouseEvent): void {
    const target = event.target as Element;
    if (target.closest('a, button')) return;
    if (window.getSelection()?.toString()) return;
    (event.currentTarget as Element)
      .querySelector<HTMLAnchorElement>('a[data-issue-link]')
      ?.click();
  }

  onKeydown(event: KeyboardEvent): void {
    if (
      event.target === this.searchBox().nativeElement &&
      matches(LIST_KEYS.fromSearch, event.key)
    ) {
      event.preventDefault();
      this.focusRow(1);
      return;
    }
    if (!isPageShortcut(event) || this.shortcutsOpen()) return;
    const command = commandFor(event.key, LIST_KEYS);
    if (command === 'search') {
      event.preventDefault();
      this.searchBox().nativeElement.focus();
    } else if (command === 'help') {
      event.preventDefault();
      this.shortcutsOpen.set(true);
    } else if (
      (command === 'nextIssue' || command === 'previousIssue') &&
      (isLetterKey(event.key) || this.focusedRow() >= 0)
    ) {
      event.preventDefault();
      this.focusRow(command === 'nextIssue' ? 1 : -1);
    }
  }

  private stillLoadingTowardsReturn(): boolean {
    const candidates = this.trail.returnCandidates();
    if (candidates.length === 0) return false;
    const links = this.rowLinks();
    const link = candidates
      .map((id) => links.find((l) => l.dataset['issueId'] === String(id)))
      .find((found) => found !== undefined);
    if (link) {
      link.focus();
    } else if (this.nextCursor() && links.length < this.trail.returnDepth()) {
      this.list.loadMore();
      return true;
    }
    this.trail.returned();
    return false;
  }

  private rowLinks(): HTMLAnchorElement[] {
    return [...this.host.nativeElement.querySelectorAll<HTMLAnchorElement>('a[data-issue-link]')];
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

function isLetterKey(key: string): boolean {
  return key.length === 1;
}

const LIST_KEYS = {
  nextIssue: { keys: ['j', 'ArrowDown'], action: 'Next issue' },
  previousIssue: { keys: ['k', 'ArrowUp'], action: 'Previous issue' },
  open: { keys: ['Enter'], action: 'Open the issue' },
  search: { keys: ['/'], action: 'Search' },
  fromSearch: { keys: ['ArrowDown'], action: 'From search to the first issue' },
  help: HELP_SHORTCUT,
} as const satisfies Record<string, Shortcut>;

const LIST_SHORTCUTS: readonly ShortcutGroup[] = [
  { title: 'Issues list', shortcuts: Object.values(LIST_KEYS) },
];
