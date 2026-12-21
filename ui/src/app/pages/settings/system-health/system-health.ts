import { DatePipe } from '@angular/common';
import { httpResource } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  signal,
  untracked,
} from '@angular/core';
import { HlmAlert, HlmAlertDescription, HlmAlertTitle } from '@spartan-ng/helm/alert';
import { HlmBadge } from '@spartan-ng/helm/badge';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmSpinner } from '@spartan-ng/helm/spinner';

import { API_BASE } from '../../../core/api-base';
import {
  HealthReason,
  HealthReasonCode,
  HealthStatus,
  IngestHealth,
  RetentionRun,
  SystemHealth,
} from '../../../core/models';
import { valueOr } from '../../../core/value-or';
import { formatBytes, formatCount, plural } from './health-format';
import { HealthReasons } from './health-reasons';

export const REFRESH_EVERY_MS = 30_000;
const DOCS = 'https://getoutpost.dev/docs';

const STATUS_LABELS: Record<HealthStatus, string> = {
  ok: 'OK',
  attention: 'Needs attention',
  problem: 'Problem',
  unavailable: 'Unavailable',
};

const STATUS_CLASSES: Record<HealthStatus, string> = {
  ok: 'border-[color-mix(in_oklch,var(--level-success)_30%,transparent)] bg-[var(--level-success-bg)] text-[var(--level-success)]',
  attention:
    'border-[color-mix(in_oklch,var(--level-warn)_30%,transparent)] bg-[var(--level-warn-bg)] text-[var(--level-warn)]',
  problem:
    'border-[color-mix(in_oklch,var(--level-error)_30%,transparent)] bg-[var(--level-error-bg)] text-[var(--level-error)]',
  unavailable: 'text-muted-foreground',
};

