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
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { DatePipe, DecimalPipe, NgTemplateOutlet } from '@angular/common';
import { HttpErrorResponse, httpResource } from '@angular/common/http';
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
import { HlmAlert, HlmAlertTitle, HlmAlertDescription } from '@spartan-ng/helm/alert';
import {
  HlmEmpty,
  HlmEmptyContent,
  HlmEmptyDescription,
  HlmEmptyHeader,
  HlmEmptyTitle,
} from '@spartan-ng/helm/empty';

import { Clipboard } from '../../core/clipboard';
import { SelfMonitoring } from '../../core/self-monitoring';
import { RELEASE_PAGE } from '../../core/release-link';
import { Api } from '../../core/api';
import { API_BASE } from '../../core/api-base';
import { Feedback } from '../../core/feedback';
import { GlobalFilters, environmentPhrase } from '../../core/filters';
import { logContextParams, traceLogsParams } from '../../core/log-context';
import { IssuePosition, IssueTrail } from '../../core/issue-trail';
import { IssueTriage, TriageAction, TriageChange, TriagePlan } from '../../core/issue-triage';
import { PageTitle } from '../../core/page-title';
import { ProjectsStore } from '../../core/projects';
import {
  Breadcrumb,
  EventDetail,
  EventFrequency,
  EventFrequencyFilters,
  EventPage,
  IssueDetail,
  LogFilters,
  LogRecord,
  SentryException,
  StackFrame,
} from '../../core/models';
import { toQueryParams } from '../../core/query-params';
import { param, urlState } from '../../core/url-state';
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
import { LEVEL_COLOR, LevelBadge, resolveLevel } from '../../shared/level-badge';
import { ProjectLabel } from '../../shared/project-label';
import { HELP_SHORTCUT, ShortcutsHelp } from '../../shared/shortcuts-help';
import { FULL_TIMESTAMP, timeAgo } from '../../shared/ui';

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
    HlmAlert,
    HlmAlertTitle,
    HlmAlertDescription,
    HlmEmpty,
    HlmEmptyHeader,
    HlmEmptyTitle,
    HlmEmptyDescription,
    HlmEmptyContent,
    ShortcutsHelp,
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
  private readonly monitoring = inject(SelfMonitoring);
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

  private readonly url = urlState({ event: param.string() });
  readonly eventId = this.url.select('event');
  private loadedIssue: string | null = null;
  private issueRequests = 0;
  private shownEventId: string | null = null;
  private eventRequests = 0;
  private revealOnLoad = false;
  private destroyed = false;

  readonly issue = signal<IssueDetail | null>(null);
  readonly issueProblem = signal<'not-found' | 'failed' | null>(null);
  readonly event = signal<EventDetail | null>(null);
  readonly eventProblem = signal<'none' | 'missing' | 'failed' | null>(null);
  readonly openVendorRuns = signal<ReadonlySet<StackFrame>>(new Set());
  readonly expandedCrumbs = signal<ReadonlySet<Breadcrumb>>(new Set());
  readonly expandedFrames = signal<ReadonlySet<StackFrame>>(new Set());
  readonly logsOpen = signal(true);
  readonly eventLogs = signal<LogRecord[] | null>(null);
  readonly logsFailed = signal(false);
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
      const eventId = this.eventId();
      untracked(() => {
        if (id !== this.loadedIssue) {
          this.revealOnLoad = this.loadedIssue !== null;
          this.reload();
        } else if (eventId !== this.shownEventId) {
          void this.showEvent();
        }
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
    const event = this.event();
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
        return event?.next_event_id ? () => void this.goTo(event.next_event_id!) : null;
      case 'olderEvent':
        return event?.prev_event_id ? () => void this.goTo(event.prev_event_id!) : null;
    }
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

  readonly exceptions = computed<SentryException[]>(() => {
    const event = this.event();
    return event ? exceptionsNewestFirst(event) : [];
  });

  readonly stacks = computed(() =>
    this.exceptions().map((exception) => ({
      exception,
      rows: frameRows(framesNewestFirst(exception)),
    })),
  );

  readonly currentLineTint = computed(
    () => `color-mix(in oklch, ${LEVEL_COLOR[resolveLevel(this.issue()?.level)]} 15%, transparent)`,
  );

  readonly symbolicationWarning = computed(() => {
    const event = this.event();
    if (!event) return null;
    const status = event.symbolication_status;
    if (status !== 'missing_sourcemap' && status !== 'partial') return null;
    return { status, missing: event.data._outpost_symbolication?.missing ?? [] };
  });

  readonly breadcrumbs = computed<Breadcrumb[]>(() => {
    const raw = this.event()?.data.breadcrumbs;
    if (!raw) return [];
    return Array.isArray(raw) ? raw : (raw.values ?? []);
  });

  readonly tags = computed<[string, string][]>(() => {
    const raw = this.event()?.data.tags;
    if (!raw) return [];
    return Array.isArray(raw) ? (raw as [string, string][]) : Object.entries(raw);
  });

  readonly contexts = computed<{ name: string; entries: [string, string][] }[]>(() => {
    const event = this.event();
    if (!event) return [];
    const sections: { name: string; entries: [string, string][] }[] = [];
    const user = event.data.user;
    if (user && Object.keys(user).length > 0) {
      sections.push({ name: 'user', entries: this.flatten(user) });
    }
    const contexts = event.data.contexts ?? {};
    for (const name of ['browser', 'os', 'runtime', 'device']) {
      const ctx = contexts[name];
      if (ctx && Object.keys(ctx).length > 0) {
        sections.push({ name, entries: this.flatten(ctx) });
      }
    }
    const request = event.data.request;
    if (request && (request.url || request.method)) {
      sections.push({
        name: 'request',
        entries: this.flatten({ method: request.method, url: request.url }),
      });
    }
    return sections;
  });

  isRunOpen(run: VendorRun): boolean {
    return this.openVendorRuns().has(run.frames[0]);
  }

  toggleVendorRun(run: VendorRun): void {
    this.openVendorRuns.set(toggled(this.openVendorRuns(), run.frames[0]));
  }

  vendorRunLabel(run: VendorRun): string {
    return `${run.frames.length} ${run.frames.length === 1 ? 'vendor frame' : 'vendor frames'}`;
  }

  hasContext(frame: StackFrame): boolean {
    return frame.context_line != null;
  }

  toggleFrame(frame: StackFrame): void {
    if (!this.hasContext(frame)) return;
    this.expandedFrames.set(toggled(this.expandedFrames(), frame));
  }

  contextLines(frame: StackFrame): { no: number; text: string; current: boolean }[] {
    const pre = frame.pre_context ?? [];
    const post = frame.post_context ?? [];
    const line = frame.lineno ?? 0;
    return [
      ...pre.map((text, i) => ({ no: line - pre.length + i, text, current: false })),
      { no: line, text: frame.context_line ?? '', current: true },
      ...post.map((text, i) => ({ no: line + 1 + i, text, current: false })),
    ];
  }

  crumbTime(crumb: Breadcrumb): Date | null {
    if (crumb.timestamp == null) return null;
    const date =
      typeof crumb.timestamp === 'number'
        ? new Date(crumb.timestamp * 1000)
        : new Date(crumb.timestamp);
    return Number.isNaN(date.getTime()) ? null : date;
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

  crumbExpandable(crumb: Breadcrumb): boolean {
    const category = crumb.category || crumb.type || '';
    return (
      category.length > CRUMB_CATEGORY_FITS ||
      this.crumbText(crumb).length > CRUMB_TEXT_FITS ||
      (!!crumb.message && this.crumbData(crumb).length > 0)
    );
  }

  toggleCrumb(crumb: Breadcrumb): void {
    this.expandedCrumbs.set(toggled(this.expandedCrumbs(), crumb));
  }

  crumbData(crumb: Breadcrumb): [string, string][] {
    return crumb.data ? this.flatten(crumb.data) : [];
  }

  crumbText(crumb: Breadcrumb): string {
    if (crumb.message) return crumb.message;
    if (crumb.data) {
      return Object.entries(crumb.data)
        .map(([k, v]) => `${k}=${String(v)}`)
        .join(' ');
    }
    return '';
  }

  private flatten(obj: Record<string, unknown>): [string, string][] {
    return Object.entries(obj)
      .filter(([, v]) => v != null && typeof v !== 'object')
      .map(([k, v]) => [k, String(v)] as [string, string]);
  }

  private async loadIssue(issueId: number): Promise<void> {
    const request = ++this.issueRequests;
    this.announcement.set('');
    this.eventRequests++;
    this.issue.set(null);
    this.issueProblem.set(null);
    this.event.set(null);
    this.eventProblem.set(null);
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
    await this.showEvent();
  }

  private async placeInList(issue: IssueDetail): Promise<void> {
    const rebuilt = await this.trail.rebuildFor(issue, () => this.stillShowing(issue));
    const position = this.position();
    if (!rebuilt || !position) return;
    if (position.widenedFrom) this.announcement.set(positionHint(position));
    if (rebuilt.environmentsChanged && !this.eventId()) void this.showEvent();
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

  async showEvent(): Promise<void> {
    const wanted = this.eventId();
    this.shownEventId = wanted;
    const event = await this.request(wanted);
    if (event) this.display(event);
  }

  goToLatest(): void {
    void this.goTo(LATEST);
  }

  async goTo(eventId: string): Promise<void> {
    const event = await this.request(eventId);
    if (!event) return;
    this.display(event);
    this.shownEventId = eventId;
    this.url.set({ event: eventId });
  }

  private async request(eventId: string): Promise<EventDetail | null> {
    const issue = this.issue();
    if (!issue) return null;
    const ticket = { issueId: issue.id, seq: ++this.eventRequests };
    return eventId === LATEST ? this.fetchLatest(ticket) : this.fetchEvent(ticket, eventId);
  }

  private isCurrent(ticket: EventTicket): boolean {
    return ticket.seq === this.eventRequests;
  }

  private async fetchLatest(ticket: EventTicket): Promise<EventDetail | null> {
    let page: EventPage;
    try {
      page = await firstValueFrom(
        this.api.issueEvents(ticket.issueId, this.filters.environments()),
      );
    } catch {
      return this.eventFailed(ticket, 'failed');
    }
    if (!this.isCurrent(ticket)) return null;
    if (page.events.length === 0) {
      this.eventProblem.set('none');
      return null;
    }
    return this.fetchEvent(ticket, page.events[0].id);
  }

  private async fetchEvent(ticket: EventTicket, eventId: string): Promise<EventDetail | null> {
    let event: EventDetail;
    try {
      event = await firstValueFrom(this.api.event(eventId));
    } catch (error) {
      return this.eventFailed(ticket, isNotFound(error) ? 'missing' : 'failed');
    }
    if (!this.isCurrent(ticket)) return null;
    if (event.issue_id === ticket.issueId) return event;
    this.monitoring.log('warn', 'Event belongs to another Issue', {
      issue_id: ticket.issueId,
      event_issue_id: event.issue_id,
    });
    return this.eventFailed(ticket, 'missing');
  }

  private display(event: EventDetail): void {
    const latest = exceptionsNewestFirst(event).at(0);
    const frames = latest ? framesNewestFirst(latest) : [];
    const first =
      frames.find((f) => f.in_app && this.hasContext(f)) ?? frames.find((f) => this.hasContext(f));
    this.expandedFrames.set(first ? new Set([first]) : new Set());
    this.expandedCrumbs.set(new Set());
    const hidingFirst = frameRows(frames).find(
      (row): row is VendorRun =>
        row.kind === 'vendor' && first !== undefined && row.frames.includes(first),
    );
    this.openVendorRuns.set(hidingFirst ? new Set([hidingFirst.frames[0]]) : new Set());
    this.eventProblem.set(null);
    this.event.set(event);
    this.eventLogs.set(null);
    this.logsFailed.set(false);
    if (this.logsOpen()) void this.loadEventLogs();
  }

  private eventFailed(ticket: EventTicket, problem: 'missing' | 'failed'): null {
    if (!this.isCurrent(ticket)) return null;
    if (this.event()) {
      this.feedback.error(
        problem === 'missing'
          ? 'That event isn’t stored any more.'
          : 'Couldn’t load that event. Try again.',
      );
    } else {
      this.eventProblem.set(problem);
    }
    return null;
  }

  readonly withoutEvent: Params = { event: null };

  readonly releaseLink = computed<Params | null>(() => {
    const event = this.event();
    if (!event?.release) return null;
    return this.releaseParams(event.project_id, event.release);
  });

  private readonly eventSpanId = computed<string | null>(() => {
    const span = this.event()?.data.contexts?.['trace']?.['span_id'];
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

  tagLink(key: string, value: string): { path: string; params: Params } | null {
    const event = this.event();
    if (!event) return null;
    if (key === 'environment') {
      return {
        path: '/issues',
        params: this.filters.linkParams({ project: [event.project_id], environment: [value] }),
      };
    }
    if (key === 'release') {
      return { path: RELEASE_PAGE, params: this.releaseParams(event.project_id, value) };
    }
    return null;
  }

  readonly logScope = computed<LogScope | null>(() => {
    const event = this.event();
    if (!event) return null;
    if (event.trace_id) {
      return {
        query: { trace_id: event.trace_id },
        link: traceLogsParams(event.trace_id),
        linkLabel: 'Logs in this trace',
        panelNote: 'same trace',
        noneFound: 'for this trace',
      };
    }
    const at = new Date(event.timestamp).getTime();
    const from = new Date(at - LOG_WINDOW_MS).toISOString();
    const to = new Date(at + LOG_WINDOW_MS).toISOString();
    return {
      query: { project: [event.project_id], from, to },
      link: this.filters.linkParams({ project: [event.project_id], window: `${from}..${to}` }),
      linkLabel: 'Logs within ±60 sec',
      panelNote: '±60 sec, same project',
      noneFound: 'within ±60 sec in this project',
    };
  });

  toggleLogs(): void {
    this.logsOpen.set(!this.logsOpen());
    if (this.logsOpen() && this.eventLogs() === null) void this.loadEventLogs();
  }

  retryLogs(): void {
    void this.loadEventLogs();
  }

  private async loadEventLogs(): Promise<void> {
    const event = this.event();
    const scope = this.logScope();
    if (!event || !scope) return;
    this.logsFailed.set(false);
    try {
      const page = await firstValueFrom(this.api.logs(scope.query));
      if (this.event() === event) this.eventLogs.set(page.logs);
    } catch {
      if (this.event() === event) this.logsFailed.set(true);
    }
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

const LATEST = '';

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

interface VendorRun {
  readonly kind: 'vendor';
  readonly frames: readonly StackFrame[];
}

type FrameRow = { readonly kind: 'frame'; readonly frame: StackFrame } | VendorRun;

function toggled<T>(set: ReadonlySet<T>, item: T): ReadonlySet<T> {
  const next = new Set(set);
  if (!next.delete(item)) next.add(item);
  return next;
}

function exceptionsNewestFirst(event: EventDetail): SentryException[] {
  const raw = event.data.exception;
  const chain = Array.isArray(raw) ? raw : (raw?.values ?? []);
  return [...chain].reverse();
}

function framesNewestFirst(exception: SentryException): StackFrame[] {
  return [...(exception.stacktrace?.frames ?? [])].reverse();
}

function frameRows(frames: readonly StackFrame[]): FrameRow[] {
  if (!frames.some((frame) => frame.in_app)) {
    return frames.map((frame) => ({ kind: 'frame', frame }));
  }
  const rows: FrameRow[] = [];
  let run: StackFrame[] | null = null;
  for (const frame of frames) {
    if (frame.in_app) {
      rows.push({ kind: 'frame', frame });
      run = null;
    } else if (run) {
      run.push(frame);
    } else {
      run = [frame];
      rows.push({ kind: 'vendor', frames: run });
    }
  }
  return rows;
}

const LOG_WINDOW_MS = 60_000;

const CRUMB_CATEGORY_FITS = 14;
const CRUMB_TEXT_FITS = 40;

interface LogScope {
  readonly query: LogFilters;
  readonly link: Params;
  readonly linkLabel: string;
  readonly panelNote: string;
  readonly noneFound: string;
}

interface EventTicket {
  readonly issueId: number;
  readonly seq: number;
}

function isNotFound(error: unknown): boolean {
  return error instanceof HttpErrorResponse && error.status === 404;
}
