import { render, screen } from '@testing-library/angular';

import {
  HealthReasonCode,
  IngestHealth,
  SystemHealth,
  UptimeCheckerHealth,
} from '../../../core/models';
import { HealthReasons } from './health-reasons';

const ingest = {
  queue_depth: 899,
  queue_capacity: 1000,
  alive_workers: 1,
  worker_count: 2,
  stalled_seconds: 75,
  rejected: { queue_full: 12, oversize: 0, malformed: 0, forbidden: 0 },
  dropped: { pipeline: 1, store: 2381 },
  spool_write_failures: 4,
} as IngestHealth;

const uptime = { overdue_monitors: 1, failed_ticks: 2 } as UptimeCheckerHealth;

async function explain(code: HealthReasonCode, changes: Partial<IngestHealth> = {}, overdue = 1) {
  const health = {
    ingest: { ...ingest, ...changes },
    uptime: { ...uptime, overdue_monitors: overdue },
  } as SystemHealth;
  await render(HealthReasons, {
    inputs: { reasons: [{ code, status: 'problem' }], health },
  });
  return screen.getByRole('listitem').textContent?.trim();
}

describe('HealthReasons', () => {
  it.each<[HealthReasonCode, string]>([
    [
      'ingest_stalled',
      'Ingest has stored nothing for 75 s. Check the server log for the cause. Restarting Outpost can get ingest going again, but may lose the telemetry still in the queue.',
    ],
    [
      'dropped_processing',
      'Outpost lost 1 item while processing. Check the server log for the error.',
    ],
    [
      'dropped_storing',
      'Outpost lost 2,381 items while storing. Check the server log for database errors.',
    ],
    [
      'spool_write_failed',
      'Outpost could not save 4 requests to disk. Check that the disk holding the spool directory has free space and is writable.',
    ],
    [
      'worker_died',
      '1 of 2 ingest workers has died. Restart Outpost to bring it back. The server log has the error.',
    ],
    [
      'queue_nearly_full',
      'The queue is 89% full. Once it is full, Outpost rejects new telemetry. Check that the database is keeping up.',
    ],
    [
      'queue_full',
      'Outpost rejected 12 requests because the queue was full. If the count keeps rising, check that the database is keeping up.',
    ],
    [
      'database_unreachable',
      'Outpost cannot reach its database. Check that PostgreSQL is running and accepts connections from Outpost.',
    ],
    [
      'retention_failed',
      'The last run failed. Check the server log for the error. Outpost tries again at the next run.',
    ],
    [
      'retention_unfinished',
      'The last run left work for the next one. If this happens every day, check the server log.',
    ],
    [
      'retention_overdue',
      'No run has finished in the last 26 hours. One is due every day. Check the server log for data retention errors.',
    ],
    [
      'monitors_overdue',
      '1 monitor is overdue for a check. Uptime results may be out of date. If the count does not fall, check the server log.',
    ],
    [
      'uptime_run_failed',
      'The uptime scheduler failed 2 times. Some checks may be late. Check the server log for the error.',
    ],
  ])('explains %s', async (code, text) => {
    expect(await explain(code)).toBe(text);
  });

  it('counts several dead workers', async () => {
    expect(await explain('worker_died', { alive_workers: 0 })).toBe(
      '2 of 2 ingest workers have died. Restart Outpost to bring them back. The server log has the error.',
    );
  });

  it('counts several overdue monitors', async () => {
    expect(await explain('monitors_overdue', {}, 3)).toContain(
      '3 monitors are overdue for a check.',
    );
  });
});
