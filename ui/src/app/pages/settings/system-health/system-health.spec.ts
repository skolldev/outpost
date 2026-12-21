import { provideHttpClient } from '@angular/common/http';
import { render, screen, within } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw/http';

import { held } from '../../../../mocks/deferred';
import { server } from '../../../../mocks/node';
import { watchNetwork } from '../../../../mocks/network';
import { SystemHealth } from '../../../core/models';
import { formatBytes } from './health-format';
import { REFRESH_EVERY_MS, SystemHealthSettings } from './system-health';

const URL = '*/api/internal/system-health';

function healthy(): SystemHealth {
  return {
    generated_at: '2026-12-21T10:15:30Z',
    started_at: '2026-12-21T08:00:00Z',
    outpost_version: '1.8.0',
    window: { from: '2026-12-21T09:15:00Z', minutes: 60, since_start: false },
    ingest: {
      status: 'ok',
      reasons: [],
      queue_depth: 120,
      queue_capacity: 50000,
      alive_workers: 2,
      worker_count: 2,
      stalled_seconds: null,
      rejected: { queue_full: 0, oversize: 2, malformed: 1, forbidden: 4 },
      dropped: { pipeline: 0, store: 0 },
      spool_write_failures: 0,
      spool_reaped_files: 0,
      spool_reaped_bytes: 0,
      queue_wait_p95_millis: { error: 12, log: 3 },
    },
    sdk_discards: {
      total: 30,
      by_reason: [
        { reason: 'sample_rate', count: 25 },
        { reason: 'queue_overflow', count: 5 },
      ],
      top_projects: [
        { project_id: 7, project_name: 'Checkout', project_slug: 'checkout', count: 30 },
      ],
    },
    database: { status: 'ok', reasons: [], reachable: true },
    storage: {
      status: 'ok',
      measured_at: '2026-12-21T10:12:00Z',
      database_bytes: 1610612736,
      error_bytes: 104857600,
      log_bytes: 943718400,
      transaction_bytes: 209715200,
      span_bytes: 314572800,
      weeks: [
        { week_start: '2026-12-07', bytes: 524288000 },
        { week_start: '2026-12-14', bytes: 629145600 },
        { week_start: '2026-12-21', bytes: 104857600 },
      ],
      oldest_week: '2026-12-07',
    },
    retention: {
      status: 'ok',
      reasons: [],
      enabled: true,
      retention_days: 30,
      next_run_at: '2026-12-22T02:00:00Z',
      last_run: {
        finished_at: '2026-12-21T02:00:04Z',
        duration_millis: 4200,
        failed: false,
        telemetry_expired: true,
        events: 1200,
        issues: 3,
        dropped_partitions: 4,
        logs: 50000,
        transactions: 800,
        spans: 9000,
        uptime_checks: 100,
        uptime_incidents: 1,
        notifications: 2,
        deferred_projects: 0,
        timed_out_steps: 0,
      },
    },
    uptime: { status: 'ok', reasons: [], enabled: true, overdue_monitors: 0, failed_ticks: 0 },
  };
}

function answer(health: SystemHealth) {
  server.use(http.get(URL, () => HttpResponse.json(health)));
}

function section(name: string): HTMLElement {
  return screen.getByRole('region', { name });
}

function fail() {
  server.use(http.get(URL, () => new HttpResponse(null, { status: 500 })));
}

function overloaded(): SystemHealth {
  const health = healthy();
  return {
    ...health,
    ingest: {
      ...health.ingest,
      status: 'problem',
      reasons: [
        { code: 'dropped_storing', status: 'problem' },
        { code: 'queue_full', status: 'attention' },
      ],
      dropped: { pipeline: 0, store: 2381 },
      rejected: { ...health.ingest.rejected, queue_full: 1 },
    },
    uptime: {
      status: 'attention',
      reasons: [{ code: 'monitors_overdue', status: 'attention' }],
      enabled: true,
      overdue_monitors: 3,
      failed_ticks: 0,
    },
  };
}

function valueOf(region: HTMLElement, label: string): HTMLElement {
  return within(region).getByText(label).nextElementSibling as HTMLElement;
}

async function press(name: string) {
  const network = watchNetwork();
  await userEvent.setup().click(screen.getByRole('button', { name }));
  await network.idle();
}

async function comeBackToTheTab() {
  const network = watchNetwork();
  document.dispatchEvent(new Event('visibilitychange'));
  await network.idle();
}

async function renderHealth() {
  const result = await render(SystemHealthSettings, { providers: [provideHttpClient()] });
  await screen.findByText('Outpost 1.8.0');
  return result;
}

