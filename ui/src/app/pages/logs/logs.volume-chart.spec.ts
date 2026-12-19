import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { screen, waitFor, within } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw/http';

import { deferred } from '../../../mocks/deferred';
import { fakeGlobalFilters } from '../../../mocks/global-filters';
import { server } from '../../../mocks/node';
import { PREFERENCES_STORAGE_KEY } from '../../core/preferences';
import {
  BASE,
  SHOP,
  shortcutGroups,
  setUpLogsPage,
  LOG,
  page,
  latestSource,
  chartHeader,
  timeline,
  timelineSvg,
  brush,
  captureLogWindows,
  renderLogs,
  startLive,
} from '../../../mocks/logs-page';

describe('LogsPage Log volume chart', () => {
  setUpLogsPage();

  it('narrows the stream to the bucket that was clicked', async () => {
    const windows = captureLogWindows();
    const { container } = await renderLogs();
    await screen.findByText('checkout failed for user');

    await brush(container, 100);

    await waitFor(() =>
      expect(windows).toContainEqual({
        from: '2026-07-01T00:10:00.000Z',
        to: '2026-07-01T00:11:00.000Z',
      }),
    );
  });

  it('selects the whole dragged span, snapped to bucket edges', async () => {
    const windows = captureLogWindows();
    const { container } = await renderLogs();
    await screen.findByText('checkout failed for user');

    await brush(container, 100, 200);

    await waitFor(() =>
      expect(windows).toContainEqual({
        from: '2026-07-01T00:10:00.000Z',
        to: '2026-07-01T00:21:00.000Z',
      }),
    );
  });

  it('does not feed the selection back into the chart request', async () => {
    const chartRequests: { from: string | null; to: string | null }[] = [];
    server.use(
      http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG]))),
      http.get(`${BASE}/logs/timeline`, ({ request }) => {
        const params = new URL(request.url).searchParams;
        chartRequests.push({ from: params.get('from'), to: params.get('to') });
        return HttpResponse.json(timeline());
      }),
    );
    const { container } = await renderLogs();
    await screen.findByText('checkout failed for user');
    const before = chartRequests.length;

    await brush(container, 100);

    await waitFor(() => expect(screen.getByTitle('Clear the selected time window')).toBeVisible());
    expect(before).toBeGreaterThan(0);
    expect(chartRequests).toHaveLength(before);
    expect(chartRequests.every((request) => request.to === null)).toBe(true);
  });

  it('keeps the chart mounted when the selection changes', async () => {
    const windows = captureLogWindows();
    const { container } = await renderLogs();
    await screen.findByText('checkout failed for user');
    const svg = await timelineSvg(container);

    await brush(container, 100);

    await waitFor(() => expect(windows.at(-1)?.to).toBe('2026-07-01T00:11:00.000Z'));
    expect(container.querySelector('app-log-timeline svg')).toBe(svg);
  });

  it('keeps the chart drawn while a filter change refetches it', async () => {
    const refetch = deferred();
    let requests = 0;
    server.use(
      http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG]))),
      http.get(`${BASE}/logs/timeline`, async () => {
        if (++requests > 1) await refetch.promise;
        return HttpResponse.json(timeline());
      }),
    );
    const { container } = await renderLogs();
    await screen.findByText('checkout failed for user');
    const svg = await timelineSvg(container);

    await userEvent.setup().click(screen.getByRole('button', { name: 'error' }));

    await waitFor(() => expect(requests).toBe(2));
    expect(container.querySelector('app-log-timeline svg')).toBe(svg);
    refetch.resolve();
  });

  it('sets the selection aside while live and applies it again when live stops', async () => {
    const windows = captureLogWindows();
    const { container } = await renderLogs();
    const user = userEvent.setup();
    await screen.findByText('checkout failed for user');
    await brush(container, 100);
    await waitFor(() => expect(screen.getByTitle('Clear the selected time window')).toBeVisible());

    await startLive();

    expect(latestSource().url).not.toContain('to=');
    expect(screen.queryByTitle('Clear the selected time window')).not.toBeInTheDocument();
    expect(container.querySelector('app-log-timeline svg')).toBeNull();

    await user.click(screen.getByRole('switch', { name: 'Live tail' }));

    expect(await screen.findByTitle('Clear the selected time window')).toBeVisible();
    await waitFor(() => expect(windows.at(-1)?.to).toBe('2026-07-01T00:11:00.000Z'));
  });

  it.each([
    ['Project', (filters: ReturnType<typeof fakeGlobalFilters>) => filters.project.set([2]), '2'],
    [
      'Environment',
      (filters: ReturnType<typeof fakeGlobalFilters>) => filters.environments.set(['staging']),
      'staging',
    ],
  ])('keeps the selected window when the %s changes', async (_, change, expected) => {
    const requests: URLSearchParams[] = [];
    server.use(
      http.get(`${BASE}/logs`, ({ request }) => {
        requests.push(new URL(request.url).searchParams);
        return HttpResponse.json(page([LOG]));
      }),
    );
    const filters = fakeGlobalFilters();
    await renderLogs({
      filters,
      queryParams: { window: '2026-07-01T00:10:00.000Z..2026-07-01T00:11:00.000Z' },
    });
    await screen.findByTitle('Clear the selected time window');

    change(filters);

    await waitFor(() => expect([...requests.at(-1)!.values()]).toContain(expected));
    expect(requests.at(-1)!.get('to')).toBe('2026-07-01T00:11:00.000Z');
    expect(screen.getByTitle('Clear the selected time window')).toBeVisible();
  });

  it('loads up to now for a window with an open end', async () => {
    const windows = captureLogWindows();
    const { container } = await renderLogs({
      queryParams: { window: '2026-07-01T00:10:00.000Z..' },
    });
    await timelineSvg(container);

    expect(await screen.findByTitle('Clear the selected time window')).toHaveTextContent(
      'Jul 1, 05:40:00 – now',
    );
    expect(windows.at(-1)).toEqual({ from: '2026-07-01T00:10:00.000Z', to: null });
  });

  it('clears the selected window when a time range is picked', async () => {
    const change = (filters: ReturnType<typeof fakeGlobalFilters>) => filters.range.set('24h');
    const windows = captureLogWindows();
    const filters = fakeGlobalFilters();
    await renderLogs({
      filters,
      queryParams: { window: '2026-07-01T00:10:00.000Z..2026-07-01T00:11:00.000Z' },
    });
    await waitFor(() => expect(screen.getByTitle('Clear the selected time window')).toBeVisible());

    change(filters);

    await waitFor(() => expect(TestBed.inject(Router).url).not.toContain('window='));
    expect(screen.queryByTitle('Clear the selected time window')).not.toBeInTheDocument();
    await waitFor(() => expect(windows.at(-1)?.to).toBeNull());
  });

  it('offers no window chip while no window is selected', async () => {
    server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG]))));
    const { container } = await renderLogs();
    await timelineSvg(container);

    expect(
      screen.queryByRole('button', { name: 'Clear the selected time window' }),
    ).not.toBeInTheDocument();
  });

  it('shows a selected window once, among the filter chips beside the search box, while the chart is drawn', async () => {
    server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG]))));
    const { container } = await renderLogs({
      queryParams: { window: '2026-07-01T00:10:00.000Z..2026-07-01T00:11:00.000Z' },
    });
    await timelineSvg(container);

    const chips = screen.getAllByRole('button', { name: 'Clear the selected time window' });
    expect(chips).toHaveLength(1);
    expect(
      within(chartHeader()).queryByRole('button', { name: 'Clear the selected time window' }),
    ).toBeNull();
    const filterCluster = screen.getByRole('searchbox', { name: 'Search log body' }).parentElement!
      .parentElement!;
    expect(filterCluster).toContainElement(chips[0]);
  });

  it('restores the unbrushed window when the selection is cleared', async () => {
    const windows = captureLogWindows();
    const { container } = await renderLogs();
    const user = userEvent.setup();
    await screen.findByText('checkout failed for user');
    await brush(container, 100);
    const chip = await screen.findByTitle('Clear the selected time window');

    await user.click(chip);

    await waitFor(() => expect(windows.at(-1)?.to).toBeNull());
    expect(screen.queryByTitle('Clear the selected time window')).not.toBeInTheDocument();
  });
});

