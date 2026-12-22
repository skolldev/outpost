import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  Params,
  Router,
  RouterOutlet,
  provideRouter,
  withComponentInputBinding,
} from '@angular/router';
import { render, screen, waitFor } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw/http';

import { held } from '../../../mocks/deferred';
import { startAt } from '../../../mocks/initial-route';
import { watchNetwork } from '../../../mocks/network';
import { server } from '../../../mocks/node';
import { Feedback } from '../../core/feedback';
import { EventDetail, IssueDetail } from '../../core/models';
import { SelfMonitoring } from '../../core/self-monitoring';
import { eventViewing } from './event-viewing';
import { IssueDetailPage } from './issue-detail';

const BASE = '*/api/internal';

const ISSUE: IssueDetail = {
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
  drops_new_events: false,
  dropped_event_count: 0,
  last_dropped_at: null,
  env_stats: [],
  first_release: null,
  last_release: null,
};

const EVENT: EventDetail = {
  id: 'evt',
  timestamp: '2026-07-01T00:00:00Z',
  environment: 'prod',
  release: null,
  level: 'error',
  message: 'boom',
  user_ident: null,
  trace_id: null,
  project_id: 1,
  issue_id: 1,
  exception_type: null,
  symbolication_status: 'symbolicated',
  prev_event_id: null,
  next_event_id: null,
  data: {},
};

const PROD: EventDetail = { ...EVENT, id: 'evt-prod', environment: 'prod', message: 'prod boom' };
const STAGING: EventDetail = {
  ...EVENT,
  id: 'evt-staging',
  environment: 'staging',
  message: 'staging boom',
};

const NEWER_EXISTS = { next_event_id: 'evt-newer' };
const CRUMBLED_PROD: EventDetail = {
  ...PROD,
  data: { breadcrumbs: [{ category: 'http', message: 'GET /cart', data: { status: 500 } }] },
};