describe('SystemHealthSettings', () => {
  it('shows each section with its status and figures', async () => {
    answer(healthy());
    await renderHealth();

    const ingest = section('Ingest');
    expect(within(ingest).getByText('OK')).toBeInTheDocument();
    expect(within(ingest).getByText('120 of 50,000 waiting')).toBeInTheDocument();
    expect(within(ingest).getByText('2 of 2 running')).toBeInTheDocument();
    expect(within(ingest).getByText('error 12 ms, log 3 ms')).toBeInTheDocument();

    const storage = section('Storage');
    expect(within(storage).getByText('1.5 GB')).toBeInTheDocument();
    expect(within(storage).getByText('900.0 MB')).toBeInTheDocument();
    expect(within(storage).getByText(/not the free space on its disk/)).toBeInTheDocument();
    expect(within(storage).queryAllByText(/ B$|KB|MB|GB/).length).toBeGreaterThan(0);

    expect(within(section('Data retention')).getByText('Succeeded')).toBeInTheDocument();
    expect(within(section('Uptime checker')).getByText('None')).toBeInTheDocument();
    expect(within(section('Discarded by SDKs')).getByText('Checkout')).toBeInTheDocument();
  });

  it('labels counts as the last 60 minutes once Outpost has run that long', async () => {
    answer(healthy());
    await renderHealth();

    expect(screen.getByText('Counts cover the last 60 minutes.')).toBeInTheDocument();
  });

  it('labels counts as since start after a restart', async () => {
    answer({
      ...healthy(),
      window: { from: '2026-12-21T10:03:00Z', minutes: 12, since_start: true },
    });
    await renderHealth();

    expect(
      screen.getByText(
        'Counts cover the time since Outpost last started, 12 minutes ago. They restart from zero with Outpost.',
      ),
    ).toBeInTheDocument();
  });

  it('says less than a minute right after Outpost starts', async () => {
    answer({
      ...healthy(),
      window: { from: '2026-12-21T10:15:10Z', minutes: 0, since_start: true },
    });
    await renderHealth();

    expect(
      screen.getByText(
        'Counts cover the time since Outpost last started, less than a minute ago. They restart from zero with Outpost.',
      ),
    ).toBeInTheDocument();
  });

  it('names a stall and the workers still running', async () => {
    const health = healthy();
    answer({
      ...health,
      ingest: { ...health.ingest, status: 'problem', stalled_seconds: 75, alive_workers: 1 },
    });
    await renderHealth();

    const ingest = section('Ingest');
    expect(within(ingest).getByText('Problem')).toBeInTheDocument();
    expect(within(ingest).getByText('Stalled for 75 s, 1 of 2 running')).toBeInTheDocument();
  });

  it('shows unavailable rather than zero when the database cannot be reached', async () => {
    answer({
      ...healthy(),
      database: {
        status: 'problem',
        reasons: [{ code: 'database_unreachable', status: 'problem' }],
        reachable: false,
      },
      storage: {
        status: 'unavailable',
        measured_at: null,
        database_bytes: null,
        error_bytes: null,
        log_bytes: null,
        transaction_bytes: null,
        span_bytes: null,
        weeks: null,
        oldest_week: null,
      },
      retention: {
        status: 'unavailable',
        reasons: [],
        enabled: null,
        retention_days: null,
        next_run_at: '2026-12-22T02:00:00Z',
        last_run: null,
      },
      uptime: {
        status: 'unavailable',
        reasons: [],
        enabled: true,
        overdue_monitors: null,
        failed_ticks: 0,
      },
    });
    await renderHealth();

    expect(
      within(section('Database')).getByText('Outpost cannot reach its database.'),
    ).toBeInTheDocument();
    const storage = section('Storage');
    expect(within(storage).getByText('Unavailable')).toBeInTheDocument();
    expect(within(storage).queryByText(/ B$|KB|MB|GB/)).not.toBeInTheDocument();
    expect(within(section('Data retention')).getByText('Unavailable')).toBeInTheDocument();
    expect(within(section('Uptime checker')).getByText('Unknown')).toBeInTheDocument();
  });

  it('says when retention has not run since it was recorded', async () => {
    const health = healthy();
    answer({ ...health, retention: { ...health.retention, last_run: null } });
    await renderHealth();

    expect(within(section('Data retention')).getByText('No run recorded yet')).toBeInTheDocument();
  });

  it('marks a failed retention run', async () => {
    const health = healthy();
    answer({
      ...health,
      retention: {
        ...health.retention,
        status: 'problem',
        last_run: { ...health.retention.last_run!, failed: true },
      },
    });
    await renderHealth();

    const retention = section('Data retention');
    expect(within(retention).getByText('Failed')).toBeInTheDocument();
    expect(within(retention).queryByText('Succeeded')).not.toBeInTheDocument();
  });

  it('fetches again when Refresh is pressed', async () => {
    answer(healthy());
    await renderHealth();
    const network = watchNetwork();

    await userEvent.setup().click(screen.getByRole('button', { name: 'Refresh' }));
    await network.idle();

    expect(network.paths).toEqual(['/system-health']);
  });

  it('says so when system health cannot be loaded', async () => {
    fail();
    await render(SystemHealthSettings, { providers: [provideHttpClient()] });

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load system health');
  });

  it('says 1 minute, not 1 minutes', async () => {
    answer({
      ...healthy(),
      window: { from: '2026-12-21T10:14:30Z', minutes: 1, since_start: true },
    });
    await renderHealth();

    expect(
      screen.getByText(
        'Counts cover the time since Outpost last started, 1 minute ago. They restart from zero with Outpost.',
      ),
    ).toBeInTheDocument();
  });

  it('names what an unfinished retention run left for the next one', async () => {
    const health = healthy();
    answer({
      ...health,
      retention: {
        ...health.retention,
        status: 'attention',
        last_run: { ...health.retention.last_run!, deferred_projects: 2, timed_out_steps: 1 },
      },
    });
    await renderHealth();

    expect(
      within(section('Data retention')).getByText(
        'Unfinished: 2 projects deferred, 1 step timed out',
      ),
    ).toBeInTheDocument();
  });

  it('says when no telemetry waited in the queue recently', async () => {
    const health = healthy();
    answer({ ...health, ingest: { ...health.ingest, queue_wait_p95_millis: {} } });
    await renderHealth();

    expect(
      within(section('Ingest')).getByText('No telemetry in the last 2 minutes'),
    ).toBeInTheDocument();
  });

  it('shows how much space deleted spool files took', async () => {
    const health = healthy();
    answer({
      ...health,
      ingest: { ...health.ingest, spool_reaped_files: 3, spool_reaped_bytes: 3072 },
    });
    await renderHealth();

    expect(within(section('Ingest')).getByText(/3\s+\(3\.0 KB\)/)).toBeInTheDocument();
  });

  it('fetches again when the tab becomes visible', async () => {
    answer(healthy());
    await renderHealth();
    const network = watchNetwork();

    document.dispatchEvent(new Event('visibilitychange'));
    await network.idle();

    expect(network.paths).toEqual(['/system-health']);
  });

  it('fetches again every 30 seconds', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      answer(healthy());
      await renderHealth();
      const network = watchNetwork();

      vi.advanceTimersByTime(REFRESH_EVERY_MS - 1);
      await network.idle();
      expect(network.paths).toEqual([]);

      vi.advanceTimersByTime(1);
      await network.idle();
      expect(network.paths).toEqual(['/system-health']);
    } finally {
      vi.useRealTimers();
    }
  });

  describe('causes', () => {
    it('says what is wrong in a section and what to do', async () => {
      answer(overloaded());
      await renderHealth();

      const causes = within(section('Ingest')).getAllByRole('listitem');
      expect(causes.map((cause) => cause.textContent?.trim())).toEqual([
        'Outpost lost 2,381 items while storing. Check the server log for database errors.',
        'Outpost rejected 1 request because the queue was full. If the count keeps rising, check that the database is keeping up.',
      ]);
    });

    it('lists no cause in a section that is OK', async () => {
      answer(overloaded());
      await renderHealth();

      expect(within(section('Data retention')).queryByRole('listitem')).not.toBeInTheDocument();
    });

    it('marks only the values behind the status, in the colour of their own severity', async () => {
      answer(overloaded());
      await renderHealth();

      const ingest = section('Ingest');
      expect(valueOf(ingest, 'Dropped while storing')).toHaveClass('text-[var(--level-error)]');
      expect(valueOf(ingest, 'Rejected, queue full (429)')).toHaveClass('text-[var(--level-warn)]');
      expect(valueOf(ingest, 'Rejected, too large (413)')).not.toHaveClass('font-medium');
    });

    it('colours a value with two causes by the worse one', async () => {
      const health = healthy();
      answer({
        ...health,
        ingest: {
          ...health.ingest,
          status: 'problem',
          reasons: [
            { code: 'worker_died', status: 'attention' },
            { code: 'ingest_stalled', status: 'problem' },
          ],
          alive_workers: 1,
          stalled_seconds: 75,
        },
      });
      await renderHealth();

      expect(valueOf(section('Ingest'), 'Workers')).toHaveClass('text-[var(--level-error)]');
    });
  });

  describe('summary', () => {
    it('names the sections that are not OK', async () => {
      answer(overloaded());
      await renderHealth();

      const summary = screen
        .getAllByRole('listitem')
        .slice(0, 2)
        .map((item) => item.textContent?.replace(/\s+/g, ' ').trim());
      expect(summary).toEqual(['1 problem: Ingest', '1 needs attention: Uptime checker']);
    });

    it('moves focus to a section when its name is chosen', async () => {
      answer(overloaded());
      await renderHealth();

      await userEvent.setup().click(screen.getByRole('link', { name: 'Uptime checker' }));

      expect(screen.getByRole('heading', { name: 'Uptime checker' })).toHaveFocus();
    });

    it('stays away while every section is OK', async () => {
      answer(healthy());
      await renderHealth();

      expect(screen.queryByText(/problem|needs? attention/i)).not.toBeInTheDocument();
      expect(screen.queryByRole('link', { name: 'Ingest' })).not.toBeInTheDocument();
    });
  });

  describe('a failed refresh', () => {
    it('keeps the last values and says how old they are', async () => {
      answer(healthy());
      await renderHealth();
      fail();

      await press('Refresh');

      expect(await screen.findByRole('alert')).toHaveTextContent('Showing values from 15:45:30');
      expect(within(section('Ingest')).getByText('120 of 50,000 waiting')).toBeInTheDocument();
    });

    it('keeps the alert up during the next try and drops it once one succeeds', async () => {
      answer(healthy());
      await renderHealth();
      fail();
      await press('Refresh');
      await screen.findByRole('alert');
      const retry = held();
      server.use(http.get(URL, () => retry.answer(() => HttpResponse.json(healthy()))));

      document.dispatchEvent(new Event('visibilitychange'));
      await retry.requested;
      expect(screen.getByRole('alert')).toBeInTheDocument();

      retry.release();
      await vi.waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
      expect(screen.getByRole('status')).toHaveTextContent('System health refreshed.');
    });

    it('announces a second failure that Refresh asked for', async () => {
      answer(healthy());
      await renderHealth();
      fail();
      await press('Refresh');
      await screen.findByRole('alert');
      expect(screen.getByRole('status').textContent).toBe('');

      await press('Refresh');

      await vi.waitFor(() =>
        expect(screen.getByRole('status')).toHaveTextContent('Could not refresh system health.'),
      );
    });
  });

  describe('announcements', () => {
    it('says what needs attention once loaded', async () => {
      answer(overloaded());
      await renderHealth();

      expect(screen.getByRole('status')).toHaveTextContent(
        'System health loaded. 1 problem: Ingest. 1 needs attention: Uptime checker.',
      );
    });

    it('confirms a refresh the reader asked for and leaves focus on the button', async () => {
      answer(healthy());
      await renderHealth();

      await press('Refresh');

      await vi.waitFor(() =>
        expect(screen.getByRole('status')).toHaveTextContent('System health refreshed.'),
      );
      expect(screen.getByRole('button', { name: 'Refresh' })).toHaveFocus();
    });

    it('stays silent when a background refresh changes no status', async () => {
      answer(healthy());
      await renderHealth();
      answer({ ...healthy(), outpost_version: '1.8.1' });

      await comeBackToTheTab();

      await screen.findByText('Outpost 1.8.1');
      expect(screen.getByRole('status')).toHaveTextContent(/^System health loaded\.$/);
    });

    it('names the sections whose status a background refresh changed', async () => {
      answer(healthy());
      await renderHealth();
      answer(overloaded());

      await comeBackToTheTab();

      await vi.waitFor(() =>
        expect(screen.getByRole('status')).toHaveTextContent(
          /^Ingest: Problem\. Uptime checker: Needs attention\.$/,
        ),
      );
    });
  });
});

describe('formatBytes', () => {
  it('keeps whole bytes below a kilobyte', () => {
    expect(formatBytes(1023)).toBe('1023 B');
  });

  it('switches units at each 1024', () => {
    expect(formatBytes(1024)).toBe('1.0 KB');
    expect(formatBytes(1024 * 1024)).toBe('1.0 MB');
    expect(formatBytes(1024 ** 4)).toBe('1.0 TB');
    expect(formatBytes(1024 ** 5)).toBe('1024.0 TB');
  });
});
