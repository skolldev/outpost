import { Location } from '@angular/common';
import { provideHttpClient } from '@angular/common/http';
import { Component, DOCUMENT } from '@angular/core';
import { provideRouter, Router, RouterOutlet } from '@angular/router';
import { render, screen, waitFor } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw/http';

import { held } from '../../../mocks/deferred';
import { server } from '../../../mocks/node';
import { adminGuard } from '../../core/admin.guard';
import { authGuard } from '../../core/auth.guard';
import { SessionUser } from '../../core/models';
import { UnavailablePage } from './unavailable';

const ME = '*/api/internal/auth/me';
const ADMIN: SessionUser = { email: 'me@example.com', role: 'admin' };
const REQUESTED = '/logs?search=timeout';

@Component({ template: 'logs page' })
class LogsStub {}

@Component({ template: 'issues page' })
class IssuesStub {}

@Component({ template: 'admin page' })
class AdminStub {}

@Component({ template: 'sign-in page' })
class LoginStub {}

@Component({ template: '<router-outlet />', imports: [RouterOutlet] })
class Host {}

const signedIn = () => HttpResponse.json(ADMIN);
const signedOut = () => new HttpResponse(null, { status: 401 });
const badGateway = () => new HttpResponse(null, { status: 502 });

async function open(url: string) {
  const assign = vi.fn();
  const { fixture } = await render(Host, {
    providers: [
      {
        provide: DOCUMENT,
        useFactory: () =>
          new Proxy(document, {
            get(target, key) {
              if (key === 'location') return { origin: 'https://outpost.test', assign };
              const value = Reflect.get(target, key, target);
              return typeof value === 'function' ? value.bind(target) : value;
            },
          }),
      },
      provideHttpClient(),
      provideRouter([
        { path: 'login', component: LoginStub },
        { path: 'unavailable', component: UnavailablePage },
        { path: 'logs', canActivate: [authGuard], component: LogsStub },
        { path: 'issues', canActivate: [authGuard], component: IssuesStub },
        {
          path: 'replaced',
          canActivate: [authGuard],
          loadComponent: () => Promise.reject(new Error('chunk is gone')),
        },
        { path: 'admin', canActivate: [adminGuard], component: AdminStub },
      ]),
    ],
  });
  const router = fixture.debugElement.injector.get(Router);
  const location = fixture.debugElement.injector.get(Location);
  location.go(url);
  await router.navigateByUrl(url);
  return { router, location, assign };
}

const tryAgain = () => screen.findByRole('button', { name: 'Try again' });

describe('opening a page while the session check fails', () => {
  it('opens the page when signed in', async () => {
    server.use(http.get(ME, signedIn));
    await open(REQUESTED);

    expect(await screen.findByText('logs page')).toBeInTheDocument();
  });

  it('sends a 401 to sign-in with the requested page', async () => {
    server.use(http.get(ME, signedOut));
    const { router } = await open(REQUESTED);

    expect(await screen.findByText('sign-in page')).toBeInTheDocument();
    expect(router.parseUrl(router.url).queryParams).toEqual({ returnUrl: REQUESTED });
  });

  it.each([
    { name: 'a 500', respond: () => new HttpResponse(null, { status: 500 }) },
    { name: 'a 502', respond: badGateway },
    { name: 'a network failure', respond: () => HttpResponse.error() },
  ])('says Outpost is unavailable on $name and keeps the address', async ({ respond }) => {
    server.use(http.get(ME, respond));
    const { location } = await open(REQUESTED);

    expect(await screen.findByText('Outpost isn’t available right now.')).toBeInTheDocument();
    expect(screen.queryByText('sign-in page')).not.toBeInTheDocument();
    expect(location.path()).toBe(REQUESTED);
  });

  it('says so for an admin page too', async () => {
    server.use(http.get(ME, badGateway));
    const { location } = await open('/admin');

    await userEvent.click(await tryAgain());
    expect(await tryAgain()).toBeEnabled();
    expect(location.path()).toBe('/admin');

    server.use(http.get(ME, signedIn));
    await userEvent.click(await tryAgain());
    expect(await screen.findByText('admin page')).toBeInTheDocument();
  });

  it('opens the requested page once the check succeeds', async () => {
    server.use(http.get(ME, badGateway));
    const { location, assign } = await open(REQUESTED);

    const check = held();
    server.use(http.get(ME, () => check.answer(signedIn)));
    await userEvent.click(await tryAgain());
    await check.requested;
    expect(await screen.findByRole('button', { name: 'Trying again…' })).toBeDisabled();

    check.release();
    expect(await screen.findByText('logs page')).toBeInTheDocument();
    expect(location.path()).toBe(REQUESTED);
    expect(assign).not.toHaveBeenCalled();
  });

  it('can be retried again after another failure', async () => {
    server.use(http.get(ME, badGateway));
    await open(REQUESTED);

    const check = held();
    server.use(http.get(ME, () => check.answer(badGateway)));
    await userEvent.click(await tryAgain());
    await check.requested;
    check.release();

    expect(await tryAgain()).toBeEnabled();
  });

  it('loads the page in full when an upgrade replaced its chunk', async () => {
    server.use(http.get(ME, badGateway));
    const { assign } = await open('/replaced?tab=1');

    server.use(http.get(ME, signedIn));
    await userEvent.click(await tryAgain());

    await waitFor(() =>
      expect(assign).toHaveBeenCalledExactlyOnceWith('https://outpost.test/replaced?tab=1'),
    );
  });

  it('goes to sign-in when the retry finds the session gone', async () => {
    server.use(http.get(ME, badGateway));
    await open(REQUESTED);

    server.use(http.get(ME, signedOut));
    await userEvent.click(await tryAgain());

    expect(await screen.findByText('sign-in page')).toBeInTheDocument();
  });

  it('opens Issues when no page was requested', async () => {
    server.use(http.get(ME, signedIn));
    await open('/unavailable');

    await userEvent.click(await tryAgain());

    expect(await screen.findByText('issues page')).toBeInTheDocument();
  });
});
