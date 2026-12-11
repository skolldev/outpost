import { provideHttpClient } from '@angular/common/http';
import { Component } from '@angular/core';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { render, screen, waitFor } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw/http';

import { server } from '../../../mocks/node';
import { Feedback } from '../../core/feedback';
import { Session } from '../../core/session';
import { ResetPasswordPage } from './reset-password';

const BASE = '*/api/internal';

@Component({ template: 'issues page' })
class IssuesStub {}

let feedback: { success: ReturnType<typeof vi.fn>; error: ReturnType<typeof vi.fn> };

async function renderReset(secret = 's3cret') {
  feedback = { success: vi.fn(), error: vi.fn() };
  return render(ResetPasswordPage, {
    providers: [
      provideHttpClient(),
      provideRouter([{ path: 'issues', component: IssuesStub }]),
      { provide: Feedback, useValue: feedback },
      {
        provide: ActivatedRoute,
        useValue: { snapshot: { paramMap: convertToParamMap({ secret }) } },
      },
    ],
  });
}

function validReset() {
  return http.post(`${BASE}/auth/reset`, async ({ request }) => {
    const { secret } = (await request.json()) as { secret: string };
    return secret === 's3cret'
      ? HttpResponse.json({ email: 'bob@example.com' })
      : HttpResponse.json(
          { detail: 'This password reset link is no longer valid.' },
          { status: 404 },
        );
  });
}

describe('ResetPasswordPage', () => {
  it('names the account whose password it resets', async () => {
    server.use(validReset());
    await renderReset();

    expect(await screen.findByText(/new password for bob@example\.com/i)).toBeInTheDocument();
  });

  it('sets the password, signs in and opens the app', async () => {
    let body: unknown = null;
    server.use(
      validReset(),
      http.post(`${BASE}/auth/reset/redeem`, async ({ request }) => {
        body = await request.json();
        return HttpResponse.json({ email: 'bob@example.com', role: 'member' });
      }),
    );
    const { fixture } = await renderReset();
    const user = userEvent.setup();

    await user.type(await screen.findByLabelText('New password'), 'password123');
    await user.click(screen.getByRole('button', { name: 'Set password' }));

    await waitFor(() => expect(body).toEqual({ secret: 's3cret', password: 'password123' }));
    const session = fixture.debugElement.injector.get(Session);
    await waitFor(() =>
      expect(session.user()).toEqual({ email: 'bob@example.com', role: 'member' }),
    );
  });

  it('shows only the generic message for a link that is no longer valid', async () => {
    server.use(validReset());
    await renderReset('used-or-expired');

    expect(
      await screen.findByText('This password reset link is no longer valid.'),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText('New password')).not.toBeInTheDocument();
  });

  it('does not call a link invalid when the server fails to check it', async () => {
    server.use(http.post(`${BASE}/auth/reset`, () => new HttpResponse(null, { status: 500 })));
    await renderReset();

    expect(
      await screen.findByText('Could not check this link. Try again in a moment.'),
    ).toBeInTheDocument();
  });

  it('keeps Set password disabled until the password is long enough', async () => {
    server.use(validReset());
    await renderReset();
    const user = userEvent.setup();

    await user.type(await screen.findByLabelText('New password'), 'short');

    expect(screen.getByRole('button', { name: 'Set password' })).toBeDisabled();
  });
});