@Component({
  selector: 'app-health-status',
  imports: [HlmBadge],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<span hlmBadge variant="outline" [class]="classes()">{{ label() }}</span>`,
})
export class HealthStatusBadge {
  readonly status = input.required<HealthStatus>();
  readonly label = computed(() => STATUS_LABELS[this.status()]);
  readonly classes = computed(() => STATUS_CLASSES[this.status()]);
}

const REASON_CLASSES: Record<HealthReason['status'], string> = {
  attention: 'font-medium text-[var(--level-warn)]',
  problem: 'font-medium text-[var(--level-error)]',
};

const SECTIONS = [
  { key: 'ingest', id: 'health-ingest', name: 'Ingest' },
  { key: 'database', id: 'health-database', name: 'Database' },
  { key: 'storage', id: 'health-storage', name: 'Storage' },
  { key: 'retention', id: 'health-retention', name: 'Data retention' },
  { key: 'uptime', id: 'health-uptime', name: 'Uptime checker' },
] as const;

interface Concern {
  status: HealthReason['status'];
  label: string;
  sections: { id: string; name: string }[];
}

function concernsIn(health: SystemHealth): Concern[] {
  const having = (status: HealthStatus) =>
    SECTIONS.filter((section) => health[section.key].status === status);
  const problems = having('problem');
  const attention = having('attention');
  const concerns: Concern[] = [
    { status: 'problem', label: plural(problems.length, 'problem'), sections: problems },
    {
      status: 'attention',
      label: `${attention.length} ${attention.length === 1 ? 'needs' : 'need'} attention`,
      sections: attention,
    },
  ];
  return concerns.filter((concern) => concern.sections.length > 0);
}

function spoken(concerns: Concern[]): string {
  return concerns
    .map(({ label, sections }) => ` ${label}: ${sections.map(({ name }) => name).join(', ')}.`)
    .join('');
}

@Component({
  selector: 'app-system-health-settings',
  imports: [
    DatePipe,
    HealthReasons,
    HealthStatusBadge,
    HlmAlert,
    HlmAlertDescription,
    HlmAlertTitle,
    HlmButton,
    HlmSpinner,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './system-health.html',
})
export class SystemHealthSettings {
  readonly docs = DOCS;
  readonly bytes = formatBytes;
  readonly count = formatCount;
  readonly reasonClasses = REASON_CLASSES;

  private readonly resource = httpResource<SystemHealth>(() => `${API_BASE}/system-health`);
  private readonly received = valueOr<SystemHealth | null>(this.resource, null);
  readonly health = linkedSignal<SystemHealth | null, SystemHealth | null>({
    source: this.received,
    computation: (received, shown) => received ?? shown?.value ?? null,
  });
  readonly loading = this.resource.isLoading;
  readonly failed = linkedSignal<{ loading: boolean; failed: boolean }, boolean>({
    source: () => ({
      loading: this.resource.isLoading(),
      failed: this.resource.error() !== undefined,
    }),
    computation: (next, shown) => (next.loading && shown ? shown.value : next.failed),
  });
  readonly concerns = computed(() => {
    const health = this.health();
    return health ? concernsIn(health) : [];
  });
  readonly announcement = signal('');

  private readonly reasonStatuses = computed(() => {
    const health = this.health();
    if (!health) return new Map<HealthReasonCode, HealthReason['status']>();
    const { ingest, database, retention, uptime } = health;
    return new Map(
      [ingest, database, retention, uptime]
        .flatMap((section) => section.reasons)
        .map(({ code, status }) => [code, status]),
    );
  });
  private refreshAsked = false;
  private lastSettled: { health: SystemHealth | null; failed: boolean } | null = null;

  readonly windowLabel = computed(() => {
    const window = this.health()?.window;
    if (!window) return '';
    const span =
      window.minutes < 1
        ? 'less than a minute'
        : window.minutes === 1
          ? '1 minute'
          : `${window.minutes} minutes`;
    return window.since_start
      ? `Counts cover the time since Outpost last started, ${span} ago. They restart from zero with Outpost.`
      : `Counts cover the last ${span}.`;
  });

  readonly maxWeekBytes = computed(() =>
    Math.max(1, ...(this.health()?.storage.weeks ?? []).map((week) => week.bytes)),
  );

  constructor() {
    effect(() => {
      if (this.loading()) return;
      const settled = { health: this.health(), failed: this.failed() };
      untracked(() => this.announce(settled));
    });
    const refreshIfVisible = () => {
      if (document.visibilityState === 'visible') this.refresh();
    };
    const timer = setInterval(refreshIfVisible, REFRESH_EVERY_MS);
    document.addEventListener('visibilitychange', refreshIfVisible);
    inject(DestroyRef).onDestroy(() => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refreshIfVisible);
    });
  }

  refresh(): void {
    this.resource.reload();
  }

  refreshNow(): void {
    this.refreshAsked = true;
    this.announcement.set('');
    this.refresh();
  }

  jumpTo(event: Event, id: string): void {
    event.preventDefault();
    const heading = document.getElementById(id);
    heading?.closest('section')?.scrollIntoView?.({ block: 'start' });
    heading?.focus({ preventScroll: true });
  }

  highlight(...codes: HealthReasonCode[]): string {
    const statuses = codes.map((code) => this.reasonStatuses().get(code));
    const worst = statuses.includes('problem') ? 'problem' : statuses.find(Boolean);
    return worst ? REASON_CLASSES[worst] : '';
  }

  private announce(settled: { health: SystemHealth | null; failed: boolean }): void {
    const before = this.lastSettled;
    const asked = this.refreshAsked;
    this.lastSettled = settled;
    this.refreshAsked = false;
    const { health, failed } = settled;
    if (failed) {
      if (asked && before?.failed) this.announcement.set('Could not refresh system health.');
      return;
    }
    if (!health) return;
    const shown = before?.health;
    if (!shown || asked || before.failed) {
      const verb = shown ? 'refreshed' : 'loaded';
      this.announcement.set(`System health ${verb}.${spoken(concernsIn(health))}`);
      return;
    }
    const changes = SECTIONS.filter(({ key }) => health[key].status !== shown[key].status).map(
      ({ key, name }) => `${name}: ${STATUS_LABELS[health[key].status]}.`,
    );
    if (changes.length) this.announcement.set(changes.join(' '));
  }

  workers(ingest: IngestHealth): string {
    const running = `${ingest.alive_workers} of ${ingest.worker_count} running`;
    return ingest.stalled_seconds === null
      ? running
      : `Stalled for ${ingest.stalled_seconds} s, ${running}`;
  }

  queueWait(ingest: IngestHealth): string {
    const waits = Object.entries(ingest.queue_wait_p95_millis).map(
      ([signal, millis]) => `${signal} ${formatCount(millis ?? 0)} ms`,
    );
    return waits.length === 0 ? 'No telemetry in the last 2 minutes' : waits.join(', ');
  }

  outcome(run: RetentionRun): string {
    if (run.failed) return 'Failed';
    if (run.deferred_projects > 0 || run.timed_out_steps > 0) {
      return `Unfinished: ${plural(run.deferred_projects, 'project')} deferred, ${plural(run.timed_out_steps, 'step')} timed out`;
    }
    return 'Succeeded';
  }
}
