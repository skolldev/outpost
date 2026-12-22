import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  afterRenderEffect,
  computed,
  inject,
  linkedSignal,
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
import { HlmCheckbox } from '@spartan-ng/helm/checkbox';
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
import { GlobalFilters, environmentPhrase } from '../../core/filters';
import {
  ISSUE_LIST_PARAMS,
  IssueListSort,
  IssueListStatus,
  STATUS_TABS,
  issueListRequest,
  issueTimeFilters,
} from '../../core/issue-list';
import { IssueTrail } from '../../core/issue-trail';
import { IssueTriage, TriageAction, TriageChange } from '../../core/issue-triage';
import { KeysetRequest, keysetList } from '../../core/keyset-list';
import { Issue, IssueDetail, IssueFilters, IssuePage } from '../../core/models';
import { ProjectsStore } from '../../core/projects';
import { releaseOptions } from '../../core/release-options';
import { toQueryParams } from '../../core/query-params';
import { urlSearch, urlState } from '../../core/url-state';
import {
  Shortcut,
  ShortcutGroup,
  ariaKeys,
  commandFor,
  isPageShortcut,
  keyLabel,
  matches,
} from '../../shared/keyboard';
import { FilterChips } from '../../shared/filter-chips';
import { pageWindow } from '../../shared/page-window';
import { HELP_SHORTCUT, ShortcutsHelp } from '../../shared/shortcuts-help';
import { ProjectLabel } from '../../shared/project-label';
import { Sparkline } from '../../shared/sparkline';
import { IssueStatusBadge } from '../../shared/issue-status-badge';
import { LevelBadge } from '../../shared/level-badge';
import { FULL_TIMESTAMP, timeAgo } from '../../shared/ui';

const BASE = API_BASE;

type Status = IssueListStatus;
type Sort = IssueListSort;

const NEW_ISSUE_MS = 3_600_000;

