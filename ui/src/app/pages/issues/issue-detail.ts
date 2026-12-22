import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterRenderEffect,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { DatePipe, DecimalPipe, NgTemplateOutlet } from '@angular/common';
import { httpResource } from '@angular/common/http';
import { Params, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmButtonGroup } from '@spartan-ng/helm/button-group';
import { HlmKbd } from '@spartan-ng/helm/kbd';
import { HlmTooltip } from '@spartan-ng/helm/tooltip';
import { HlmBadge } from '@spartan-ng/helm/badge';
import { HlmSkeleton } from '@spartan-ng/helm/skeleton';
import { HlmAlertDialogImports } from '@spartan-ng/helm/alert-dialog';
import { HlmDropdownMenuImports } from '@spartan-ng/helm/dropdown-menu';
import { NgIconComponent, provideIcons } from '@ng-icons/core';
import {
  lucideCheck,
  lucideChevronLeft,
  lucideChevronRight,
  lucideCopy,
  lucideEllipsis,
} from '@ng-icons/lucide';
import {
  HlmEmpty,
  HlmEmptyContent,
  HlmEmptyDescription,
  HlmEmptyHeader,
  HlmEmptyTitle,
} from '@spartan-ng/helm/empty';

import { Clipboard } from '../../core/clipboard';
import { Api } from '../../core/api';
import { API_BASE } from '../../core/api-base';
import { Feedback } from '../../core/feedback';
import { GlobalFilters, environmentPhrase } from '../../core/filters';
import { logContextParams } from '../../core/log-context';
import { isNotFound } from '../../core/is-not-found';
import { IssuePosition, IssueTrail } from '../../core/issue-trail';
import { IssueTriage, TriageAction, TriageChange, TriagePlan } from '../../core/issue-triage';
import { PageTitle } from '../../core/page-title';
import { ProjectsStore } from '../../core/projects';
import { EventFrequency, EventFrequencyFilters, IssueDetail, LogRecord } from '../../core/models';
import { toQueryParams } from '../../core/query-params';
import { latestValue } from '../../core/latest-value';
import {
  Shortcut,
  ShortcutGroup,
  ariaKeys,
  commandFor,
  hint,
  isPageShortcut,
  keyLabel,
} from '../../shared/keyboard';
import { FrequencyStrip } from '../../shared/frequency-strip';
import { IssueStatusBadge } from '../../shared/issue-status-badge';
import { LevelBadge } from '../../shared/level-badge';
import { ProjectLabel } from '../../shared/project-label';
import { HELP_SHORTCUT, ShortcutsHelp } from '../../shared/shortcuts-help';
import { FULL_TIMESTAMP, timeAgo } from '../../shared/ui';
import { EventContentsView } from './event-contents-view';
import { eventViewing } from './event-viewing';

@Component({
  selector: 'app-issue-detail',
  imports: [
    DatePipe,
    DecimalPipe,
    NgTemplateOutlet,
    RouterLink,
    LevelBadge,
    IssueStatusBadge,
    FrequencyStrip,
    ProjectLabel,
    HlmButton,
    HlmButtonGroup,
    HlmKbd,
    HlmTooltip,
    HlmBadge,
    HlmSkeleton,
    HlmAlertDialogImports,
    HlmDropdownMenuImports,
    NgIconComponent,
    HlmEmpty,
    HlmEmptyHeader,
    HlmEmptyTitle,
    HlmEmptyDescription,
    HlmEmptyContent,
    ShortcutsHelp,
    EventContentsView,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown)': 'onKeydown($event)' },
  providers: [
    provideIcons({
      lucideCheck,
      lucideChevronLeft,
      lucideChevronRight,
      lucideCopy,
      lucideEllipsis,
    }),
  ],
  templateUrl: './issue-detail.html',
})
export class IssueDetailPage {
  private readonly clipboard = inject(Clipboard);
  private readonly api = inject(Api);
  private readonly feedback = inject(Feedback);
  private readonly triage = inject(IssueTriage);
  readonly filters = inject(GlobalFilters);
  private readonly projects = inject(ProjectsStore);
  private readonly trail = inject(IssueTrail);
  private readonly pageTitle = inject(PageTitle);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly heading = viewChild<ElementRef<HTMLElement>>('heading');
  private readonly backLink = viewChild<ElementRef<HTMLAnchorElement>>('backLink');

  readonly id = input.required<string>();
  readonly position = computed(() => this.trail.positionOf(Number(this.id())));

  private loadedIssue: string | null = null;
  private issueRequests = 0;
  private revealOnLoad = false;
  private destroyed = false;

