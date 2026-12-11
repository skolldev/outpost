import { provideHttpClient } from '@angular/common/http';
import { signal } from '@angular/core';
import { render, screen, waitFor, within } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw/http';

import { held } from '../../../../mocks/deferred';
import { server } from '../../../../mocks/node';
import { Feedback } from '../../../core/feedback';
import { AppUser, Invitation } from '../../../core/models';
import { Session } from '../../../core/session';
import { OutpostUsersSettings } from './outpost-users';

const BASE = '*/api/internal';

const USER: AppUser = {
  id: 5,
  email: 'member@example.com',
  role: 'member',
  created_at: '2026-01-01T00:00:00Z',
  password_reset_at: null,
  password_reset_by: null,
  password_reset_expires_at: null,
};

const SELF: AppUser = { ...USER, id: 1, email: 'admin@example.com', role: 'admin' };

const INVITATION: Invitation = {
  id: 9,
  role: 'admin',
  note: 'for Sam',
  created_at: '2026-12-01T00:00:00Z',
  expires_at: '2026-12-08T00:00:00Z',
};

let feedback: { success: ReturnType<typeof vi.fn>; error: ReturnType<typeof vi.fn> };

function renderUsers() {
  feedback = { success: vi.fn(), error: vi.fn() };
  return render(OutpostUsersSettings, {
    providers: [
      provideHttpClient(),
      { provide: Feedback, useValue: feedback },
      {
        provide: Session,
        useValue: { user: signal({ email: 'admin@example.com', role: 'admin' }) },
      },
    ],
  });
}