@Component({
  selector: 'app-issues',
  imports: [
    DatePipe,
    DecimalPipe,
    FormsModule,
    FilterChips,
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
    HlmCheckbox,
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
  private readonly issueTriage = inject(IssueTriage);
  private readonly injector = inject(Injector);
  private readonly searchBox = viewChild<ElementRef<HTMLInputElement>>('searchBox');

  readonly statusTabs: readonly { value: Status; label: string; shortcut: Shortcut }[] =
    STATUS_TABS.map((tab) => ({ ...tab, shortcut: TAB_KEYS[tab.value] }));

  private readonly url = urlState(ISSUE_LIST_PARAMS);

  readonly status = this.url.select('status');
  readonly sort = this.url.select('sort');
  readonly release = this.url.select('release');
  private readonly pageWindow = pageWindow(this.url);
  readonly window = this.pageWindow.window;
  readonly windowChips = this.pageWindow.chips;
  readonly clearWindow = this.pageWindow.clear;
  readonly releaseOptions = releaseOptions(this.release);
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

  private readonly request = computed(() =>
    issueListRequest({
      project: this.filters.project(),
      environment: this.filters.environments(),
      ...issueTimeFilters(this.window(), this.filters.from()),
      status: this.status(),
      release: this.release(),
      sort: this.sort(),
      query: this.search.query(),
    }),
  );

  private readonly list = keysetList<IssuePage, Issue>({
    request: () => this.request(),
    items: (page) => page.issues,
  });

  readonly issues = this.list.items;
  readonly loading = this.list.loading;
  readonly nextCursor = this.list.nextCursor;
  readonly failed = this.list.failed;

  readonly statusPending = this.issueTriage.pending;
  private readonly removed = linkedSignal<unknown, Map<number, RemovedRow>>({
    source: () => this.request(),
    computation: () => new Map(),
  });

  private triageReload: TriageReload | null = null;

  readonly triageAnnouncement = linkedSignal({
    source: this.statusPending,
    computation: () => '',
  });

  readonly selected = linkedSignal<unknown, ReadonlySet<number>>({
    source: () => this.request(),
    computation: () => new Set(),
  });
  readonly selectedIssues = computed(() =>
    this.issues().filter((issue) => this.selected().has(issue.id)),
  );
  readonly allSelected = computed(
    () => this.issues().length > 0 && this.selectedIssues().length === this.issues().length,
  );
  readonly selectionAnnouncement = computed(() => {
    const count = this.selectedIssues().length;
    if (count === 0) return '';
    return count === 1 ? '1 issue selected.' : `${count} issues selected.`;
  });
  readonly resolvePlan = computed(() => this.issueTriage.plan(this.selectedIssues(), 'resolve'));
  readonly mutePlan = computed(() => this.issueTriage.plan(this.selectedIssues(), 'mute'));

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
    const matchPhrase = query ? ` match “${query}”` : '';
    const where = environmentPhrase(this.filters.environments());
    const inEnvironments = where ? ` ${where}` : '';
    const range = this.filters.rangePhrase();
    const inRange = range && this.status() !== 'muted' ? ` ${range}` : '';
    const within = this.window() ? ' in the selected time window' : inRange;
    const onRelease = this.release() ? ` on ${this.release()}` : '';
    return `No ${status}issues${onRelease}${matchPhrase}${inEnvironments}${within}.`;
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
    this.issueTriage.onChanged((change) => this.onTriaged(change));
    afterRenderEffect(() => {
      const issues = this.issues();
      const nextPage = this.nextPage();
      if (this.loading()) return;
      untracked(() => {
        if (this.triageReload && this.triageReload.request !== this.request()) this.endReturn();
        if (issues.length === 0 || this.stillLoadingTowardsReturn()) return;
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

  toggleSelected(id: number, selected: boolean): void {
    this.selected.update((current) => {
      const next = new Set(current);
      if (selected) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  selectAll(selected: boolean): void {
    this.selected.set(new Set(selected ? this.issues().map((issue) => issue.id) : []));
  }

  clearSelection(): void {
    this.selected.set(new Set());
  }

  triage(action: TriageAction): void {
    const plan = this.issueTriage.plan(this.triageTargets(), action);
    if (plan) void this.issueTriage.apply(plan);
  }

  private onTriaged({ issues, outcome }: TriageChange): void {
    this.triageAnnouncement.set(`${outcome.message} ${outcome.consequence}`);
    const changed = new Set(issues.map((issue) => issue.id));
    this.selected.update((current) => new Set([...current].filter((id) => !changed.has(id))));
    const unlisted = issues.filter((issue) => !this.holdsRowOf(issue));
    const missing = unlisted.find((issue) => this.belongs(issue));
    const answerMayPredateChange =
      this.list.loadingFirstPage() || (this.loading() && unlisted.length > 0);
    const focused = this.focusedIssueId();
    this.applyUpdates(issues);
    if (missing || answerMayPredateChange) this.reloadShowing(missing, focused);
  }

  private reloadShowing(missing: IssueDetail | undefined, focused: number | null): void {
    const returnTo = missing?.id ?? focused;
    if (returnTo !== null) this.trail.leftFrom(returnTo);
    this.triageReload = { request: this.request(), focused };
    this.list.restart();
  }

  private belongs(issue: IssueDetail): boolean {
    const status = this.status();
    return status === '' || issue.status === status;
  }

  private holdsRowOf(issue: IssueDetail): boolean {
    return this.removed().has(issue.id) || this.issues().some((row) => row.id === issue.id);
  }

  private focusIsFree(): boolean {
    const active = document.activeElement;
    return (
      active === null ||
      active === document.body ||
      active.matches('a[data-issue-link], [data-sonner-toaster] *')
    );
  }

  private endReturn(): void {
    this.trail.returned();
    this.triageReload = null;
  }

  private triageTargets(): Issue[] {
    const selected = this.selectedIssues();
    if (selected.length > 0) return selected;
    const focused = this.focusedIssueId();
    return this.issues().filter((issue) => issue.id === focused);
  }

  private focusedIssueId(): number | null {
    const link = this.rowLinks()[this.focusedRow()];
    return link ? Number(link.dataset['issueId']) : null;
  }

  private applyUpdates(updated: readonly IssueDetail[]): void {
    const focusedId = this.focusedIssueId();
    const original = this.issues();
    const rows = [...original];
    const focusedIndex = rows.findIndex((row) => row.id === focusedId);
    const reinserted: number[] = [];
    let focusLost = false;
    const byOriginalPlace = [...updated].sort(
      (a, b) => (this.removed().get(a.id)?.index ?? 0) - (this.removed().get(b.id)?.index ?? 0),
    );
    for (const issue of byOriginalPlace) {
      const index = rows.findIndex((row) => row.id === issue.id);
      if (index >= 0 && this.belongs(issue)) {
        rows[index] = withState(rows[index], issue);
      } else if (index >= 0) {
        this.removed().set(issue.id, {
          row: rows[index],
          index: original.findIndex((row) => row.id === issue.id),
        });
        rows.splice(index, 1);
        focusLost ||= issue.id === focusedId;
      } else if (this.belongs(issue)) {
        const gone = this.removed().get(issue.id);
        if (!gone) continue;
        this.removed().delete(issue.id);
        rows.splice(Math.min(gone.index, rows.length), 0, withState(gone.row, issue));
        reinserted.push(issue.id);
      }
    }
    this.issues.set(rows);
    if (reinserted.length > 0) {
      this.afterRender(() => this.focusIssue(reinserted[0]));
    } else if (focusLost) {
      this.afterRender(() => this.focusIndex(focusedIndex));
    }
  }

  private afterRender(focus: () => void): void {
    afterNextRender(focus, { injector: this.injector });
  }

  private focusIssue(id: number): void {
    this.rowLinks()
      .find((link) => link.dataset['issueId'] === String(id))
      ?.focus();
  }

  private focusIndex(index: number): void {
    const links = this.rowLinks();
    if (links.length > 0) links[Math.min(Math.max(index, 0), links.length - 1)].focus();
  }

  onReleaseChange(event: Event): void {
    this.url.set({ release: (event.target as HTMLSelectElement).value });
  }

  onSortChange(event: Event): void {
    this.url.set({ sort: (event.target as HTMLSelectElement).value as Sort });
  }

  openFromRow(event: MouseEvent): void {
    const target = event.target as Element;
    if (target.closest('a, button, [data-select-cell]')) return;
    if (window.getSelection()?.toString()) return;
    (event.currentTarget as Element)
      .querySelector<HTMLAnchorElement>('a[data-issue-link]')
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
    const extend = event.shiftKey ? EXTEND_KEYS[shifted(event.key)] : undefined;
    if (extend) {
      event.preventDefault();
      this.extendSelection(extend);
      return;
    }
    const command = commandFor(event.key, LIST_KEYS);
    const action = command && this.actionFor(command, event.key);
    if (!action) return;
    event.preventDefault();
    action();
  }

  private actionFor(command: ListCommand, key: string): (() => void) | null {
    switch (command) {
      case 'search':
        return () => {
          this.clearSelection();
          this.afterRender(() => this.searchBox()?.nativeElement.focus());
        };
      case 'help':
        return () => this.shortcutsOpen.set(true);
      case 'nextIssue':
      case 'previousIssue':
        return isLetterKey(key) || this.focusedRow() >= 0
          ? () => this.focusRow(command === 'nextIssue' ? 1 : -1)
          : null;
      case 'select': {
        const id = this.focusedIssueId();
        return id === null ? null : () => this.toggleSelected(id, !this.selected().has(id));
      }
      case 'resolve':
        return () => this.triage('resolve');
      case 'mute':
        return () => this.triage('mute');
      case 'undo':
        return this.issueTriage.canUndo() ? () => void this.issueTriage.undo() : null;
      case 'clearSelection':
        return this.selected().size > 0 ? () => this.clearSelection() : null;
      case 'unresolvedTab':
      case 'resolvedTab':
      case 'mutedTab':
      case 'allTab': {
        const shortcut = LIST_KEYS[command];
        const tab = this.statusTabs.find((candidate) => candidate.shortcut === shortcut);
        return tab ? () => this.setStatus(tab.value) : null;
      }
      default:
        return null;
    }
  }

  private extendSelection(step: 1 | -1): void {
    const from = this.focusedIssueId();
    if (from === null) {
      this.focusRow(step);
      return;
    }
    this.toggleSelected(from, true);
    this.focusRow(step);
    const to = this.focusedIssueId();
    if (to !== null) this.toggleSelected(to, true);
  }

  private stillLoadingTowardsReturn(): boolean {
    const candidates = this.trail.returnCandidates();
    const links = this.rowLinks();
    const linkTo = (id: number | null | undefined) =>
      links.find((link) => link.dataset['issueId'] === String(id));
    const link = candidates.map(linkTo).find((found) => found !== undefined);
    if (!link && this.nextCursor() && links.length < this.trail.returnDepth()) {
      this.list.loadMore();
      return true;
    }
    const target = link ?? linkTo(this.triageReload?.focused);
    if (!this.triageReload || this.focusIsFree()) target?.focus();
    this.endReturn();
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

function shifted(key: string): string {
  return isLetterKey(key) ? key.toUpperCase() : key;
}

function isLetterKey(key: string): boolean {
  return key.length === 1;
}

const EXTEND_KEYS: Partial<Record<string, 1 | -1>> = {
  J: 1,
  ArrowDown: 1,
  K: -1,
  ArrowUp: -1,
};

const LIST_KEYS = {
  nextIssue: { keys: ['j', 'ArrowDown'], action: 'Next issue' },
  previousIssue: { keys: ['k', 'ArrowUp'], action: 'Previous issue' },
  open: { keys: ['Enter'], action: 'Open the issue' },
  search: { keys: ['/'], action: 'Search' },
  fromSearch: { keys: ['ArrowDown'], action: 'From search to the first issue' },
  select: { keys: ['x'], action: 'Select or deselect the issue' },
  extendDown: { keys: ['J'], action: 'Extend the selection down' },
  extendUp: { keys: ['K'], action: 'Extend the selection up' },
  clearSelection: { keys: ['Escape'], action: 'Clear the selection' },
  resolve: { keys: ['r', 'e'], action: 'Resolve or unresolve' },
  mute: { keys: ['m'], action: 'Mute or unmute' },
  undo: { keys: ['z'], action: 'Undo the last status change' },
  unresolvedTab: { keys: ['1'], action: 'Unresolved' },
  resolvedTab: { keys: ['2'], action: 'Resolved' },
  mutedTab: { keys: ['3'], action: 'Muted' },
  allTab: { keys: ['4'], action: 'All' },
  help: HELP_SHORTCUT,
} as const satisfies Record<string, Shortcut>;

type ListCommand = keyof typeof LIST_KEYS;

const TAB_KEYS: Record<Status, Shortcut> = {
  unresolved: LIST_KEYS.unresolvedTab,
  resolved: LIST_KEYS.resolvedTab,
  muted: LIST_KEYS.mutedTab,
  '': LIST_KEYS.allTab,
};

const LIST_SHORTCUTS: readonly ShortcutGroup[] = [
  {
    title: 'Issues list',
    shortcuts: [
      LIST_KEYS.nextIssue,
      LIST_KEYS.previousIssue,
      LIST_KEYS.open,
      LIST_KEYS.search,
      LIST_KEYS.fromSearch,
    ],
  },
  {
    title: 'Triage',
    shortcuts: [
      LIST_KEYS.select,
      LIST_KEYS.extendDown,
      LIST_KEYS.extendUp,
      LIST_KEYS.clearSelection,
      LIST_KEYS.resolve,
      LIST_KEYS.mute,
      LIST_KEYS.undo,
    ],
  },
  {
    title: 'Status tabs',
    shortcuts: [
      LIST_KEYS.unresolvedTab,
      LIST_KEYS.resolvedTab,
      LIST_KEYS.mutedTab,
      LIST_KEYS.allTab,
    ],
  },
  { title: 'Help', shortcuts: [LIST_KEYS.help] },
];

interface RemovedRow {
  readonly row: Issue;
  readonly index: number;
}

interface TriageReload {
  readonly request: KeysetRequest;
  readonly focused: number | null;
}

function withState(row: Issue, updated: IssueDetail): Issue {
  return {
    ...row,
    status: updated.status,
    drops_new_events: updated.drops_new_events,
    dropped_event_count: updated.dropped_event_count,
    last_dropped_at: updated.last_dropped_at,
  };
}