  readonly issue = linkedSignal<string, IssueDetail | null>({
    source: this.id,
    computation: () => null,
  });
  readonly issueProblem = signal<'not-found' | 'failed' | null>(null);
  readonly viewing = eventViewing(computed(() => this.issue()?.id ?? null));
  readonly logs = this.viewing.logs;
  readonly announcement = signal('');
  readonly statusPending = this.triage.pending;
  readonly resolvePlan = computed(() => this.planFor('resolve'));
  readonly mutePlan = computed(() => this.planFor('mute'));
  readonly dropConfirmOpen = signal(false);
  readonly shortcutsOpen = signal(false);
  readonly shortcuts = DETAIL_SHORTCUTS;
  readonly keys = DETAIL_KEYS;
  readonly ariaKeys = ariaKeys;
  readonly hint = hint;
  readonly loadingMoreIssues = signal(false);

  readonly timeAgo = timeAgo;
  readonly FULL_TIMESTAMP = FULL_TIMESTAMP;
  readonly copiedEventId = signal<string | null>(null);

  private readonly frequencyResource = httpResource<EventFrequency>(() => {
    if (!this.issue()) return undefined;
    return {
      url: `${API_BASE}/issues/${this.id()}/frequency`,
      params: toQueryParams<EventFrequencyFilters>({
        environment: this.filters.environments(),
        from: this.filters.from(),
      }),
    };
  });

  readonly frequency = latestValue(this.frequencyResource, () => this.id());
  readonly frequencyFailed = computed(() => this.frequencyResource.status() === 'error');

  readonly frequencyPeriod = computed(() => {
    const when = this.filters.rangePhrase() ?? 'since first seen';
    const where = environmentPhrase(this.filters.environments());
    return where ? `${when} ${where}` : when;
  });

  retryFrequency(): void {
    this.frequencyResource.reload();
  }

  readonly showProject = computed(
    () => this.projects.severalProjects() && this.filters.project().length !== 1,
  );

  constructor() {
    this.triage.onChanged((change) => this.onTriaged(change));
    inject(DestroyRef).onDestroy(() => (this.destroyed = true));
    effect(() => {
      const id = this.id();
      untracked(() => {
        if (id === this.loadedIssue) return;
        this.revealOnLoad = this.loadedIssue !== null;
        this.reload();
      });
    });
    effect(() => {
      const issue = this.issue();
      if (issue) this.pageTitle.name(issue.title);
    });
    afterRenderEffect(() => {
      const heading = this.heading();
      if (!heading || !this.revealOnLoad) return;
      this.revealOnLoad = false;
      this.host.nativeElement.scrollIntoView?.({ block: 'start' });
      heading.nativeElement.focus({ preventScroll: true });
    });
  }

  onKeydown(event: KeyboardEvent): void {
    if (!isPageShortcut(event) || this.shortcutsOpen() || this.dropConfirmOpen()) return;
    const command = commandFor(event.key, DETAIL_KEYS);
    const action = command && this.actionFor(command);
    if (!action) return;
    event.preventDefault();
    action();
  }

  private actionFor(command: DetailCommand): (() => void) | null {
    const neighbours = this.viewing.neighbours();
    const position = this.position();
    switch (command) {
      case 'help':
        return () => this.shortcutsOpen.set(true);
      case 'nextIssue':
        return position ? () => void this.stepIssue(1) : null;
      case 'previousIssue':
        return position ? () => void this.stepIssue(-1) : null;
      case 'backToList': {
        const link = this.backLink();
        return link ? () => link.nativeElement.click() : null;
      }
      case 'resolve':
      case 'mute': {
        const plan = this.planFor(command);
        return plan && (() => this.apply(plan));
      }
      case 'undo':
        return this.triage.canUndo() ? () => void this.triage.undo() : null;
      case 'newerEvent':
        return this.steppingTo(neighbours?.newer);
      case 'olderEvent':
        return this.steppingTo(neighbours?.older);
    }
  }

  private steppingTo(eventId: string | null | undefined): (() => void) | null {
    return eventId ? () => void this.viewing.goTo(eventId) : null;
  }

  async stepIssue(step: 1 | -1): Promise<void> {
    const position = this.position();
    if (!position) return;
    if (step > 0 && position.next === null && position.hasMore) {
      if (this.loadingMoreIssues()) return;
      this.loadingMoreIssues.set(true);
      try {
        await this.trail.extend();
      } catch {
        this.feedback.error('Couldn’t load the next issues in the list. Try again.');
        return;
      } finally {
        this.loadingMoreIssues.set(false);
      }
    }
    const current = this.position();
    const target = step > 0 ? current?.next : current?.previous;
    if (target != null) this.trail.open(target);
  }

  copyEventId(id: string): void {
    void this.clipboard.copy(id, 'event id').then((copied) => {
      if (!copied) {
        this.feedback.error('Couldn’t copy the event ID.');
        return;
      }
      this.copiedEventId.set(id);
      setTimeout(() => {
        if (this.copiedEventId() === id) this.copiedEventId.set(null);
      }, 1500);
    });
  }