@Component({
  imports: [RouterOutlet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: '<router-outlet />',
})
class App {}

@Component({ changeDetection: ChangeDetectionStrategy.OnPush, template: 'Another page' })
class AnotherPage {}

type Latest = (environment: string) => Response | Promise<Response>;

const list = (...events: EventDetail[]) => HttpResponse.json({ events, next_cursor: null });
const failure = () => new HttpResponse(null, { status: 500 });

const latestStored: Latest = (environment) => list(environment === 'staging' ? STAGING : PROD);

let feedback: { error: ReturnType<typeof vi.fn> };
let asked: string[];

function serve(latest: Latest, stored: EventDetail[] = [PROD, STAGING]): void {
  asked = [];
  server.use(
    http.get(`${BASE}/projects`, () => HttpResponse.json([])),
    http.get(`${BASE}/logs`, () => HttpResponse.json({ logs: [], next_cursor: null })),
    http.get(`${BASE}/issues`, () => HttpResponse.json({ issues: [], next_cursor: null })),
    http.get(`${BASE}/issues/:id`, ({ params }) =>
      HttpResponse.json({ ...ISSUE, id: Number(params['id']) }),
    ),
    http.get(`${BASE}/issues/:id/frequency`, () =>
      HttpResponse.json({ from: '', to: '', bucket_seconds: 1, buckets: [] }),
    ),
    http.get(`${BASE}/issues/:id/events`, ({ request }) => {
      const environment = new URL(request.url).searchParams.getAll('environment').join();
      asked.push(environment);
      return latest(environment);
    }),
    http.get(`${BASE}/events/:id`, ({ params }) => {
      const event = stored.find(({ id }) => id === params['id']);
      return event ? HttpResponse.json(event) : new HttpResponse(null, { status: 404 });
    }),
  );
}

async function open(queryParams: Params): Promise<void> {
  feedback = { error: vi.fn() };
  await render(App, {
    providers: [
      provideHttpClient(),
      provideRouter([], withComponentInputBinding()),
      { provide: Feedback, useValue: feedback },
    ],
    ...startAt(
      queryParams,
      [
        { path: 'issues/:id', component: IssueDetailPage },
        { path: 'elsewhere', component: AnotherPage },
      ],
      'issues/1',
    ),
  });
}

function pickEnvironment(environment: string): Promise<boolean> {
  return TestBed.inject(Router).navigate([], {
    queryParams: { environment },
    queryParamsHandling: 'merge',
  });
}

function url(): string {
  return TestBed.inject(Router).url;
}

describe('the Event an Issue page shows when the Environment filter changes', () => {
  it('asks again after an Environment that held none', async () => {
    serve((environment) => (environment === 'prod' ? list(PROD) : list()));
    await open({ environment: 'staging' });
    expect(await screen.findByText('No events in staging.')).toBeInTheDocument();

    await pickEnvironment('prod');

    expect(await screen.findByText('prod boom')).toBeInTheDocument();
    expect(asked).toEqual(['staging', 'prod']);
  });

  it('does not claim the new Environment holds none before it has answered', async () => {
    const prod = held();
    serve((environment) => (environment === 'prod' ? prod.answer(() => list()) : list()));
    await open({ environment: 'staging' });
    expect(await screen.findByText('No events in staging.')).toBeInTheDocument();

    await pickEnvironment('prod');
    await prod.requested;

    expect(await screen.findByText('Loading event…')).toBeInTheDocument();
    expect(screen.queryByText('No events in prod.')).not.toBeInTheDocument();
    prod.release();
    expect(await screen.findByText('No events in prod.')).toBeInTheDocument();
  });

  it('keeps the shown Event until the new Environment’s latest arrives', async () => {
    const prod = held();
    serve((environment) =>
      environment === 'prod' ? prod.answer(() => list(PROD)) : list(STAGING),
    );
    await open({ environment: 'staging' });
    expect(await screen.findByText('staging boom')).toBeInTheDocument();

    await pickEnvironment('prod');
    await prod.requested;

    expect(screen.getByText('staging boom')).toBeInTheDocument();
    prod.release();
    expect(await screen.findByText('prod boom')).toBeInTheDocument();
    expect(screen.queryByText('staging boom')).not.toBeInTheDocument();
  });

  it('drops the shown Event when the new Environment holds none', async () => {
    serve((environment) => (environment === 'staging' ? list(STAGING) : list()));
    await open({ environment: 'staging' });
    expect(await screen.findByText('staging boom')).toBeInTheDocument();

    await pickEnvironment('prod');

    expect(await screen.findByText('No events in prod.')).toBeInTheDocument();
    expect(screen.queryByText('staging boom')).not.toBeInTheDocument();
    expect(feedback.error).not.toHaveBeenCalled();
  });

  it('drops the shown Event when the new Environment’s fails to load, and tries again', async () => {
    let attempts = 0;
    serve((environment) =>
      environment === 'prod' && ++attempts === 1 ? failure() : latestStored(environment),
    );
    await open({ environment: 'staging' });
    expect(await screen.findByText('staging boom')).toBeInTheDocument();

    await pickEnvironment('prod');

    expect(await screen.findByText('Couldn’t load this issue’s events.')).toBeInTheDocument();
    expect(screen.queryByText('staging boom')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('prod boom')).toBeInTheDocument();
  });

  it('ignores a late answer for the Environment picked before', async () => {
    const network = watchNetwork();
    const staging = held();
    serve((environment) =>
      environment === 'staging' ? staging.answer(() => list(STAGING)) : list(PROD),
    );
    await open({ environment: 'staging' });
    await staging.requested;

    await pickEnvironment('prod');
    expect(await screen.findByText('prod boom')).toBeInTheDocument();
    staging.release();
    await staging.answered;
    await network.idle();

    expect(screen.getByText('prod boom')).toBeInTheDocument();
    expect(screen.queryByText('staging boom')).not.toBeInTheDocument();
  });

  it('leaves the shown Event as it is when it is the latest in the new filter too', async () => {
    const network = watchNetwork();
    serve(() => list(PROD), [CRUMBLED_PROD]);
    await open({});
    const crumb = await screen.findByRole('button', { name: /GET \/cart/ });
    await userEvent.click(crumb);
    await network.idle();
    network.clear();

    await pickEnvironment('prod');
    await network.idle();

    expect(asked).toEqual(['', 'prod']);
    expect(crumb).toBeInTheDocument();
    expect(crumb).toHaveAttribute('aria-expanded', 'true');
    expect(network.paths).not.toContain('/events/evt-prod');
    expect(network.paths).not.toContain('/logs');
  });

  it('keeps the Event the URL names, whatever its Environment', async () => {
    const network = watchNetwork();
    serve(latestStored);
    await open({ environment: 'staging', event: 'evt-staging' });
    expect(await screen.findByText('staging boom')).toBeInTheDocument();
    await network.idle();

    await pickEnvironment('prod');
    await network.idle();

    expect(screen.getByText('staging boom')).toBeInTheDocument();
    expect(asked).toEqual([]);
    expect(url()).toContain('event=evt-staging');
  });
});

describe('an Event the URL moves to', () => {
  it('that is gone leaves the shown one, and says so', async () => {
    serve(latestStored);
    await open({});
    await screen.findByText('prod boom');

    await TestBed.inject(Router).navigate([], { queryParams: { event: 'evt-gone' } });

    await waitFor(() =>
      expect(feedback.error).toHaveBeenCalledWith('That event isn’t stored any more.'),
    );
    expect(screen.getByText('prod boom')).toBeInTheDocument();
  });

  it('that is the latest leaves the shown one when the Environment holds none', async () => {
    serve(() => list());
    await open({ environment: 'prod', event: 'evt-staging' });
    await screen.findByText('staging boom');

    await TestBed.inject(Router).navigate([], { queryParams: { environment: 'prod' } });

    await waitFor(() => expect(feedback.error).toHaveBeenCalledWith('No events in prod.'));
    expect(screen.getByText('staging boom')).toBeInTheDocument();
  });

  it('is dropped when it answers just as the Issue changes', async () => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    });
    const requests = TestBed.inject(HttpTestingController);
    const issueId = signal<number | null>(1);
    const viewing = TestBed.runInInjectionContext(() => eventViewing(issueId));
    TestBed.tick();
    const paging = viewing.goTo('evt-staging');

    issueId.set(2);
    requests.expectOne(({ url }) => url.endsWith('/events/evt-staging')).flush(STAGING);
    await paging;

    expect(viewing.event()).toBeNull();
    expect(url()).toBe('/');
  });
});

