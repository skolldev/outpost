import { provideHttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, Component } from '@angular/core';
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
    http.get(`${BASE}/issues/:id`, () => HttpResponse.json(ISSUE)),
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

    expect(screen.getByText('prod boom')).toBeInTheDocument();
    expect(screen.queryByText('staging boom')).not.toBeInTheDocument();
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

describe('Latest', () => {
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
    const prod = held();
    serve(() => prod.answer(() => list(PROD)));
    await open({ environment: 'prod', event: 'evt-staging' });
    await userEvent.click(await screen.findByRole('button', { name: '« Latest' }));
    await prod.requested;

    await TestBed.inject(Router).navigateByUrl('/elsewhere?event=kept');
    expect(await screen.findByText('Another page')).toBeInTheDocument();
    prod.release();
    await prod.answered;

    expect(url()).toBe('/elsewhere?event=kept');
  });
});
