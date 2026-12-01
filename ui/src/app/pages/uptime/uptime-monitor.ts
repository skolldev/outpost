import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  inject,
  input,
  signal,
} from '@angular/core';
import { DatePipe, NgTemplateOutlet } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import {
  catchError,
  distinctUntilChanged,
  firstValueFrom,
  forkJoin,
  map,
  of,
  switchMap,
} from 'rxjs';
import { HlmAlert, HlmAlertDescription, HlmAlertTitle } from '@spartan-ng/helm/alert';
import { HlmBadge } from '@spartan-ng/helm/badge';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmCard } from '@spartan-ng/helm/card';
import {
  HlmEmpty,
  HlmEmptyDescription,
  HlmEmptyHeader,
  HlmEmptyTitle,
} from '@spartan-ng/helm/empty';
import { HlmSpinner } from '@spartan-ng/helm/spinner';

import { Api } from '../../core/api';
import { Feedback } from '../../core/feedback';
import {
  UptimeFailedCheck,
  UptimeFailedCheckPage,
  UptimeIncidentEntry,
  UptimeMonitorOverview,
} from '../../core/models';
import { FailureDetailsView, failureHeadline } from './failure-details';
import {
  UptimeStripes,
  formatUtcDay,
  intervalLabel,
  uptimeStatusColor,
  uptimeStatusLabel,
} from './uptime-stripes';

/** A failed-Check list that grows a page at a time. */
interface CheckList {
  checks: UptimeFailedCheck[];
  nextCursor: string | null;
  loadingMore: boolean;
}

type Loaded =
  | {
      kind: 'loaded';
      monitor: UptimeMonitorOverview;
      incidents: UptimeIncidentEntry[];
      page: UptimeFailedCheckPage;
    }
  | { kind: 'not-found' }
  | { kind: 'error' };

/** "10m", "1h 30m", "2d 3h" — the coarse span a reader takes in at a glance. */
export function formatSpan(ms: number): string {
  const minutes = Math.max(0, Math.round(ms / 60_000));
  if (minutes < 1) return '<1m';
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return minutes % 60 ? `${hours}h ${minutes % 60}m` : `${hours}h`;
  const days = Math.floor(hours / 24);
  return hours % 24 ? `${days}d ${hours % 24}h` : `${days}d`;
}

/**
 * One Uptime Monitor: its stripes, its Incident timeline, and its failed Uptime
 * Checks with what the URL answered. Fixed 90-day window like the Uptime page,
 * independent of the global range filter; `day` (a UTC date, from a stripe)
 * narrows both lists to that day.
 */
