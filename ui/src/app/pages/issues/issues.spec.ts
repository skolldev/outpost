import { provideHttpClient } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { render, screen, waitFor } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';

import { provideGlobalFilters } from '../../../mocks/global-filters';
import { server } from '../../../mocks/node';
import { Issue, IssuePage } from '../../core/models';
import { IssuesPage } from './issues';

const BASE = '*/api/internal';

const ISSUE: Issue = {
  id: 1,
  project_id: 1,
  title: 'TypeError: cannot read x',
  culprit: 'cart.service.ts',
  level: 'error',
  status: 'unresolved',
  first_seen: '2026-06-01T00:00:00Z',
  last_seen: '2026-07-01T00:00:00Z',
  event_count: 42,
  users_affected: 3,
  environments: ['prod'],
  sparkline: [1, 2, 3],
};

function page(issues: Issue[], next: string | null = null): IssuePage {
  return { issues, next_cursor: next };
}

/** Renders the page at `initialRoute`, since status, sort and search are read from the URL. */
async function renderIssues(initialRoute = '/') {
  return render(IssuesPage, {
    providers: [provideHttpClient(), provideRouter([]), provideGlobalFilters()],
    routes: [{ path: '', children: [] }],
    initialRoute,
  });
}

/** Records the query params of every list request the page issues. */
function recordRequests(body: IssuePage = page([ISSUE])): URLSearchParams[] {
  const seen: URLSearchParams[] = [];
  server.use(
    http.get(`${BASE}/issues`, ({ request }) => {
      seen.push(new URL(request.url).searchParams);
      return HttpResponse.json(body);
    }),
  );
  return seen;
}

describe('IssuesPage', () => {
  it('lists issues loaded on init', async () => {
    server.use(http.get(`${BASE}/issues`, () => HttpResponse.json(page([ISSUE]))));
    await renderIssues();

    expect(await screen.findByText('TypeError: cannot read x')).toBeInTheDocument();
    expect(screen.getByText('cart.service.ts')).toBeInTheDocument();
  });

  it('shows the empty state when no issues match', async () => {
    server.use(http.get(`${BASE}/issues`, () => HttpResponse.json(page([]))));
    await renderIssues();

    expect(await screen.findByText(/No issues match the current filters/)).toBeInTheDocument();
  });

  it('reloads with a status filter when a status tab is clicked', async () => {
    const seen: (string | null)[] = [];
    server.use(
      http.get(`${BASE}/issues`, ({ request }) => {
        seen.push(new URL(request.url).searchParams.get('status'));
        return HttpResponse.json(page([ISSUE]));
      }),
    );
    await renderIssues();
    const user = userEvent.setup();
    await screen.findByText('TypeError: cannot read x');

    await user.click(screen.getByRole('button', { name: 'Resolved' }));

    await waitFor(() => expect(seen).toContain('resolved'));
  });

  it('appends the next page when Load more is clicked', async () => {
    const next: Issue = { ...ISSUE, id: 2, title: 'RangeError: out of bounds' };
    let call = 0;
    server.use(
      http.get(`${BASE}/issues`, () => {
        call += 1;
        return HttpResponse.json(call === 1 ? page([ISSUE], 'cursor-2') : page([next]));
      }),
    );
    await renderIssues();
    const user = userEvent.setup();
    await screen.findByText('TypeError: cannot read x');

    await user.click(screen.getByRole('button', { name: /load more/i }));

    expect(await screen.findByText('RangeError: out of bounds')).toBeInTheDocument();
    expect(screen.getByText('TypeError: cannot read x')).toBeInTheDocument();
  });

  it('debounces the search box into a query param', async () => {
    const seen: (string | null)[] = [];
    server.use(
      http.get(`${BASE}/issues`, ({ request }) => {
        seen.push(new URL(request.url).searchParams.get('query'));
        return HttpResponse.json(page([ISSUE]));
      }),
    );
    await renderIssues();
    const user = userEvent.setup();
    await screen.findByText('TypeError: cannot read x');

    await user.type(screen.getByPlaceholderText(/search title/i), 'boom');

    await waitFor(() => expect(seen).toContain('boom'));
    // Debounced: the intermediate keystrokes must not each fire a request.
    expect(seen.filter((q) => q && q !== 'boom' && 'boom'.startsWith(q))).toHaveLength(0);
  });

  /** A cursor belongs to the filters it was issued under, so a new filter starts from page one. */
  it('starts again from page one when a filter changes after Load more', async () => {
    const seen = recordRequests(page([ISSUE], 'cursor-2'));
    await renderIssues();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /load more/i }));
    await waitFor(() => expect(seen.at(-1)?.get('cursor')).toBe('cursor-2'));

    await user.click(screen.getByRole('button', { name: 'Resolved' }));

    await waitFor(() => expect(seen.at(-1)?.get('status')).toBe('resolved'));
    expect(seen.at(-1)?.get('cursor')).toBeNull();
  });

  /** `sort` is another page's key too; a value this page does not offer must not reach the server. */
  it('ignores a sort the page does not offer', async () => {
    const seen = recordRequests();
    await renderIssues('/?sort=p95&status=bogus');

    await screen.findByText('TypeError: cannot read x');
    expect(seen.at(-1)?.get('sort')).toBe('last_seen');
    expect(seen.at(-1)?.get('status')).toBe('unresolved');
  });

  it('opens on the search named in the URL', async () => {
    const seen = recordRequests();
    await renderIssues('/?query=boom');

    await screen.findByText('TypeError: cannot read x');
    expect(screen.getByPlaceholderText(/search title/i)).toHaveValue('boom');
    expect(seen.at(-1)?.get('query')).toBe('boom');
  });

  /** Back changes the URL without the box being typed in; both must follow it. */
  it('follows a search that arrives through the URL', async () => {
    const seen = recordRequests();
    await renderIssues('/?query=boom');
    await screen.findByText('TypeError: cannot read x');

    await TestBed.inject(Router).navigateByUrl('/');

    await waitFor(() => expect(screen.getByPlaceholderText(/search title/i)).toHaveValue(''));
    await waitFor(() => expect(seen.at(-1)?.get('query')).toBeNull());
  });

  it('keeps the current rows visible while a reload is in flight', async () => {
    let resolveSecond: (() => void) | undefined;
    let call = 0;
    server.use(
      http.get(`${BASE}/issues`, async () => {
        call += 1;
        if (call >= 2) {
          await new Promise<void>((resolve) => (resolveSecond = resolve));
          return HttpResponse.json(page([{ ...ISSUE, id: 9, title: 'Fresh page' }]));
        }
        return HttpResponse.json(page([ISSUE]));
      }),
    );
    await renderIssues();
    const user = userEvent.setup();
    await screen.findByText('TypeError: cannot read x');

    // Trigger a reload; its response is held open.
    await user.click(screen.getByRole('button', { name: 'Resolved' }));

    // No flicker: the previous rows remain on screen during the reload.
    await waitFor(() => expect(screen.getByLabelText('Loading')).toBeInTheDocument());
    expect(screen.getByText('TypeError: cannot read x')).toBeInTheDocument();

    resolveSecond?.();
    expect(await screen.findByText('Fresh page')).toBeInTheDocument();
  });
});