describe('LogsPage Log volume chart preference', () => {
  const WINDOW = '2026-07-01T00:10:00.000Z..2026-07-01T00:11:00.000Z';

  function saveChartDisplay(display: string): void {
    localStorage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify({ log_chart: display }));
  }

  function savedChartDisplay(): string | undefined {
    return JSON.parse(localStorage.getItem(PREFERENCES_STORAGE_KEY) ?? '{}').log_chart;
  }

  function chartCard(container: Element): HTMLElement | null {
    return container.querySelector<HTMLElement>('[data-log-chart]');
  }

  beforeEach(() => {
    localStorage.removeItem(PREFERENCES_STORAGE_KEY);
    server.use(
      http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG]))),
      http.get(`${BASE}/logs/timeline`, () => HttpResponse.json(timeline())),
      http.get(`${BASE}/projects`, () => HttpResponse.json([SHOP])),
    );
  });

  afterEach(() => localStorage.removeItem(PREFERENCES_STORAGE_KEY));

  it('draws the full chart when nothing is saved', async () => {
    const { container } = await renderLogs();
    await timelineSvg(container);

    expect(chartCard(container)).toHaveAttribute('data-display', 'full');
    expect(screen.getByRole('slider', { name: 'Log volume by level' })).toHaveClass('h-16');
  });

  it('draws a slim strip when that is the saved preference', async () => {
    saveChartDisplay('slim');
    const { container } = await renderLogs();
    await timelineSvg(container);

    expect(chartCard(container)).toHaveAttribute('data-display', 'slim');
    expect(screen.getByRole('slider', { name: 'Log volume by level' })).toHaveClass('h-6');
  });

  it('leaves the chart out when it is hidden, and drops its keyboard shortcuts from help', async () => {
    saveChartDisplay('hidden');
    const { container } = await renderLogs();
    await screen.findByText('checkout failed for user');

    expect(container.querySelector('app-log-timeline')).toBeNull();
    expect(screen.queryByTitle('Clear the selected time window')).not.toBeInTheDocument();
    await userEvent.setup().keyboard('?');
    const dialog = await screen.findByRole('dialog');
    expect(shortcutGroups(dialog)).not.toContain(expect.stringMatching(/volume|timeline/i));
  });

  it('shows a selected window as a toolbar chip while the chart is hidden, and clears it', async () => {
    saveChartDisplay('hidden');
    const windows: (string | null)[] = [];
    server.use(
      http.get(`${BASE}/logs`, ({ request }) => {
        windows.push(new URL(request.url).searchParams.get('to'));
        return HttpResponse.json(page([LOG]));
      }),
    );
    await renderLogs({ queryParams: { window: WINDOW } });
    await screen.findByText('checkout failed for user');
    expect(windows).toEqual(['2026-07-01T00:11:00.000Z']);

    await userEvent
      .setup()
      .click(screen.getByRole('button', { name: 'Clear the selected time window' }));

    await waitFor(() => expect(windows.at(-1)).toBeNull());
    expect(screen.queryByTitle('Clear the selected time window')).not.toBeInTheDocument();
  });

  it('collapses the chart to a strip and expands it again, saving each choice', async () => {
    const { container } = await renderLogs();
    await timelineSvg(container);
    const user = userEvent.setup();

    await user.click(screen.getByRole('button', { name: 'Collapse the volume chart to a strip' }));

    expect(chartCard(container)).toHaveAttribute('data-display', 'slim');
    expect(savedChartDisplay()).toBe('slim');

    await user.click(screen.getByRole('button', { name: 'Expand the volume chart' }));

    expect(chartCard(container)).toHaveAttribute('data-display', 'full');
    expect(savedChartDisplay()).toBe('full');
  });
});