describe('OutpostUsersSettings', () => {
  beforeEach(() => {
    server.use(http.get(`${BASE}/invitations`, () => HttpResponse.json([])));
  });

  it('lists existing users', async () => {
    server.use(http.get(`${BASE}/users`, () => HttpResponse.json([USER])));
    await renderUsers();

    expect(await screen.findByText('member@example.com')).toBeInTheDocument();
  });

  async function openInvite(user: ReturnType<typeof userEvent.setup>) {
    await user.click(await screen.findByRole('button', { name: 'Invite user' }));
    await screen.findByRole('dialog');
  }

  async function selectRole(user: ReturnType<typeof userEvent.setup>, name: string) {
    await user.click(screen.getByRole('combobox'));
    await user.click(await screen.findByRole('option', { name }));
  }

  it('creates an invitation and shows its link once', async () => {
    let created: { role: string; note: string | null } | null = null;
    server.use(
      http.get(`${BASE}/users`, () => HttpResponse.json([USER])),
      http.get(`${BASE}/invitations`, () => HttpResponse.json([])),
      http.post(`${BASE}/invitations`, async ({ request }) => {
        created = (await request.json()) as typeof created;
        return HttpResponse.json(
          { ...INVITATION, url: 'https://outpost.example/invite/s3cret' },
          { status: 201 },
        );
      }),
    );
    await renderUsers();
    const user = userEvent.setup();
    await openInvite(user);

    await selectRole(user, 'admin');
    await user.type(screen.getByLabelText('Note (optional)'), 'for Sam');
    await user.click(screen.getByRole('button', { name: 'Create invitation' }));

    expect(await screen.findByText('https://outpost.example/invite/s3cret')).toBeInTheDocument();
    expect(screen.getByText(/shown only once/)).toBeInTheDocument();
    expect(created).toEqual({ role: 'admin', note: 'for Sam' });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('lists pending invitations and revokes one', async () => {
    let invitations = [INVITATION];
    let revoked: string | null = null;
    server.use(
      http.get(`${BASE}/users`, () => HttpResponse.json([USER])),
      http.get(`${BASE}/invitations`, () => HttpResponse.json(invitations)),
      http.delete(`${BASE}/invitations/:id`, ({ params }) => {
        revoked = params['id'] as string;
        invitations = [];
        return new HttpResponse(null, { status: 204 });
      }),
    );
    await renderUsers();
    const user = userEvent.setup();
    const pending = await screen.findByRole('table', { name: 'Pending invitations' });

    expect(within(pending).getByText('for Sam')).toBeInTheDocument();
    expect(within(pending).getByText('admin')).toBeInTheDocument();

    await user.click(within(pending).getByRole('button', { name: 'Revoke' }));

    await waitFor(() => expect(revoked).toBe('9'));
    await waitFor(() =>
      expect(screen.queryByRole('table', { name: 'Pending invitations' })).not.toBeInTheDocument(),
    );
    expect(feedback.success).toHaveBeenCalledWith('Invitation revoked.');
  });

  it('hides the link of an invitation once it is revoked', async () => {
    let invitations: Invitation[] = [];
    server.use(
      http.get(`${BASE}/users`, () => HttpResponse.json([USER])),
      http.get(`${BASE}/invitations`, () => HttpResponse.json(invitations)),
      http.post(`${BASE}/invitations`, () => {
        invitations = [INVITATION];
        return HttpResponse.json(
          { ...INVITATION, url: 'https://outpost.example/invite/s3cret' },
          { status: 201 },
        );
      }),
      http.delete(`${BASE}/invitations/:id`, () => {
        invitations = [];
        return new HttpResponse(null, { status: 204 });
      }),
    );
    await renderUsers();
    const user = userEvent.setup();
    await openInvite(user);
    await selectRole(user, 'admin');
    await user.click(screen.getByRole('button', { name: 'Create invitation' }));
    expect(await screen.findByText('https://outpost.example/invite/s3cret')).toBeInTheDocument();

    const pending = await screen.findByRole('table', { name: 'Pending invitations' });
    await user.click(within(pending).getByRole('button', { name: 'Revoke' }));

    await waitFor(() =>
      expect(screen.queryByText('https://outpost.example/invite/s3cret')).not.toBeInTheDocument(),
    );
  });

  it('keeps Create invitation disabled until a role is chosen', async () => {
    server.use(http.get(`${BASE}/users`, () => HttpResponse.json([USER])));
    await renderUsers();
    const user = userEvent.setup();
    await openInvite(user);

    const submit = screen.getByRole('button', { name: 'Create invitation' });
    expect(submit).toBeDisabled();

    await selectRole(user, 'member');
    expect(submit).toBeEnabled();
  });

  it('surfaces an error when creating an invitation fails', async () => {
    server.use(
      http.get(`${BASE}/users`, () => HttpResponse.json([USER])),
      http.post(`${BASE}/invitations`, () => new HttpResponse(null, { status: 400 })),
    );
    await renderUsers();
    const user = userEvent.setup();
    await openInvite(user);

    await selectRole(user, 'member');
    await user.click(screen.getByRole('button', { name: 'Create invitation' }));

    await waitFor(() =>
      expect(feedback.error).toHaveBeenCalledWith('Could not create invitation.'),
    );
  });

  it('deletes a user behind a two-step confirm and reloads the list', async () => {
    let users = [USER];
    let deleted: string | null = null;
    server.use(
      http.get(`${BASE}/users`, () => HttpResponse.json(users)),
      http.delete(`${BASE}/users/:id`, ({ params }) => {
        deleted = params['id'] as string;
        users = [];
        return new HttpResponse(null, { status: 204 });
      }),
    );
    await renderUsers();
    const user = userEvent.setup();
    const table = () => within(screen.getByRole('table', { name: 'Outpost users' }));

    await user.click(await table().findByRole('button', { name: 'Delete' }));
    expect(deleted).toBeNull();

    await user.click(table().getByRole('button', { name: 'Confirm' }));

    await waitFor(() => expect(deleted).toBe('5'));
    await waitFor(() => expect(table().queryByText('member@example.com')).not.toBeInTheDocument());
    expect(feedback.success).toHaveBeenCalledWith('User deleted.');
  });

  it('cancels the delete confirm without sending a request', async () => {
    let deleted = false;
    server.use(
      http.get(`${BASE}/users`, () => HttpResponse.json([USER])),
      http.delete(`${BASE}/users/:id`, () => {
        deleted = true;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    await renderUsers();
    const user = userEvent.setup();
    const table = () => within(screen.getByRole('table', { name: 'Outpost users' }));

    await user.click(await table().findByRole('button', { name: 'Delete' }));
    await user.click(table().getByRole('button', { name: 'Cancel' }));

    expect(deleted).toBe(false);
    expect(table().getByRole('button', { name: 'Delete' })).toBeInTheDocument();
  });

  it('reports the reason a delete was refused', async () => {
    server.use(
      http.get(`${BASE}/users`, () => HttpResponse.json([USER])),
      http.delete(`${BASE}/users/:id`, () =>
        HttpResponse.json({ detail: 'You cannot delete your own account.' }, { status: 409 }),
      ),
    );
    await renderUsers();
    const user = userEvent.setup();
    const table = () => within(screen.getByRole('table', { name: 'Outpost users' }));

    await user.click(await table().findByRole('button', { name: 'Delete' }));
    await user.click(table().getByRole('button', { name: 'Confirm' }));

    await waitFor(() =>
      expect(feedback.error).toHaveBeenCalledWith('You cannot delete your own account.'),
    );
    expect(
      within(screen.getByRole('table', { name: 'Outpost users' })).getByText('member@example.com'),
    ).toBeInTheDocument();
  });
  it('mints a password reset for another user and shows its link once', async () => {
    let users = [SELF, USER];
    let mintedFor: string | null = null;
    server.use(
      http.get(`${BASE}/users`, () => HttpResponse.json(users)),
      http.post(`${BASE}/users/:id/password-reset`, ({ params }) => {
        mintedFor = params['id'] as string;
        users = [SELF, { ...USER, password_reset_expires_at: '2026-12-02T00:00:00Z' }];
        return HttpResponse.json(
          { expires_at: '2026-12-02T00:00:00Z', url: 'https://outpost.example/reset/s3cret' },
          { status: 201 },
        );
      }),
    );
    await renderUsers();
    const user = userEvent.setup();
    const table = within(await screen.findByRole('table', { name: 'Outpost users' }));
    await table.findByText('member@example.com');

    expect(table.getAllByRole('button', { name: 'Reset password' })).toHaveLength(1);
    await user.click(table.getByRole('button', { name: 'Reset password' }));

    expect(await screen.findByText('https://outpost.example/reset/s3cret')).toBeInTheDocument();
    expect(screen.getByText(/member@example\.com.*shown only once.*24 hours/)).toBeInTheDocument();
    expect(mintedFor).toBe('5');
    expect(await table.findByText(/Reset link expires/)).toBeInTheDocument();
  });

  it('revokes an outstanding password reset', async () => {
    let users: AppUser[] = [{ ...USER, password_reset_expires_at: '2026-12-02T00:00:00Z' }];
    let revoked: string | null = null;
    server.use(
      http.get(`${BASE}/users`, () => HttpResponse.json(users)),
      http.delete(`${BASE}/users/:id/password-reset`, ({ params }) => {
        revoked = params['id'] as string;
        users = [USER];
        return new HttpResponse(null, { status: 204 });
      }),
    );
    await renderUsers();
    const user = userEvent.setup();
    const table = within(await screen.findByRole('table', { name: 'Outpost users' }));

    await user.click(await table.findByRole('button', { name: 'Revoke reset' }));

    await waitFor(() => expect(revoked).toBe('5'));
    await waitFor(() => expect(table.queryByText(/Reset link expires/)).not.toBeInTheDocument());
    expect(feedback.success).toHaveBeenCalledWith('Password reset revoked.');
  });

  it('shows who last reset a password', async () => {
    server.use(
      http.get(`${BASE}/users`, () =>
        HttpResponse.json([
          {
            ...USER,
            password_reset_at: '2026-12-01T10:00:00Z',
            password_reset_by: 'admin@example.com',
          },
        ]),
      ),
    );
    await renderUsers();
    const table = within(await screen.findByRole('table', { name: 'Outpost users' }));

    expect(await table.findByText(/Password reset by admin@example\.com on/)).toBeInTheDocument();
  });

  it('still opens Invite user after the users and invitations fail to load', async () => {
    const users = held();
    const invitations = held();
    users.release();
    invitations.release();
    server.use(
      http.get(`${BASE}/users`, () => users.answer(() => new HttpResponse(null, { status: 500 }))),
      http.get(`${BASE}/invitations`, () =>
        invitations.answer(() => new HttpResponse(null, { status: 500 })),
      ),
    );
    await renderUsers();
    const user = userEvent.setup();
    await users.answered;
    await invitations.answered;

    expect(screen.queryByText('member@example.com')).not.toBeInTheDocument();
    expect(screen.queryByRole('table', { name: 'Pending invitations' })).not.toBeInTheDocument();
    await openInvite(user);
  });
});