@Component({
  selector: 'app-uptime-monitor',
  imports: [
    DatePipe,
    NgTemplateOutlet,
    RouterLink,
    HlmAlert,
    HlmAlertTitle,
    HlmAlertDescription,
    HlmBadge,
    HlmButton,
    HlmCard,
    HlmEmpty,
    HlmEmptyHeader,
    HlmEmptyTitle,
    HlmEmptyDescription,
    HlmSpinner,
    FailureDetailsView,
    UptimeStripes,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './uptime-monitor.html',
})
export class UptimeMonitorPage {
  private readonly api = inject(Api);
  private readonly feedback = inject(Feedback);
  private readonly destroyRef = inject(DestroyRef);

  /** Route path param. */
  readonly id = input.required<string>();
  /** Route query param: a UTC date (`YYYY-MM-DD`), or absent for the whole window. */
  readonly day = input<string | undefined>(undefined);

  readonly monitorId = computed(() => Number(this.id()));
  readonly selectedDay = computed(() => this.day() || null);
  readonly selectedDayLabel = computed(() => {
    const day = this.selectedDay();
    return day ? formatUtcDay(day) : null;
  });

  readonly loading = signal(true);
  readonly notFound = signal(false);
  readonly error = signal(false);
  readonly monitor = signal<UptimeMonitorOverview | null>(null);
  readonly incidents = signal<UptimeIncidentEntry[]>([]);
  readonly failed = signal<CheckList>({ checks: [], nextCursor: null, loadingMore: false });
  /** Failed Checks of each expanded Incident, by Incident id. */
  readonly expanded = signal<Record<number, CheckList>>({});

  readonly failureHeadline = failureHeadline;

  constructor() {
    toObservable(computed(() => ({ id: this.monitorId(), day: this.selectedDay() })))
      .pipe(
        distinctUntilChanged((a, b) => a.id === b.id && a.day === b.day),
        switchMap(({ id, day }) => {
          this.loading.set(true);
          return forkJoin({
            monitor: this.api.uptimeMonitorOverview(id),
            incidents: this.api.uptimeIncidents(id, day),
            page: this.api.uptimeFailedChecks(id, { day }),
          }).pipe(
            map(({ monitor, incidents, page }): Loaded => ({
              kind: 'loaded',
              monitor,
              incidents: incidents.incidents,
              page,
            })),
            catchError((e: unknown) =>
              of<Loaded>(
                e instanceof HttpErrorResponse && e.status === 404
                  ? { kind: 'not-found' }
                  : { kind: 'error' },
              ),
            ),
          );
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((result) => this.apply(result));
  }

  readonly statusLabel = uptimeStatusLabel;
  readonly statusColor = uptimeStatusColor;
  readonly intervalLabel = intervalLabel;

  /** Downtime runs from recognition, matching the Notifications already sent. */
  downtime(incident: UptimeIncidentEntry): string {
    const end = incident.closed_at ? Date.parse(incident.closed_at) : Date.now();
    return formatSpan(end - Date.parse(incident.opened_at));
  }

  /** How long the run of failures preceded recognition, or null when it didn't. */
  leadUp(incident: UptimeIncidentEntry): string | null {
    if (incident.first_failed_at === null) return null;
    const lead = Date.parse(incident.opened_at) - Date.parse(incident.first_failed_at);
    return lead >= 30_000 ? formatSpan(lead) : null;
  }

  async loadMore(): Promise<void> {
    const list = this.failed();
    if (!list.nextCursor) return;
    this.failed.set({ ...list, loadingMore: true });
    const page = await this.fetch({ day: this.selectedDay(), cursor: list.nextCursor });
    this.failed.set(this.grow(list, page));
  }

  async toggleIncident(incident: UptimeIncidentEntry): Promise<void> {
    const current = this.expanded();
    if (current[incident.id]) {
      const rest = { ...current };
      delete rest[incident.id];
      this.expanded.set(rest);
      return;
    }
    const empty: CheckList = { checks: [], nextCursor: null, loadingMore: true };
    this.expanded.set({ ...current, [incident.id]: empty });
    const page = await this.fetch({ incidentId: incident.id });
    this.expanded.update((all) => ({ ...all, [incident.id]: this.grow(empty, page) }));
  }

  async loadMoreForIncident(incidentId: number): Promise<void> {
    const list = this.expanded()[incidentId];
    if (!list?.nextCursor) return;
    this.expanded.update((all) => ({ ...all, [incidentId]: { ...list, loadingMore: true } }));
    const page = await this.fetch({ incidentId, cursor: list.nextCursor });
    this.expanded.update((all) => ({ ...all, [incidentId]: this.grow(list, page) }));
  }

  private async fetch(filter: {
    day?: string | null;
    incidentId?: number;
    cursor?: string | null;
  }): Promise<UptimeFailedCheckPage | null> {
    try {
      return await firstValueFrom(this.api.uptimeFailedChecks(this.monitorId(), filter));
    } catch {
      this.feedback.error('Could not load more failed checks. Try again.');
      return null;
    }
  }

  /** Appends a page; a failed fetch keeps what's shown and leaves the cursor to retry. */
  private grow(list: CheckList, page: UptimeFailedCheckPage | null): CheckList {
    if (page === null) return { ...list, loadingMore: false };
    return {
      checks: [...list.checks, ...page.failed_checks],
      nextCursor: page.next_cursor,
      loadingMore: false,
    };
  }

  private apply(result: Loaded): void {
    this.loading.set(false);
    this.notFound.set(result.kind === 'not-found');
    this.error.set(result.kind === 'error');
    this.expanded.set({});
    if (result.kind !== 'loaded') {
      this.monitor.set(null);
      return;
    }
    this.monitor.set(result.monitor);
    this.incidents.set(result.incidents);
    this.failed.set({
      checks: result.page.failed_checks,
      nextCursor: result.page.next_cursor,
      loadingMore: false,
    });
  }
}
