import { screen, waitFor } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';

import { held } from '../../../mocks/deferred';
import { server } from '../../../mocks/node';
import {
  BASE,
  LOG,
  page,
  FakeEventSource,
  liveStatus,
  recordRows,
  renderLogs,
  setUpLogsPage,
} from '../../../mocks/logs-page';

describe('LogsPage', () => {
  setUpLogsPage();

  it('lists log records loaded on init', async () => {
    server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG]))));
    await renderLogs();

    expect(await screen.findByText('checkout failed for user')).toBeInTheDocument();
  });

  it('says no log records arrived when the list is empty', async () => {
    server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([]))));
    await renderLogs();

    expect(await screen.findByRole('heading', { name: /No log records/ })).toBeInTheDocument();
  });

  it('reports a failed list instead of saying no logs match, and loads it on Try again', async () => {
    const retried = held();
    let calls = 0;
    server.use(
      http.get(`${BASE}/logs`, () =>
        calls++ === 0
          ? new HttpResponse(null, { status: 500 })
          : retried.answer(() => HttpResponse.json(page([LOG]))),
      ),
    );
    await renderLogs();
    const user = userEvent.setup();

    expect(
      await screen.findByRole('heading', { name: 'Couldn’t load log records.' }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'The Outpost server answered the log search with HTTP 500. Try again in a moment.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/No log records/)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Try again' }));

    await retried.requested;
    await waitFor(() =>
      expect(
        screen.queryByRole('heading', { name: 'Couldn’t load log records.' }),
      ).not.toBeInTheDocument(),
    );
    expect(screen.queryByText(/No log records/)).not.toBeInTheDocument();
    retried.release();

    await retried.answered;
    expect(screen.getByText('checkout failed for user')).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: 'Couldn’t load log records.' }),
    ).not.toBeInTheDocument();
  });

  it('names an HTTP 400 answer as the status the server sent', async () => {
    server.use(http.get(`${BASE}/logs`, () => new HttpResponse(null, { status: 400 })));
    await renderLogs();

    expect(
      await screen.findByText(
        'The Outpost server answered the log search with HTTP 400. Try again in a moment.',
      ),
    ).toBeInTheDocument();
  });

  it('says the server sent no response when the log search gets none', async () => {
    server.use(http.get(`${BASE}/logs`, () => HttpResponse.error()));
    await renderLogs();

    expect(
      await screen.findByText(
        'The Outpost server sent no response to the log search. Check your connection, then try again.',
      ),
    ).toBeInTheDocument();
    expect(liveStatus().textContent?.trim()).toBe('');
  });

  it('says the server’s answer couldn’t be read when it isn’t valid JSON', async () => {
    server.use(
      http.get(
        `${BASE}/logs`,
        () =>
          new HttpResponse('<html>proxy error</html>', {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
      ),
    );
    await renderLogs();

    expect(
      await screen.findByText(
        'The Outpost server’s answer to the log search couldn’t be read. Try again in a moment.',
      ),
    ).toBeInTheDocument();
  });

  it('keeps the shown logs when the next page fails, and loads it on Try again', async () => {
    let failures = 1;
    server.use(
      http.get(`${BASE}/logs`, ({ request }) => {
        if (!new URL(request.url).searchParams.has('cursor'))
          return HttpResponse.json(page([LOG], 'cursor-2'));
        return failures-- > 0
          ? new HttpResponse(null, { status: 500 })
          : HttpResponse.json(page([{ ...LOG, id: 'log-2', body: 'second page record' }]));
      }),
    );
    await renderLogs();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Load more' }));

    expect(await screen.findByText('Couldn’t load more log records.')).toBeInTheDocument();
    expect(screen.getByText('checkout failed for user')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('second page record')).toBeInTheDocument();
    expect(screen.getByText('checkout failed for user')).toBeInTheDocument();
    expect(screen.queryByText('Couldn’t load more log records.')).not.toBeInTheDocument();
  });

  it('drops the failure report and streams records when live tail starts after a failed list', async () => {
    server.use(http.get(`${BASE}/logs`, () => new HttpResponse(null, { status: 500 })));
    await renderLogs();
    const user = userEvent.setup();
    await screen.findByRole('heading', { name: 'Couldn’t load log records.' });

    await user.click(screen.getByRole('switch', { name: 'Live tail' }));
    await waitFor(() => expect(FakeEventSource.instances).toHaveLength(1));
    FakeEventSource.instances[0].emit({ ...LOG, id: 'log-4', body: 'streamed after failure' });

    expect(await screen.findByText('streamed after failure')).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: 'Couldn’t load log records.' }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText('Couldn’t load more log records.')).not.toBeInTheDocument();
  });

  it('reloads with a level filter when a level chip is toggled', async () => {
    const seen: string[][] = [];
    server.use(
      http.get(`${BASE}/logs`, ({ request }) => {
        seen.push(new URL(request.url).searchParams.getAll('level'));
        return HttpResponse.json(page([LOG]));
      }),
    );
    await renderLogs();
    const user = userEvent.setup();
    await screen.findByText('checkout failed for user');

    await user.click(screen.getByRole('button', { name: 'error' }));

    await waitFor(() => expect(seen.some((levels) => levels.includes('error'))).toBe(true));
  });

  it('asks the list for nothing while live tail streams, even when a filter changes', async () => {
    let listRequests = 0;
    server.use(
      http.get(`${BASE}/logs`, () => {
        listRequests++;
        return HttpResponse.json(page([LOG]));
      }),
    );
    await renderLogs();
    const user = userEvent.setup();
    await screen.findByText('checkout failed for user');
    await user.click(screen.getByRole('switch', { name: 'Live tail' }));
    const before = listRequests;

    await user.click(screen.getByRole('button', { name: 'error' }));

    await waitFor(() => expect(FakeEventSource.instances).toHaveLength(2));
    expect(listRequests).toBe(before);
  });

  it('keeps already-fetched rows when entering live and prepends streamed records', async () => {
    server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG]))));
    await renderLogs();
    const user = userEvent.setup();
    await screen.findByText('checkout failed for user');

    await user.click(screen.getByRole('switch', { name: 'Live tail' }));
    await waitFor(() => expect(FakeEventSource.instances).toHaveLength(1));

    expect(screen.getByText('checkout failed for user')).toBeInTheDocument();

    FakeEventSource.instances[0].emit({ ...LOG, id: 'log-2', body: 'streamed while live' });
    expect(await screen.findByText('streamed while live')).toBeInTheDocument();
    expect(screen.getByText('checkout failed for user')).toBeInTheDocument();
  });

  it('clears the stale buffer and reconnects when a filter changes while live', async () => {
    server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([]))));
    await renderLogs();
    const user = userEvent.setup();

    await user.click(screen.getByRole('switch', { name: 'Live tail' }));
    await waitFor(() => expect(FakeEventSource.instances).toHaveLength(1));

    FakeEventSource.instances[0].emit({ ...LOG, id: 'log-3', body: 'streamed under old filter' });
    expect(await screen.findByText('streamed under old filter')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'error' }));

    await waitFor(() => expect(FakeEventSource.instances).toHaveLength(2));
    expect(FakeEventSource.instances[0].closed).toBe(true);
    expect(FakeEventSource.instances[1].url).toContain('level=error');
    await waitFor(() =>
      expect(screen.queryByText('streamed under old filter')).not.toBeInTheDocument(),
    );
    expect(screen.getByText('Waiting for new log records…')).toBeInTheDocument();
    expect(recordRows()).toHaveLength(0);
  });
});