describe('paging while the Environment filter’s latest Event loads', () => {
  it('lets Latest wait for the answer already on its way', async () => {
    const prod = held();
    serve(
      (environment) =>
        environment === 'prod' ? prod.answer(() => list()) : list({ ...STAGING, ...NEWER_EXISTS }),
      [{ ...STAGING, ...NEWER_EXISTS }],
    );
    await open({ environment: 'staging' });
    await screen.findByText('staging boom');
    await pickEnvironment('prod');
    await prod.requested;

    await userEvent.click(screen.getByRole('button', { name: '« Latest' }));
    prod.release();

    expect(await screen.findByText('No events in prod.')).toBeInTheDocument();
    expect(screen.queryByText('staging boom')).not.toBeInTheDocument();
    expect(asked).toEqual(['staging', 'prod']);
    expect(feedback.error).not.toHaveBeenCalled();
  });

  it('goes back to the filter’s latest when paging fails', async () => {
    const prod = held();
    let first = true;
    serve(
      (environment) => {
        if (environment !== 'prod') return list(STAGING);
        if (!first) return list(PROD);
        first = false;
        return prod.answer(() => list(PROD));
      },
      [PROD, { ...STAGING, prev_event_id: 'evt-gone' }],
    );
    await open({ environment: 'staging' });
    await screen.findByText('staging boom');
    await pickEnvironment('prod');
    await prod.requested;

    await userEvent.click(screen.getByRole('button', { name: 'Older ›' }));

    expect(await screen.findByText('prod boom')).toBeInTheDocument();
    expect(feedback.error).toHaveBeenCalledWith('That event isn’t stored any more.');
    prod.release();
    await prod.answered;
    expect(screen.getByText('prod boom')).toBeInTheDocument();
  });
});

describe('the Event when the page moves to another Issue', () => {
  function openIssue(path: string): Promise<boolean> {
    return TestBed.inject(Router).navigateByUrl(path);
  }

  it('asks nothing more about the Issue it left', async () => {
    const network = watchNetwork();
    serve(latestStored);
    await open({ event: 'evt-prod' });
    await screen.findByText('prod boom');
    await network.idle();
    network.clear();

    await openIssue('/issues/2');
    await network.idle();

    expect(network.paths).not.toContain('/issues/1/events');
    expect(network.paths).toContain('/issues/2/events');
  });

  it('loads a named Event once on the way back, and reports nothing wrong', async () => {
    const network = watchNetwork();
    serve(latestStored);
    await open({ event: 'evt-prod' });
    await screen.findByText('prod boom');
    await openIssue('/issues/2');
    await network.idle();
    network.clear();
    const logged = vi.spyOn(TestBed.inject(SelfMonitoring), 'log');

    await openIssue('/issues/1?event=evt-prod');
    await network.idle();

    expect(await screen.findByText('prod boom')).toBeInTheDocument();
    expect(network.paths.filter((path) => path === '/events/evt-prod')).toHaveLength(1);
    expect(logged).not.toHaveBeenCalledWith('warn', expect.anything(), expect.anything());
  });
});

