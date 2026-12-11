import { screen, within } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw/http';

import { server } from '../../../mocks/node';
import { BASE, LOG, page, renderLogs, SECOND, setUpLogsPage } from '../../../mocks/logs-page';

describe('LogsPage record detail', () => {
  setUpLogsPage();

  it('expands a row to reveal attributes and trace id', async () => {
    server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG]))));
    await renderLogs();
    const user = userEvent.setup();

    await user.click(await screen.findByText('checkout failed for user'));

    expect(await screen.findByText('cart.size')).toBeInTheDocument();
    expect(screen.getByText('trace-abc')).toBeInTheDocument();
    expect(screen.getByText('span-1')).toBeInTheDocument();
  });

  it('shows the full body in the detail row exactly as received, line breaks and indentation included', async () => {
    const body = '  Traceback (most recent call last):\n    File "app.py", line 3';
    server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([{ ...LOG, body }]))));
    await renderLogs();
    const user = userEvent.setup();

    await user.click(await screen.findByText(/Traceback/));

    const detailId = screen.getByRole('button', { expanded: true }).getAttribute('aria-controls');
    const detail = document.getElementById(detailId!)!;
    expect(detail.querySelector('p')?.textContent).toBe(body);
  });

  it('leaves a one-line body that fits its row out of the detail row', async () => {
    server.use(
      http.get(`${BASE}/logs`, () => HttpResponse.json(page([{ ...LOG, body: 'one line\n' }]))),
    );
    await renderLogs();
    const user = userEvent.setup();

    await user.click(await screen.findByText('one line'));

    const detail = document.getElementById('log-detail-log-1')!;
    expect(screen.getByText('cart.size')).toBeInTheDocument();
    expect(detail.querySelector('p')).toBeNull();
  });

  it('shows a one-line body in the detail row when its row cuts it off', async () => {
    server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG]))));
    await renderLogs();
    const user = userEvent.setup();
    const rowBody = await screen.findByText('checkout failed for user');
    Object.defineProperty(rowBody, 'scrollWidth', { value: 900 });
    Object.defineProperty(rowBody, 'clientWidth', { value: 300 });

    await user.click(rowBody);

    const detail = document.getElementById('log-detail-log-1')!;
    expect(await within(detail).findByText('checkout failed for user')).toBeInTheDocument();
  });

  it('shows a one-line body in the open detail row once a resize cuts it off', async () => {
    interface Watcher {
      callback: ResizeObserverCallback;
      elements: Element[];
    }
    const watchers: Watcher[] = [];
    vi.stubGlobal(
      'ResizeObserver',
      class {
        private readonly watcher: Watcher;
        constructor(callback: ResizeObserverCallback) {
          this.watcher = { callback, elements: [] };
          watchers.push(this.watcher);
        }
        observe(element: Element): void {
          this.watcher.elements.push(element);
        }
        unobserve(): void {
          return;
        }
        disconnect(): void {
          return;
        }
      },
    );
    try {
      server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG]))));
      await renderLogs();
      const user = userEvent.setup();
      const rowBody = await screen.findByText('checkout failed for user');
      await user.click(rowBody);
      const detail = document.getElementById('log-detail-log-1')!;
      expect(detail.querySelector('p')).toBeNull();

      Object.defineProperty(rowBody, 'scrollWidth', { value: 900 });
      Object.defineProperty(rowBody, 'clientWidth', { value: 300 });
      for (const watcher of watchers.filter((w) => w.elements.includes(rowBody))) {
        watcher.callback([], {} as ResizeObserver);
      }

      expect(await within(detail).findByText('checkout failed for user')).toBeInTheDocument();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('lists the record’s fields, leaving out the ones it lacks', async () => {
    server.use(
      http.get(`${BASE}/logs`, () =>
        HttpResponse.json(
          page([
            LOG,
            {
              ...LOG,
              id: 'bare',
              body: 'bare record',
              trace_id: null,
              span_id: null,
              release: null,
              severity_number: null,
              attributes: {},
            },
          ]),
        ),
      ),
    );
    await renderLogs();
    const user = userEvent.setup();

    await user.click(await screen.findByText('checkout failed for user'));
    expect(screen.getAllByRole('term').map((term) => term.textContent?.trim())).toEqual([
      'environment',
      'trace_id',
      'span_id',
      'release',
      'severity_number',
      'cart.size',
    ]);
    expect(screen.getAllByRole('definition')[4]).toHaveTextContent('17 (OpenTelemetry, 1–24)');
    await user.click(screen.getAllByText('checkout failed for user')[0]);

    await user.click(screen.getByText('bare record'));
    expect(screen.getAllByRole('term').map((term) => term.textContent?.trim())).toEqual([
      'environment',
    ]);
    expect(screen.queryByRole('button', { name: /^Filter logs by/ })).not.toBeInTheDocument();
  });

  it('lists SDK attributes after the others, leaving out an SDK release or environment that repeats the record’s', async () => {
    server.use(
      http.get(`${BASE}/logs`, () =>
        HttpResponse.json(
          page([
            {
              ...LOG,
              trace_id: null,
              span_id: null,
              severity_number: null,
              attributes: {
                'sentry.sdk.name': 'sentry.python',
                'sentry.release': 'shop@1.0.0',
                'logger.name': 'checkout',
                'sentry.environment': 'prod',
                'cart.size': 3,
              },
            },
            {
              ...SECOND,
              trace_id: null,
              span_id: null,
              severity_number: null,
              attributes: { 'sentry.release': 'shop@0.9.0', 'sentry.environment': 'staging' },
            },
          ]),
        ),
      ),
    );
    await renderLogs();
    const user = userEvent.setup();
    const terms = () => screen.getAllByRole('term').map((term) => term.textContent?.trim());

    await user.click(await screen.findByText('checkout failed for user'));
    expect(terms()).toEqual([
      'environment',
      'release',
      'logger.name',
      'cart.size',
      'sentry.sdk.name',
    ]);
    await user.click(screen.getByText('checkout failed for user'));

    await user.click(screen.getByText('payment declined'));
    expect(terms()).toEqual(['environment', 'release', 'sentry.release', 'sentry.environment']);
  });

  it('keeps an attribute that only shares its value with the release or environment, and shows objects as JSON without a filter', async () => {
    server.use(
      http.get(`${BASE}/logs`, () =>
        HttpResponse.json(
          page([
            {
              ...LOG,
              attributes: {
                'service.version': 'shop@1.0.0',
                'deployment.environment': 'prod',
                ctx: { nested: true },
              },
            },
          ]),
        ),
      ),
    );
    await renderLogs();
    const user = userEvent.setup();

    await user.click(await screen.findByText('checkout failed for user'));

    expect(screen.getAllByRole('term').map((term) => term.textContent?.trim())).toEqual(
      expect.arrayContaining(['service.version', 'deployment.environment']),
    );
    expect(screen.getByText('{"nested":true}')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /^Filter logs by ctx = / }),
    ).not.toBeInTheDocument();
  });

  it('shows values as plain text and filters only from each value’s own control', async () => {
    server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG]))));
    await renderLogs();
    const user = userEvent.setup();

    await user.click(await screen.findByText('checkout failed for user'));

    for (const value of ['trace-abc', 'span-1', 'shop@1.0.0', '3']) {
      expect(screen.queryByRole('button', { name: value })).not.toBeInTheDocument();
    }
    expect(
      screen
        .getAllByRole('button', { name: /^Filter logs by / })
        .map((b) => b.getAttribute('aria-label')),
    ).toEqual([
      'Filter logs by trace_id = trace-abc',
      'Filter logs by release = shop@1.0.0',
      'Filter logs by cart.size = 3',
    ]);
  });
});
