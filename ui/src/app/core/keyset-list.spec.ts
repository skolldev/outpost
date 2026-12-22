import { provideHttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { render, screen, waitFor } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw/http';

import { held } from '../../mocks/deferred';
import { server } from '../../mocks/node';
import { API_BASE } from './api-base';
import { keysetList } from './keyset-list';

interface ThingPage {
  things: string[];
  next_cursor: string | null;
}

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ul>
      @for (thing of list.items(); track thing) {
        <li>{{ thing }}</li>
      }
    </ul>
    @if (list.nextCursor()) {
      <button (click)="list.loadMore()">Load more</button>
    }
    @if (list.failed()) {
      <button (click)="list.retry()">Retry</button>
    }
  `,
})
class Host {
  readonly filter = signal('a');
  readonly idle = signal(false);
  readonly list = keysetList<ThingPage, string>({
    request: () =>
      this.idle() ? undefined : { url: `${API_BASE}/things`, params: { filter: this.filter() } },
    items: (page) => page.things,
  });
}

function serveThings(): string[] {
  const seen: string[] = [];
  server.use(
    http.get('*/api/internal/things', ({ request }) => {
      const params = new URL(request.url).searchParams;
      const filter = params.get('filter');
      const cursor = params.get('cursor');
      seen.push(cursor ? `${filter}@${cursor}` : `${filter}`);
      return HttpResponse.json(
        cursor
          ? { things: [`${filter}3`], next_cursor: null }
          : { things: [`${filter}1`, `${filter}2`], next_cursor: '2' },
      );
    }),
  );
  return seen;
}

async function renderHost() {
  const { fixture } = await render(Host, { providers: [provideHttpClient()] });
  return fixture.componentInstance;
}

const rows = () => screen.queryAllByRole('listitem').map((row) => row.textContent);

describe('keysetList', () => {
  it('loads page one, then appends the next page behind its cursor', async () => {
    const seen = serveThings();
    await renderHost();
    const user = userEvent.setup();

    await waitFor(() => expect(rows()).toEqual(['a1', 'a2']));
    await user.click(screen.getByRole('button', { name: 'Load more' }));

    await waitFor(() => expect(rows()).toEqual(['a1', 'a2', 'a3']));
    expect(seen).toEqual(['a', 'a@2']);
  });

  it('offers no further page after the last one', async () => {
    serveThings();
    await renderHost();
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Load more' }));

    await waitFor(() => expect(rows()).toEqual(['a1', 'a2', 'a3']));
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
  });

  it('starts again from page one when the request changes', async () => {
    const seen = serveThings();
    const host = await renderHost();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Load more' }));
    await waitFor(() => expect(rows()).toEqual(['a1', 'a2', 'a3']));

    host.filter.set('b');

    await waitFor(() => expect(rows()).toEqual(['b1', 'b2']));
    expect(seen).toEqual(['a', 'a@2', 'b']);
  });

  it('keeps its rows and fetches nothing while the request is idle', async () => {
    const seen = serveThings();
    const host = await renderHost();
    await waitFor(() => expect(rows()).toEqual(['a1', 'a2']));

    host.idle.set(true);
    host.filter.set('b');
    host.list.items.update((things) => ['live', ...things]);

    await waitFor(() => expect(rows()).toEqual(['live', 'a1', 'a2']));
    expect(seen).toEqual(['a']);

    host.idle.set(false);

    await waitFor(() => expect(rows()).toEqual(['b1', 'b2']));
  });

  it('drops the previous request’s rows when page one fails, and loads them on retry', async () => {
    const seen = serveThings();
    const host = await renderHost();
    const user = userEvent.setup();
    await waitFor(() => expect(rows()).toEqual(['a1', 'a2']));
    let failures = 1;
    server.use(
      http.get('*/api/internal/things', () =>
        failures-- > 0 ? new HttpResponse(null, { status: 500 }) : undefined,
      ),
    );

    host.filter.set('b');

    const retry = await screen.findByRole('button', { name: 'Retry' });
    expect(rows()).toEqual([]);
    await user.click(retry);
    await waitFor(() => expect(rows()).toEqual(['b1', 'b2']));
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
    expect(seen).toEqual(['a', 'b']);
  });

  it('keeps the loaded rows when a further page fails', async () => {
    serveThings();
    await renderHost();
    const user = userEvent.setup();
    await waitFor(() => expect(rows()).toEqual(['a1', 'a2']));
    server.use(
      http.get('*/api/internal/things', ({ request }) =>
        new URL(request.url).searchParams.has('cursor')
          ? new HttpResponse(null, { status: 500 })
          : undefined,
      ),
    );

    await user.click(screen.getByRole('button', { name: 'Load more' }));

    expect(await screen.findByRole('button', { name: 'Retry' })).toBeInTheDocument();
    expect(rows()).toEqual(['a1', 'a2']);
  });

  it('restarts from page one, keeping its rows until the answer lands', async () => {
    const seen = serveThings();
    const host = await renderHost();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Load more' }));
    await waitFor(() => expect(rows()).toEqual(['a1', 'a2', 'a3']));

    host.list.restart();

    expect(host.list.loadingFirstPage()).toBe(true);
    expect(rows()).toEqual(['a1', 'a2', 'a3']);
    await waitFor(() => expect(rows()).toEqual(['a1', 'a2']));
    expect(host.list.loadingFirstPage()).toBe(false);
    expect(seen).toEqual(['a', 'a@2', 'a']);
  });

  it('fetches page one again on every restart', async () => {
    const seen = serveThings();
    const host = await renderHost();
    await waitFor(() => expect(rows()).toEqual(['a1', 'a2']));

    for (const fetched of [2, 3]) {
      host.list.restart();
      await waitFor(() => expect(host.list.loading()).toBe(false));
      expect(seen).toHaveLength(fetched);
    }
  });

  it('drops the answer it was waiting for when it restarts', async () => {
    const stale = held();
    server.use(
      http.get(
        '*/api/internal/things',
        () => stale.answer(() => HttpResponse.json({ things: ['stale'], next_cursor: null })),
        { once: true },
      ),
    );
    const host = await renderHost();
    await stale.requested;
    serveThings();

    host.list.restart();
    await waitFor(() => expect(rows()).toEqual(['a1', 'a2']));
    stale.release();
    await stale.answered;

    expect(rows()).toEqual(['a1', 'a2']);
  });

  it('tells loading a further page from loading the first', async () => {
    serveThings();
    const host = await renderHost();
    expect(host.list.loadingFirstPage()).toBe(true);
    const button = await screen.findByRole('button', { name: 'Load more' });
    const next = held();
    server.use(
      http.get('*/api/internal/things', () =>
        next.answer(() => HttpResponse.json({ things: ['a3'], next_cursor: null })),
      ),
    );

    await userEvent.setup().click(button);
    await next.requested;

    expect(host.list.loading()).toBe(true);
    expect(host.list.loadingFirstPage()).toBe(false);
    next.release();
    await waitFor(() => expect(rows()).toEqual(['a1', 'a2', 'a3']));
  });
});
