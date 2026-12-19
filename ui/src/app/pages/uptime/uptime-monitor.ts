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
import { Params, RouterLink } from '@angular/router';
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
import { GlobalFilters } from '../../core/filters';
import {
  UptimeFailedCheck,
  UptimeFailedCheckPage,
  UptimeIncidentEntry,
  UptimeMonitorOverview,
} from '../../core/models';
import { FailureDetailsView, failureHeadline } from './failure-details';
import { firstFailure, incidentScope } from './incident-window';
import {
  UptimeStripes,
  formatUtcDay,
  intervalLabel,
  uptimeStatusColor,
  uptimeStatusLabel,
} from './uptime-stripes';

const MINUTE_MS = 60_000;

interface CheckList {
  checks: UptimeFailedCheck[];
  nextCursor: string | null;
  loadingMore: boolean;
}

interface IncidentLink {
  label: string;
  path: string;
  params: Params;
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

export function formatSpan(ms: number): string {
  const minutes = Math.max(0, Math.round(ms / 60_000));
  if (minutes < 1) return '<1m';
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return minutes % 60 ? `${hours}h ${minutes % 60}m` : `${hours}h`;
  const days = Math.floor(hours / 24);
  return hours % 24 ? `${days}d ${hours % 24}h` : `${days}d`;
}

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
  private readonly filters = inject(GlobalFilters);

  readonly id = input.required<string>();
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
  readonly expanded = signal<Record<number, CheckList>>({});

  private readonly now = signal(Date.now());

  readonly incidentLinks = computed(() => {
    const monitor = this.monitor();
    if (!monitor) return new Map<number, IncidentLink[]>();
    const now = this.now();
    return new Map(
      this.incidents().map((incident) => {
        const params = this.filters.linkParams(incidentScope(incident, monitor, now));
        return [
          incident.id,
          [
            { label: 'View logs', path: '/logs', params },
            { label: 'View issues', path: '/issues', params: { ...params, status: '' } },
            { label: 'View traces', path: '/traces', params },
          ],
        ] as [number, IncidentLink[]];
      }),
    );
  });

  readonly failureHeadline = failureHeadline;
  readonly firstFailure = firstFailure;

  constructor() {
    const tick = setInterval(() => this.now.set(Date.now()), MINUTE_MS);
    this.destroyRef.onDestroy(() => clearInterval(tick));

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

  downtime(incident: UptimeIncidentEntry): string {
    const end = incident.closed_at ? Date.parse(incident.closed_at) : Date.now();
    return formatSpan(end - Date.parse(incident.opened_at));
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
