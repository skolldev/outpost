import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  inject,
  input,
  signal,
} from '@angular/core';
import { DatePipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { Params, RouterLink } from '@angular/router';
import { catchError, distinctUntilChanged, forkJoin, map, of, switchMap, tap } from 'rxjs';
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
import { GlobalFilters } from '../../core/filters';
import { UptimeIncidentEntry, UptimeMonitorOverview } from '../../core/models';
import { FailedChecks } from './failed-checks';
import { firstFailure, incidentScope } from './incident-window';
import {
  UptimeStripes,
  formatUtcDay,
  intervalLabel,
  uptimeStatusColor,
  uptimeStatusLabel,
} from './uptime-stripes';

const MINUTE_MS = 60_000;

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
    FailedChecks,
    UptimeStripes,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './uptime-monitor.html',
})
export class UptimeMonitorPage {
  private readonly api = inject(Api);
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

  readonly notFound = signal(false);
  readonly error = signal(false);
  readonly monitor = signal<UptimeMonitorOverview | null>(null);
  readonly incidents = signal<UptimeIncidentEntry[]>([]);
  readonly loadingIncidents = signal(true);
  readonly expanded = signal<ReadonlySet<number>>(new Set());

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

  readonly firstFailure = firstFailure;

  constructor() {
    const tick = setInterval(() => this.now.set(Date.now()), MINUTE_MS);
    this.destroyRef.onDestroy(() => clearInterval(tick));

    toObservable(computed(() => ({ id: this.monitorId(), day: this.selectedDay() })))
      .pipe(
        distinctUntilChanged((a, b) => a.id === b.id && a.day === b.day),
        tap(() => this.loadingIncidents.set(true)),
        switchMap(({ id, day }) =>
          forkJoin({
            monitor: this.api.uptimeMonitorOverview(id),
            incidents: this.api.uptimeIncidents(id, day),
          }).pipe(
            map(({ monitor, incidents }): Loaded => ({
              kind: 'loaded',
              monitor,
              incidents: incidents.incidents,
            })),
            catchError((e: unknown) =>
              of<Loaded>(
                e instanceof HttpErrorResponse && e.status === 404
                  ? { kind: 'not-found' }
                  : { kind: 'error' },
              ),
            ),
          ),
        ),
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

  toggleIncident(incidentId: number): void {
    const expanded = new Set(this.expanded());
    if (!expanded.delete(incidentId)) expanded.add(incidentId);
    this.expanded.set(expanded);
  }

  private apply(result: Loaded): void {
    this.loadingIncidents.set(false);
    this.notFound.set(result.kind === 'not-found');
    this.error.set(result.kind === 'error');
    this.expanded.set(new Set());
    if (result.kind !== 'loaded') {
      this.monitor.set(null);
      return;
    }
    this.monitor.set(result.monitor);
    this.incidents.set(result.incidents);
  }
}
