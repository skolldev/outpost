import { provideHttpClient } from '@angular/common/http';
import { Component } from '@angular/core';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { render, screen, waitFor } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw/http';

import { server } from '../../../mocks/node';
import { Feedback } from '../../core/feedback';
import { Session } from '../../core/session';
import { InvitePage } from './invite';

const BASE = '*/api/internal';

@Component({ template: 'issues page' })
class IssuesStub {}

let feedback: { success: ReturnType<typeof vi.fn>; error: ReturnType<typeof vi.fn> };

async function renderInvite(secret = 's3cret') {
  feedback = { success: vi.fn(), error: vi.fn() };
  return render(InvitePage, {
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

function validInvitation(role: 'admin' | 'member') {
  return http.post(`${BASE}/auth/invitation`, async ({ request }) => {
    const { secret } = (await request.json()) as { secret: string };
    return secret === 's3cret'
      ? HttpResponse.json({ role })
      : HttpResponse.json({ detail: 'This invitation is no longer valid.' }, { status: 404 });
  });
}

describe('InvitePage', () => {
  it('names the role the invitation grants', async () => {
    server.use(validInvitation('member'));
    await renderInvite();

    expect(await screen.findByText(/invited to Outpost as a member/i)).toBeInTheDocument();
  });

  it('creates the account, signs it in and opens the app', async () => {
    let body: unknown = null;
    server.use(
      validInvitation('admin'),
      http.post(`${BASE}/auth/invitation/redeem`, async ({ request }) => {
        body = await request.json();
        return HttpResponse.json({ email: 'new@example.com', role: 'admin' });
      }),
    );
    const { fixture } = await renderInvite();
    const user = userEvent.setup();

    await user.type(await screen.findByLabelText('Email'), 'new@example.com');
    await user.type(screen.getByLabelText('Password'), 'password123');
    await user.click(screen.getByRole('button', { name: 'Create account' }));

    await waitFor(() =>
      expect(body).toEqual({ secret: 's3cret', email: 'new@example.com', password: 'password123' }),
    );
    const session = fixture.debugElement.injector.get(Session);
    await waitFor(() =>
      expect(session.user()).toEqual({ email: 'new@example.com', role: 'admin' }),
    );
  });

  it('shows only the generic message for a link that is no longer valid', async () => {
    server.use(validInvitation('member'));
    await renderInvite('used-or-expired');

    expect(await screen.findByText('This invitation is no longer valid.')).toBeInTheDocument();
    expect(screen.queryByLabelText('Email')).not.toBeInTheDocument();
  });

  it('does not call a link invalid when the server fails to check it', async () => {
    server.use(http.post(`${BASE}/auth/invitation`, () => new HttpResponse(null, { status: 500 })));
    await renderInvite();

    expect(
      await screen.findByText('Could not check this invitation. Try again in a moment.'),
    ).toBeInTheDocument();
    expect(screen.queryByText('This invitation is no longer valid.')).not.toBeInTheDocument();
  });

  it('reports an email that already has an account', async () => {
    server.use(
      validInvitation('member'),
      http.post(`${BASE}/auth/invitation/redeem`, () =>
        HttpResponse.json({ detail: 'email already registered' }, { status: 409 }),
      ),
    );
    await renderInvite();
    const user = userEvent.setup();

    await user.type(await screen.findByLabelText('Email'), 'taken@example.com');
    await user.type(screen.getByLabelText('Password'), 'password123');
    await user.click(screen.getByRole('button', { name: 'Create account' }));

    await waitFor(() =>
      expect(feedback.error).toHaveBeenCalledWith(
        'That email already has an account. Sign in instead, or use another email.',
      ),
    );
  });

  it('keeps Create account disabled until the password is long enough', async () => {
    server.use(validInvitation('member'));
    await renderInvite();
    const user = userEvent.setup();

    await user.type(await screen.findByLabelText('Email'), 'new@example.com');
    await user.type(screen.getByLabelText('Password'), 'short');

    expect(screen.getByRole('button', { name: 'Create account' })).toBeDisabled();
  });
});