describe('the logs around an Event', () => {
  it('load again on reopening after they failed', async () => {
    const network = watchNetwork();
    let attempts = 0;
    serve(latestStored);
    server.use(
      http.get(`${BASE}/logs`, () =>
        ++attempts === 1 ? failure() : HttpResponse.json({ logs: [], next_cursor: null }),
      ),
    );
    await open({});
    await screen.findByText('Couldn’t load the logs around this event.');
    const toggle = screen.getByRole('button', { name: /logs around this event/i });

    await userEvent.click(toggle);
    await network.idle();
    expect(attempts).toBe(1);
    await userEvent.click(toggle);

    expect(await screen.findByText(/No log records found/)).toBeInTheDocument();
    expect(attempts).toBe(2);
  });
});

describe('Latest', () => {
  it('answers for the filter as it is when the Environment changes meanwhile', async () => {
    const staging = held();
    serve(
      (environment) => (environment === 'staging' ? staging.answer(() => list()) : list(PROD)),
      [PROD, { ...STAGING, ...NEWER_EXISTS }],
    );
    await open({ environment: 'staging', event: 'evt-staging' });
    await userEvent.click(await screen.findByRole('button', { name: '« Latest' }));
    await staging.requested;

    await pickEnvironment('prod');
    staging.release();

    expect(await screen.findByText('prod boom')).toBeInTheDocument();
    expect(asked).toEqual(['staging', 'prod']);
    expect(feedback.error).not.toHaveBeenCalled();
  });

  it('leaves a newest Event outside the Environment filter for the latest inside it', async () => {
    serve(latestStored);
    await open({ environment: 'prod', event: 'evt-staging' });
    expect(await screen.findByText('staging boom')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: '« Latest' }));

    expect(await screen.findByText('prod boom')).toBeInTheDocument();
    await waitFor(() => expect(url()).not.toContain('event='));
    expect(asked).toEqual(['prod']);
  });

  it.each([{}, { environment: 'prod' }])(
    'has nowhere to go from the newest Event (%o)',
    async (filter) => {
      serve(latestStored);
      await open({ ...filter, event: 'evt-prod' });

      expect(await screen.findByRole('button', { name: '« Latest' })).toBeDisabled();
    },
  );

  it('keeps the shown Event and says so when the Environment holds none', async () => {
    serve(() => list());
    await open({ environment: 'prod', event: 'evt-staging' });

    await userEvent.click(await screen.findByRole('button', { name: '« Latest' }));

    await waitFor(() => expect(feedback.error).toHaveBeenCalledWith('No events in prod.'));
    expect(screen.getByText('staging boom')).toBeInTheDocument();
    expect(url()).toContain('event=evt-staging');
  });

  it('follows the Environment filter after replacing an Event that is gone', async () => {
    serve((environment) => (environment === 'prod' ? list(PROD) : list()));
    await open({ environment: 'staging', event: 'evt-gone' });
    await userEvent.click(await screen.findByRole('button', { name: 'Show the latest event' }));
    expect(await screen.findByText('No events in staging.')).toBeInTheDocument();
    await waitFor(() => expect(url()).not.toContain('event='));

    await pickEnvironment('prod');

    expect(await screen.findByText('prod boom')).toBeInTheDocument();
  });

  it('leaves the URL of the next page alone when it answers late', async () => {
    const network = watchNetwork();
    const prod = held();
    serve(() => prod.answer(() => list(PROD)));
    await open({ environment: 'prod', event: 'evt-staging' });
    await userEvent.click(await screen.findByRole('button', { name: '« Latest' }));
    await prod.requested;

    await TestBed.inject(Router).navigateByUrl('/elsewhere?event=kept');
    expect(await screen.findByText('Another page')).toBeInTheDocument();
    network.clear();
    prod.release();
    await prod.answered;
    await network.idle();

    expect(network.paths).toEqual([]);
    expect(url()).toBe('/elsewhere?event=kept');
  });
});