  private async loadIssue(issueId: number): Promise<void> {
    const request = ++this.issueRequests;
    this.announcement.set('');
    this.issueProblem.set(null);
    if (!Number.isSafeInteger(issueId) || issueId < 1) {
      this.issueProblem.set('not-found');
      return;
    }
    let issue: IssueDetail;
    try {
      issue = await firstValueFrom(this.api.issue(issueId));
    } catch (error) {
      if (request === this.issueRequests) {
        this.issueProblem.set(isNotFound(error) ? 'not-found' : 'failed');
      }
      return;
    }
    if (request !== this.issueRequests) return;
    this.issue.set(issue);
    void this.placeInList(issue);
  }

  private async placeInList(issue: IssueDetail): Promise<void> {
    const rebuilt = await this.trail.rebuildFor(issue, () => this.stillShowing(issue));
    const position = this.position();
    if (!rebuilt || !position) return;
    if (position.widenedFrom) this.announcement.set(positionHint(position));
  }

  readonly positionHint = positionHint;

  private stillShowing(issue: IssueDetail): boolean {
    return !this.destroyed && Number(this.id()) === issue.id && this.issue()?.id === issue.id;
  }

  reload(): void {
    this.loadedIssue = this.id();
    this.trail.leftFrom(Number(this.loadedIssue));
    void this.loadIssue(Number(this.loadedIssue));
  }

  readonly withoutEvent: Params = { event: null };

  readonly releaseLink = computed<Params | null>(() => {
    const event = this.viewing.event();
    if (!event?.release) return null;
    return this.releaseParams(event.project_id, event.release);
  });

  private readonly eventSpanId = computed<string | null>(() => {
    const span = this.viewing.event()?.data.contexts?.['trace']?.['span_id'];
    return typeof span === 'string' && span ? span : null;
  });

  readonly traceLink = computed<Params>(() => {
    const span = this.eventSpanId();
    return this.filters.linkParams(span ? { span } : undefined);
  });

  releaseParams(projectId: number, release: string): Params {
    return this.filters.linkParams({ project: [projectId], release });
  }

  logRecordLink(record: LogRecord): Params {
    return this.filters.linkParams(logContextParams(record));
  }

  statusHint(plan: TriagePlan, shortcut: Shortcut): string {
    return `${plan.outcome.consequence} Shortcut: ${shortcut.keys.map(keyLabel).join(' or ')}`;
  }

  apply(plan: TriagePlan): void {
    void this.triage.apply(plan);
  }

  confirmDrop(): void {
    this.dropConfirmOpen.set(false);
    this.setDropping(true);
  }

  setDropping(drops: boolean): void {
    const issue = this.issue();
    if (issue) void this.triage.setDropping(issue, drops);
  }

  private planFor(action: TriageAction): TriagePlan | null {
    const issue = this.issue();
    return issue && this.triage.plan([issue], action);
  }

  private onTriaged({ issues, outcome }: TriageChange): void {
    const mine = issues.find((issue) => issue.id === Number(this.id()));
    if (!mine) return;
    if (this.issue()) this.issue.set(mine);
    else this.reload();
    this.announcement.set(`${outcome.message} ${outcome.consequence}`);
  }
}

function positionHint(position: IssuePosition): string {
  const count = (n: number) => n.toLocaleString('en-US');
  const place = `${count(position.index + 1)} of ${count(position.total)}${position.hasMore ? '+' : ''}`;
  return position.widenedFrom
    ? `Not in ${position.widenedFrom}. ${place} in ${position.listLabel}.`
    : `${place} in ${position.listLabel}`;
}

const DETAIL_KEYS = {
  nextIssue: { keys: ['j'], action: 'Next issue in the list' },
  previousIssue: { keys: ['k'], action: 'Previous issue in the list' },
  backToList: { keys: ['u'], action: 'Back to the list' },
  resolve: { keys: ['r', 'e'], action: 'Resolve or unresolve' },
  mute: { keys: ['m'], action: 'Mute or unmute' },
  undo: { keys: ['z'], action: 'Undo the last status change' },
  newerEvent: { keys: ['['], action: 'Newer event' },
  olderEvent: { keys: [']'], action: 'Older event' },
  help: HELP_SHORTCUT,
} as const satisfies Record<string, Shortcut>;

type DetailCommand = keyof typeof DETAIL_KEYS;

const DETAIL_SHORTCUTS: readonly ShortcutGroup[] = [
  {
    title: 'Issue',
    shortcuts: [
      DETAIL_KEYS.nextIssue,
      DETAIL_KEYS.previousIssue,
      DETAIL_KEYS.backToList,
      DETAIL_KEYS.resolve,
      DETAIL_KEYS.mute,
      DETAIL_KEYS.undo,
    ],
  },
  { title: 'Events', shortcuts: [DETAIL_KEYS.newerEvent, DETAIL_KEYS.olderEvent] },
  { title: 'Help', shortcuts: [DETAIL_KEYS.help] },
];
