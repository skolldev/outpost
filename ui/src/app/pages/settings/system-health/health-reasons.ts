import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

import { HealthReason, HealthReasonCode, SystemHealth } from '../../../core/models';
import { plural } from './health-format';

export interface Explanation {
  cause: string;
  action: string;
}

const EXPLANATIONS: Record<HealthReasonCode, (health: SystemHealth) => Explanation> = {
  ingest_stalled: ({ ingest }) => ({
    cause: `Ingest has stored nothing for ${ingest.stalled_seconds ?? 0} s.`,
    action:
      'Check the server log for the cause. Restarting Outpost can get ingest going again, but may lose the telemetry still in the queue.',
  }),
  dropped_processing: ({ ingest }) => ({
    cause: `Outpost lost ${plural(ingest.dropped.pipeline, 'item')} while processing.`,
    action: 'Check the server log for the error.',
  }),
  dropped_storing: ({ ingest }) => ({
    cause: `Outpost lost ${plural(ingest.dropped.store, 'item')} while storing.`,
    action: 'Check the server log for database errors.',
  }),
  spool_write_failed: ({ ingest }) => ({
    cause: `Outpost could not save ${plural(ingest.spool_write_failures, 'request')} to disk.`,
    action: 'Check that the disk holding the spool directory has free space and is writable.',
  }),
  worker_died: ({ ingest }) => {
    const dead = ingest.worker_count - ingest.alive_workers;
    return {
      cause: `${dead} of ${plural(ingest.worker_count, 'ingest worker')} ${dead === 1 ? 'has' : 'have'} died.`,
      action: `Restart Outpost to bring ${dead === 1 ? 'it' : 'them'} back. The server log has the error.`,
    };
  },
  queue_nearly_full: ({ ingest }) => ({
    cause: `The queue is ${Math.floor((ingest.queue_depth / ingest.queue_capacity) * 100)}% full.`,
    action:
      'Once it is full, Outpost rejects new telemetry. Check that the database is keeping up.',
  }),
  queue_full: ({ ingest }) => ({
    cause: `Outpost rejected ${plural(ingest.rejected.queue_full, 'request')} because the queue was full.`,
    action: 'If the count keeps rising, check that the database is keeping up.',
  }),
  database_unreachable: () => ({
    cause: 'Outpost cannot reach its database.',
    action: 'Check that PostgreSQL is running and accepts connections from Outpost.',
  }),
  retention_failed: () => ({
    cause: 'The last run failed.',
    action: 'Check the server log for the error. Outpost tries again at the next run.',
  }),
  retention_unfinished: () => ({
    cause: 'The last run left work for the next one.',
    action: 'If this happens every day, check the server log.',
  }),
  retention_overdue: () => ({
    cause: 'No run has finished in the last 26 hours.',
    action: 'One is due every day. Check the server log for data retention errors.',
  }),
  monitors_overdue: ({ uptime }) => ({
    cause: `${plural(uptime.overdue_monitors ?? 0, 'monitor')} ${uptime.overdue_monitors === 1 ? 'is' : 'are'} overdue for a check.`,
    action: 'Uptime results may be out of date. If the count does not fall, check the server log.',
  }),
  uptime_run_failed: ({ uptime }) => ({
    cause: `The uptime scheduler failed ${plural(uptime.failed_ticks, 'time')}.`,
    action: 'Some checks may be late. Check the server log for the error.',
  }),
};

@Component({
  selector: 'app-health-reasons',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'contents' },
  template: `
    @if (explanations().length) {
      <ul class="flex max-w-prose flex-col gap-2">
        @for (explanation of explanations(); track explanation.code) {
          <li>
            <span class="font-medium">{{ explanation.cause }}</span> {{ explanation.action }}
          </li>
        }
      </ul>
    }
  `,
})
export class HealthReasons {
  readonly reasons = input.required<HealthReason[]>();
  readonly health = input.required<SystemHealth>();
  readonly explanations = computed(() =>
    this.reasons().map(({ code }) => ({ code, ...EXPLANATIONS[code](this.health()) })),
  );
}
