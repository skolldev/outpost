import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { fireEvent, screen, waitFor, within } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';

import { held } from '../../../mocks/deferred';
import { watchNetwork } from '../../../mocks/network';
import { server } from '../../../mocks/node';
import { RangeHold } from '../../core/range-hold';
import {
  BASE,
  LOG,
  page,
  FakeEventSource,
  latestSource,
  rowToggle,
  liveStatus,
  countStatus,
  recordRows,
  many,
  bodies,
  renderLogs,
  startLive,
  setUpLogsPage,
} from '../../../mocks/logs-page';

describe('LogsPage', () => {
  setUpLogsPage();

  describe('live tail', () => {
    beforeEach(() => {
      server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG]))));
    });

    it('keeps the count and live status regions in place across turning live tail on and off', async () => {
      await renderLogs();
      await screen.findByText('checkout failed for user');
      const count = countStatus();
      const status = liveStatus();
      expect(count).toHaveTextContent(/^7 log records$/);
      expect(status).toBeEmptyDOMElement();
      const toggle = screen.getByRole('switch', { name: 'Live tail' });
      expect(toggle).toHaveAttribute('aria-describedby', 'logs-count');

      const source = await startLive();
      source.open();

      await waitFor(() => expect(status).toHaveTextContent(/^Streaming$/));
      expect(countStatus()).toBe(count);
      expect(liveStatus()).toBe(status);
      expect(count).toBeEmptyDOMElement();

      await userEvent.setup().click(toggle);

      await waitFor(() => expect(count).toHaveTextContent(/^7 log records$/));
      expect(countStatus()).toBe(count);
      expect(liveStatus()).toBe(status);
      expect(status).toBeEmptyDOMElement();
    });

    it('reports the connection state beside the switch', async () => {
      await renderLogs();
      await screen.findByText('checkout failed for user');

      const source = await startLive();
      expect(liveStatus()).toHaveTextContent('Connecting…');
      expect(screen.getByRole('switch', { name: 'Live tail' })).toHaveAttribute(
        'aria-describedby',
        'logs-status logs-last-record',
      );

      source.open();
      await waitFor(() => expect(liveStatus()).toHaveTextContent(/^Streaming$/));
      source.fail(FakeEventSource.CONNECTING);
      await waitFor(() => expect(liveStatus()).toHaveTextContent('Reconnecting…'));
      expect(screen.queryByRole('button', { name: 'Reconnect' })).not.toBeInTheDocument();
      source.open();
      await waitFor(() => expect(liveStatus()).toHaveTextContent(/^Streaming$/));
    });

    it('offers to reconnect once the browser gives up, keeping the rows it has', async () => {
      await renderLogs();
      await screen.findByText('checkout failed for user');
      const source = await startLive();
      source.emit({ ...LOG, id: 'log-9', body: 'streamed before the drop' });
      await screen.findByText('streamed before the drop');

      source.fail(FakeEventSource.CLOSED);
      await waitFor(() => expect(liveStatus()).toHaveTextContent('Disconnected'));
      await userEvent.setup().click(screen.getByRole('button', { name: 'Reconnect' }));

      await waitFor(() => expect(FakeEventSource.instances).toHaveLength(2));
      expect(source.closed).toBe(true);
      expect(latestSource().url).toBe(source.url);
      expect(liveStatus()).toHaveTextContent('Connecting…');
      expect(screen.getByText('streamed before the drop')).toBeInTheDocument();
      expect(screen.getByText('checkout failed for user')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Reconnect' })).not.toBeInTheDocument();
      await waitFor(() => expect(screen.getByRole('switch', { name: 'Live tail' })).toHaveFocus());
      const rows = bodies();
      const divider = rows.indexOf('Loaded before live tail started');
      expect(rows.findIndex((row) => row.includes('streamed before the drop'))).toBeLessThan(
        divider,
      );
      expect(divider).toBeLessThan(rows.findIndex((row) => row.includes('checkout failed')));
    });

    it('reconnects again after a second drop', async () => {
      await renderLogs();
      await screen.findByText('checkout failed for user');
      const user = userEvent.setup();
      (await startLive()).fail(FakeEventSource.CLOSED);
      await user.click(await screen.findByRole('button', { name: 'Reconnect' }));
      await waitFor(() => expect(FakeEventSource.instances).toHaveLength(2));

      latestSource().fail(FakeEventSource.CLOSED);
      await user.click(await screen.findByRole('button', { name: 'Reconnect' }));

      await waitFor(() => expect(FakeEventSource.instances).toHaveLength(3));
    });

    it('marks where live arrivals end and earlier records begin', async () => {
      await renderLogs();
      await screen.findByText('checkout failed for user');
      const source = await startLive();
      expect(bodies()[1]).toBe('Loaded before live tail started');

      source.emit({ ...LOG, id: 'log-5', body: 'arrived live' });

      await screen.findByText('arrived live');
      const rows = bodies();
      const live = rows.findIndex((row) => row.includes('arrived live'));
      const divider = rows.indexOf('Loaded before live tail started');
      const earlier = rows.findIndex((row) => row.includes('checkout failed for user'));
      expect(live).toBeLessThan(divider);
      expect(divider).toBeLessThan(earlier);
    });

    it('waits visibly for the first record when live starts on an empty list', async () => {
      server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([]))));
      await renderLogs();
      await screen.findByRole('heading', { name: /^No log records/ });

      const source = await startLive();

      expect(screen.getByText('Waiting for new log records…')).toBeInTheDocument();
      expect(screen.queryByText('Loaded before live tail started')).not.toBeInTheDocument();
      source.emit({ ...LOG, id: 'log-6', body: 'first arrival' });
      await screen.findByText('first arrival');
      expect(screen.queryByText('Waiting for new log records…')).not.toBeInTheDocument();
    });

    it('holds arrivals while a record is expanded and shows them on request', async () => {
      await renderLogs();
      const user = userEvent.setup();
      await screen.findByText('checkout failed for user');
      const source = await startLive();
      source.open();
      await user.click(rowToggle('checkout failed for user'));

      source.emit({ ...LOG, id: 'log-7', body: 'held while reading' });

      expect(
        await screen.findByRole('button', { name: 'Show 1 new log records' }),
      ).toHaveTextContent('Show 1 new');
      expect(liveStatus()).toHaveTextContent(/^Held while a record is open$/);
      expect(screen.queryByText('held while reading')).not.toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Show 1 new log records' }));

      expect(await screen.findByText('held while reading')).toBeInTheDocument();
      expect(liveStatus()).toHaveTextContent(/^Held while a record is open$/);
      await waitFor(() => expect(rowToggle('held while reading')).toHaveFocus());
      source.emit({ ...LOG, id: 'log-8', body: 'still held' });
      await screen.findByRole('button', { name: 'Show 1 new log records' });
      expect(screen.queryByText('still held')).not.toBeInTheDocument();
    });

    it('releases held arrivals once the expanded record is collapsed', async () => {
      await renderLogs();
      const user = userEvent.setup();
      await screen.findByText('checkout failed for user');
      const source = await startLive();
      source.open();
      await user.click(rowToggle('checkout failed for user'));
      source.emit({ ...LOG, id: 'log-7', body: 'held while reading' });
      await screen.findByRole('button', { name: 'Show 1 new log records' });

      await user.click(rowToggle('checkout failed for user'));

      expect(await screen.findByText('held while reading')).toBeInTheDocument();
      expect(liveStatus()).toHaveTextContent(/^Streaming$/);
      expect(screen.queryByRole('button', { name: /new log records/ })).not.toBeInTheDocument();
    });

    it('holds arrivals while the list is scrolled down and jumps to the top to show them', async () => {
      await renderLogs();
      const user = userEvent.setup();
      await screen.findByText('checkout failed for user');
      const source = await startLive();
      source.open();
      const container = screen.getByRole('table').parentElement as HTMLElement;
      container.scrollTop = 240;
      fireEvent.scroll(container);

      source.emit({ ...LOG, id: 'log-7', body: 'held while scrolled' });
      source.emit({ ...LOG, id: 'log-8', body: 'also held' });

      await screen.findByRole('button', { name: 'Show 2 new log records' });
      expect(liveStatus()).toHaveTextContent(/^Held while scrolled down$/);
      expect(screen.queryByText('held while scrolled')).not.toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Show 2 new log records' }));

      expect(await screen.findByText('held while scrolled')).toBeInTheDocument();
      expect(container.scrollTop).toBe(0);
      expect(liveStatus()).toHaveTextContent(/^Streaming$/);
      const rows = bodies();
      expect(rows.findIndex((row) => row.includes('also held'))).toBeLessThan(
        rows.findIndex((row) => row.includes('held while scrolled')),
      );
    });

    it('streams again once scrolled back to the top', async () => {
      await renderLogs();
      await screen.findByText('checkout failed for user');
      const source = await startLive();
      source.open();
      const container = screen.getByRole('table').parentElement as HTMLElement;
      container.scrollTop = 240;
      fireEvent.scroll(container);
      source.emit({ ...LOG, id: 'log-7', body: 'held while scrolled' });
      await screen.findByRole('button', { name: 'Show 1 new log records' });

      container.scrollTop = 0;
      fireEvent.scroll(container);

      expect(await screen.findByText('held while scrolled')).toBeInTheDocument();
      source.emit({ ...LOG, id: 'log-8', body: 'straight in' });
      expect(await screen.findByText('straight in')).toBeInTheDocument();
    });

    it('drops streamed and held records when live tail stops, and reloads the list', async () => {
      await renderLogs();
      const user = userEvent.setup();
      await screen.findByText('checkout failed for user');
      const source = await startLive();
      source.open();
      source.emit({ ...LOG, id: 'log-6', body: 'streamed while live' });
      await screen.findByText('streamed while live');
      await user.click(rowToggle('checkout failed for user'));
      source.emit({ ...LOG, id: 'log-7', body: 'held while reading' });
      await screen.findByRole('button', { name: 'Show 1 new log records' });
      const reload = held();
      server.use(
        http.get(`${BASE}/logs`, () => reload.answer(() => HttpResponse.json(page([LOG])))),
      );

      await user.click(screen.getByRole('switch', { name: 'Live tail' }));

      await reload.requested;
      await waitFor(() => expect(recordRows()).toHaveLength(0));
      reload.release();
      await reload.answered;
      await waitFor(() => expect(countStatus()).toHaveTextContent(/^7 log records$/));
      expect(rowToggle('checkout failed for user')).toHaveAttribute('aria-expanded', 'true');
      await user.click(rowToggle('checkout failed for user'));
      expect(rowToggle('checkout failed for user')).toHaveAttribute('aria-expanded', 'false');
      expect(recordRows()).toHaveLength(1);
      expect(screen.queryByText('held while reading')).not.toBeInTheDocument();
      expect(screen.queryByText('streamed while live')).not.toBeInTheDocument();
      expect(screen.queryByText('Loaded before live tail started')).not.toBeInTheDocument();

      (await startLive()).open();

      await waitFor(() => expect(liveStatus()).toHaveTextContent(/^Streaming$/));
      expect(screen.queryByRole('button', { name: /new log records/ })).not.toBeInTheDocument();
      expect(screen.queryByText('held while reading')).not.toBeInTheDocument();
      expect(recordRows()).toHaveLength(1);
    });

    it('keeps every loaded record when live tail starts', async () => {
      server.use(
        http.get(`${BASE}/logs`, ({ request }) =>
          new URL(request.url).searchParams.has('cursor')
            ? HttpResponse.json(page(many(1, 'more')))
            : HttpResponse.json(page(many(500, 'loaded'), 'cursor-2')),
        ),
      );
      await renderLogs();
      await userEvent.setup().click(await screen.findByRole('button', { name: 'Load more' }));
      await waitFor(() => expect(recordRows()).toHaveLength(501));

      (await startLive()).open();

      await waitFor(() => expect(liveStatus()).toHaveTextContent(/^Streaming$/));
      expect(recordRows()).toHaveLength(501);
    });

    it('keeps streaming at a scroll offset of one pixel', async () => {
      await renderLogs();
      await screen.findByText('checkout failed for user');
      const source = await startLive();
      source.open();
      const container = screen.getByRole('table').parentElement as HTMLElement;
      container.scrollTop = 1;
      fireEvent.scroll(container);

      source.emit({ ...LOG, id: 'log-7', body: 'not held' });

      expect(await screen.findByText('not held')).toBeInTheDocument();
      expect(liveStatus()).toHaveTextContent(/^Streaming$/);
    });

    it('keeps the newest records when the stream outgrows the live buffer', async () => {
      server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([]))));
      await renderLogs();
      await screen.findByRole('heading', { name: /^No log records/ });
      const source = await startLive();
      source.open();

      many(501, 'tick').forEach((record) => source.emit(record));

      await screen.findByText('tick 500');
      expect(recordRows()).toHaveLength(500);
      expect(screen.queryByText('tick 0')).not.toBeInTheDocument();
      expect(screen.getByText('tick 1')).toBeInTheDocument();
    });

    it('caps the held records to the live buffer when they are shown', async () => {
      await renderLogs();
      await screen.findByText('checkout failed for user');
      const source = await startLive();
      source.open();
      const container = screen.getByRole('table').parentElement as HTMLElement;
      container.scrollTop = 240;
      fireEvent.scroll(container);
      many(501, 'held').forEach((record) => source.emit(record));
      await screen.findByRole('button', { name: 'Show 500 new log records' });
      source.emit({ ...LOG, id: 'extra', body: 'one more' });
      await screen.findByRole('button', { name: 'Show 500 new log records' });

      await userEvent.setup().click(screen.getByRole('button', { name: /new log records/ }));

      await screen.findByText('one more');
      expect(recordRows()).toHaveLength(500);
      expect(screen.queryByText('held 1')).not.toBeInTheDocument();
      expect(screen.getByText('held 2')).toBeInTheDocument();
      expect(screen.queryByText('checkout failed for user')).not.toBeInTheDocument();
    });

    it('keeps live tail in the URL and starts streaming from a shared live link', async () => {
      const network = watchNetwork();
      await renderLogs({ queryParams: { live: 'true' } });

      await waitFor(() => expect(FakeEventSource.instances).toHaveLength(1));
      expect(screen.getByRole('switch', { name: 'Live tail' })).toBeChecked();
      await network.idle();
      expect(network.paths).not.toContain('/logs');

      await userEvent.setup().click(screen.getByRole('switch', { name: 'Live tail' }));

      await waitFor(() => expect(TestBed.inject(Router).url).not.toContain('live='));
      expect(FakeEventSource.instances[0].closed).toBe(true);
      expect(await screen.findByText('checkout failed for user')).toBeInTheDocument();
      await network.idle();
      expect(network.paths).toContain('/logs');
    });

    it('keeps the stream and its rows when the time window changes while live', async () => {
      await renderLogs();
      await screen.findByText('checkout failed for user');
      const source = await startLive();
      source.open();
      source.emit({ ...LOG, id: 'log-7', body: 'streamed before the window changed' });
      await screen.findByText('streamed before the window changed');

      await TestBed.inject(Router).navigate([], {
        queryParams: { window: '2026-07-01T00:10:00.000Z..2026-07-01T00:11:00.000Z' },
        queryParamsHandling: 'merge',
      });

      await waitFor(() => expect(TestBed.inject(Router).url).toContain('window='));
      expect(FakeEventSource.instances).toHaveLength(1);
      expect(source.closed).toBe(false);
      expect(screen.getByText('streamed before the window changed')).toBeInTheDocument();
      expect(screen.getByText('Loaded before live tail started')).toBeInTheDocument();
    });

    it('switches live tail on and off from its label', async () => {
      await renderLogs();
      await screen.findByText('checkout failed for user');
      const router = TestBed.inject(Router);
      const user = userEvent.setup();

      await user.click(screen.getByText('Live tail'));
      await waitFor(() => expect(router.url).toContain('live=true'));
      expect(screen.getByRole('switch', { name: 'Live tail' })).toBeChecked();

      await user.click(screen.getByText('Live tail'));
      await waitFor(() => expect(router.url).not.toContain('live=true'));
    });

    it('writes live=true to the URL when switched on', async () => {
      await renderLogs();
      await screen.findByText('checkout failed for user');

      await startLive();

      expect(TestBed.inject(Router).url).toContain('live=true');
    });

    describe('last arrival', () => {
      function lastRecord(): HTMLElement | null {
        return document.getElementById('logs-last-record');
      }

      beforeEach(() => {
        vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
      });

      afterEach(() => {
        vi.useRealTimers();
      });

      it('says no records have arrived once the stream opens', async () => {
        await renderLogs();
        await screen.findByText('checkout failed for user');
        const source = await startLive();
        expect(lastRecord()).toBeInTheDocument();
        expect(lastRecord()!.textContent!.trim()).toBe('');

        source.open();

        await waitFor(() => expect(lastRecord()).toHaveTextContent('no records yet'));
      });

      it('ticks coarsely after the last record, outside the live region', async () => {
        await renderLogs();
        await screen.findByText('checkout failed for user');
        const source = await startLive();
        source.open();
        source.emit({ ...LOG, id: 'log-8', body: 'latest arrival' });
        await screen.findByText('latest arrival');
        expect(lastRecord()).toHaveTextContent('last record just now');

        vi.advanceTimersByTime(24_000);
        await waitFor(() => expect(lastRecord()).toHaveTextContent('last record 20 s ago'));
        vi.advanceTimersByTime(5_000);
        await waitFor(() => expect(lastRecord()).toHaveTextContent('last record 20 s ago'));
        vi.advanceTimersByTime(110_000);
        await waitFor(() => expect(lastRecord()).toHaveTextContent('last record 2 min ago'));
        vi.advanceTimersByTime(3_600_000);
        await waitFor(() => expect(lastRecord()).toHaveTextContent('last record over an hour ago'));

        expect(lastRecord()!.closest('[role="status"], [aria-live]')).toBeNull();
        expect(liveStatus()).toHaveTextContent(/^Streaming$/);
        expect(screen.getByRole('switch', { name: 'Live tail' })).toHaveAttribute(
          'aria-describedby',
          'logs-status logs-last-record',
        );
      });

      it('moves to the next step exactly at 10 s, 1 min and 1 h', async () => {
        await renderLogs();
        await screen.findByText('checkout failed for user');
        const source = await startLive();
        source.open();
        source.emit({ ...LOG, id: 'log-8', body: 'latest arrival' });
        await screen.findByText('latest arrival');

        vi.advanceTimersByTime(10_000);
        await waitFor(() => expect(lastRecord()).toHaveTextContent('last record 10 s ago'));
        vi.advanceTimersByTime(50_000);
        await waitFor(() => expect(lastRecord()).toHaveTextContent('last record 1 min ago'));
        vi.advanceTimersByTime(3_540_000);
        await waitFor(() => expect(lastRecord()).toHaveTextContent('last record over an hour ago'));
      });

      it('keeps the last arrival through a dropped connection', async () => {
        await renderLogs();
        await screen.findByText('checkout failed for user');
        const source = await startLive();
        source.open();
        source.emit({ ...LOG, id: 'log-8', body: 'latest arrival' });
        await screen.findByText('latest arrival');
        vi.advanceTimersByTime(45_000);

        source.fail(FakeEventSource.CONNECTING);

        await waitFor(() => expect(liveStatus()).toHaveTextContent('Reconnecting…'));
        await waitFor(() => expect(lastRecord()).toHaveTextContent('last record 40 s ago'));
      });

      it('forgets the last arrival when live tail stops', async () => {
        await renderLogs();
        await screen.findByText('checkout failed for user');
        const source = await startLive();
        source.open();
        source.emit({ ...LOG, id: 'log-8', body: 'latest arrival' });
        await screen.findByText('latest arrival');

        await userEvent.setup().click(screen.getByRole('switch', { name: 'Live tail' }));
        await waitFor(() => expect(lastRecord()).not.toBeInTheDocument());
        const next = await startLive();
        next.open();

        await waitFor(() => expect(lastRecord()).toHaveTextContent('no records yet'));
      });
    });

    describe('the global time range', () => {
      it('is held while live tail is on and released when it stops', async () => {
        await renderLogs();
        await screen.findByText('checkout failed for user');
        const hold = TestBed.inject(RangeHold);
        expect(hold.reason()).toBeNull();

        await startLive();
        expect(hold.reason()).toBe('Live tail ignores the time range');

        await userEvent.setup().click(screen.getByRole('switch', { name: 'Live tail' }));
        await waitFor(() => expect(hold.reason()).toBeNull());
      });

      it('is released when the page closes during live tail', async () => {
        const { fixture } = await renderLogs({ queryParams: { live: 'true' } });
        await waitFor(() => expect(FakeEventSource.instances).toHaveLength(1));
        const hold = TestBed.inject(RangeHold);
        expect(hold.reason()).toBe('Live tail ignores the time range');

        fixture.destroy();

        expect(hold.reason()).toBeNull();
      });
    });

    describe('the l key', () => {
      it.each(['metaKey', 'ctrlKey', 'altKey'])(
        'leaves live tail alone with %s held',
        async (modifier) => {
          await renderLogs();
          await screen.findByText('checkout failed for user');

          expect(fireEvent.keyDown(document, { key: 'l', [modifier]: true })).toBe(true);

          expect(screen.getByRole('switch', { name: 'Live tail' })).not.toBeChecked();
          expect(TestBed.inject(Router).url).not.toContain('live=');
        },
      );

      it('turns live tail on and off', async () => {
        await renderLogs();
        await screen.findByText('checkout failed for user');
        const user = userEvent.setup();
        const toggle = screen.getByRole('switch', { name: 'Live tail' });

        await user.keyboard('l');
        await waitFor(() => expect(toggle).toBeChecked());
        expect(FakeEventSource.instances).toHaveLength(1);

        await user.keyboard('l');
        await waitFor(() => expect(toggle).not.toBeChecked());
        expect(FakeEventSource.instances[0].closed).toBe(true);
      });

      it('types into the search box instead', async () => {
        await renderLogs();
        await screen.findByText('checkout failed for user');
        const user = userEvent.setup();

        await user.click(screen.getByRole('searchbox', { name: 'Search log body' }));
        await user.keyboard('l');

        expect(screen.getByRole('searchbox', { name: 'Search log body' })).toHaveValue('l');
        expect(screen.getByRole('switch', { name: 'Live tail' })).not.toBeChecked();
        expect(FakeEventSource.instances).toHaveLength(0);
      });

      it('is listed in the shortcuts help', async () => {
        await renderLogs();
        await screen.findByText('checkout failed for user');
        const user = userEvent.setup();

        await user.keyboard('?');

        const dialog = await screen.findByRole('dialog');
        const group = within(dialog).getByRole('heading', { name: 'Logs' }).parentElement!;
        const term = within(group).getByText('Turn live tail on or off');
        expect(term.nextElementSibling).toHaveTextContent('l');
      });
    });
  });
});
