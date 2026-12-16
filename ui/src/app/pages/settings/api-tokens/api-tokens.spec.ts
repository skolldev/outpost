import { provideHttpClient } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { Params, Router, provideRouter } from '@angular/router';
import { render, screen, waitFor, within } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw/http';

import { ApiTokensSettings } from './api-tokens';
import { held } from '../../../../mocks/deferred';
import { startAt } from '../../../../mocks/initial-route';
import { server } from '../../../../mocks/node';
import { Feedback } from '../../../core/feedback';
import { Session } from '../../../core/session';
import { ApiToken } from '../../../core/models';

const BASE = '*/api/internal';

const INSTALLATION_TOKEN: ApiToken = {
  id: 7,
  name: 'ci-shop',
  scopes: ['artifacts:write'],
  created_at: '2026-01-01T00:00:00Z',
  owner_user_id: null,
  owner_email: null,
  expires_at: null,
  last_used_at: null,
};

const PERSONAL_TOKEN: ApiToken = {
  id: 8,
  name: 'my-agent',
  scopes: ['telemetry:read'],
  created_at: '2026-01-02T00:00:00Z',
  owner_user_id: 3,
  owner_email: 'dev@example.com',
  expires_at: null,
  last_used_at: null,
};

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

function iso(offsetMs: number): string {
  return new Date(Date.now() + offsetMs).toISOString();
}

let feedback: { success: ReturnType<typeof vi.fn>; error: ReturnType<typeof vi.fn> };

function renderTokens(role: 'admin' | 'member' = 'admin', queryParams: Params = {}) {
  feedback = { success: vi.fn(), error: vi.fn() };
  return render(ApiTokensSettings, {
    providers: [
      provideHttpClient(),
      provideRouter([]),
      { provide: Feedback, useValue: feedback },
      { provide: Session, useValue: { isAdmin: () => role === 'admin' } },
    ],
    ...startAt(queryParams, [{ path: '', children: [] }]),
  });
}

async function openNewToken(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await user.click(await screen.findByRole('button', { name: 'New token' }));
  await screen.findByRole('dialog');
}

async function pickOption(
  user: ReturnType<typeof userEvent.setup>,
  comboboxName: string,
  optionName: string,
): Promise<void> {
  await user.click(await screen.findByRole('combobox', { name: comboboxName }));
  await user.click(await screen.findByRole('option', { name: optionName }));
}

function captureCreate(
  created: Partial<ApiToken> & { onCreated?: (token: ApiToken) => void } = {},
): { body?: Record<string, unknown> } {
  const { onCreated, ...overrides } = created;
  const captured: { body?: Record<string, unknown> } = {};
  server.use(
    http.post(`${BASE}/tokens`, async ({ request }) => {
      captured.body = (await request.json()) as Record<string, unknown>;
      const token: ApiToken = {
        ...PERSONAL_TOKEN,
        name: captured.body['name'] as string,
        scopes: captured.body['scopes'] as ApiToken['scopes'],
        token: 'secret-xyz',
        ...overrides,
      };
      onCreated?.(token);
      return HttpResponse.json(token);
    }),
  );
  return captured;
}

describe('ApiTokensSettings', () => {
  it('distinguishes personal tokens from installation tokens in the list', async () => {
    server.use(
      http.get(`${BASE}/tokens`, () => HttpResponse.json([INSTALLATION_TOKEN, PERSONAL_TOKEN])),
    );
    await renderTokens();

    const table = within(await screen.findByRole('table'));
    const personalRow = (await table.findByText('my-agent')).closest('tr')!;
    expect(within(personalRow).getByText('Personal')).toBeInTheDocument();
    expect(within(personalRow).getByText('dev@example.com')).toBeInTheDocument();

    const installationRow = table.getByText('ci-shop').closest('tr')!;
    expect(within(installationRow).getByText('Installation')).toBeInTheDocument();
  });

  it('shows when each token was last used', async () => {
    const threeDaysAgo = new Date(Date.now() - 3 * DAY - HOUR).toISOString();
    server.use(
      http.get(`${BASE}/tokens`, () =>
        HttpResponse.json([
          { ...PERSONAL_TOKEN, last_used_at: threeDaysAgo },
          { ...INSTALLATION_TOKEN, last_used_at: null },
        ]),
      ),
    );
    await renderTokens();

    const table = within(await screen.findByRole('table'));
    const usedRow = (await table.findByText('my-agent')).closest('tr')!;
    expect(within(usedRow).getByText('3d ago')).toBeInTheDocument();
    const unusedRow = table.getByText('ci-shop').closest('tr')!;
    expect(within(unusedRow).getByText('Never used')).toBeInTheDocument();
  });

  it('marks expired tokens and tokens about to expire', async () => {
    server.use(
      http.get(`${BASE}/tokens`, () =>
        HttpResponse.json([
          { ...PERSONAL_TOKEN, id: 1, name: 'lapsed', expires_at: iso(-HOUR) },
          { ...PERSONAL_TOKEN, id: 2, name: 'soon', expires_at: iso(2 * DAY + HOUR) },
          { ...PERSONAL_TOKEN, id: 3, name: 'later', expires_at: iso(30 * DAY) },
          { ...PERSONAL_TOKEN, id: 5, name: 'week', expires_at: iso(7 * DAY + HOUR) },
          { ...PERSONAL_TOKEN, id: 6, name: 'hours', expires_at: iso(HOUR) },
          { ...PERSONAL_TOKEN, id: 9, name: 'tomorrow', expires_at: iso(DAY + HOUR) },
          { ...INSTALLATION_TOKEN, id: 4, name: 'forever', expires_at: null },
        ]),
      ),
    );
    await renderTokens();

    const table = within(await screen.findByRole('table'));
    const row = (name: string) => within(table.getByText(name).closest('tr')!);
    await table.findByText('lapsed');
    expect(row('lapsed').getByText('Expired')).toBeInTheDocument();
    expect(row('soon').getByText('Expires in 2 days')).toBeInTheDocument();
    expect(row('later').queryByText(/Expire/)).not.toBeInTheDocument();
    expect(row('week').queryByText(/Expire/)).not.toBeInTheDocument();
    expect(row('hours').getByText('Expires in under a day')).toBeInTheDocument();
    expect(row('tomorrow').getByText('Expires in 1 day')).toBeInTheDocument();
    expect(row('forever').getByText('Never')).toBeInTheDocument();
  });

  it('creates a personal telemetry:read token and reveals the secret once', async () => {
    const tokens: ApiToken[] = [];
    server.use(http.get(`${BASE}/tokens`, () => HttpResponse.json(tokens)));
    const captured = captureCreate({
      name: 'ci-new',
      mcp_url: 'https://outpost.example.test/o/mcp',
      onCreated: (created) => tokens.push(created),
    });
    await renderTokens();
    const user = userEvent.setup();
    await openNewToken(user);

    await user.type(screen.getByLabelText('Name'), 'ci-new');
    await user.click(screen.getByRole('button', { name: 'Create token' }));

    expect(await screen.findByText('secret-xyz')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(captured.body).toEqual({
      name: 'ci-new',
      scopes: ['telemetry:read'],
      personal: true,
      expires_in_days: 90,
    });
    await waitFor(() =>
      expect(within(screen.getByRole('table')).getByText('ci-new')).toBeInTheDocument(),
    );
  });

  it('renders a paste-ready MCP client configuration built from the returned URL', async () => {
    server.use(http.get(`${BASE}/tokens`, () => HttpResponse.json([])));
    captureCreate({ mcp_url: 'https://outpost.example.test/o/mcp' });
    await renderTokens();
    const user = userEvent.setup();
    await openNewToken(user);

    await user.type(screen.getByLabelText('Name'), 'agent');
    await user.click(screen.getByRole('button', { name: 'Create token' }));

    const config = await screen.findByText(/mcpServers/, { selector: 'pre' });
    expect(config).toHaveTextContent('https://outpost.example.test/o/mcp');
    expect(config).toHaveTextContent('Bearer secret-xyz');
  });

  it('lets an admin mint an installation token carrying artifacts:write', async () => {
    server.use(http.get(`${BASE}/tokens`, () => HttpResponse.json([])));
    const captured = captureCreate({ owner_user_id: null, owner_email: null });
    await renderTokens();
    const user = userEvent.setup();
    await openNewToken(user);

    await user.type(screen.getByLabelText('Name'), 'ci');
    await user.click(screen.getByLabelText(/telemetry:read/));
    await user.click(screen.getByLabelText(/artifacts:write/));
    await pickOption(user, 'Owner', 'Installation');
    await user.click(screen.getByRole('button', { name: 'Create token' }));

    await waitFor(() =>
      expect(captured.body).toEqual({
        name: 'ci',
        scopes: ['artifacts:write'],
        personal: false,
        expires_in_days: null,
      }),
    );
    expect(await screen.findByText(/sentry-cli/, { selector: 'pre' })).toBeInTheDocument();
    expect(screen.queryByText(/mcpServers/, { selector: 'pre' })).not.toBeInTheDocument();
  });

  it('creates a token that expires after the chosen preset', async () => {
    server.use(http.get(`${BASE}/tokens`, () => HttpResponse.json([])));
    const captured = captureCreate();
    await renderTokens('member');
    const user = userEvent.setup();
    await openNewToken(user);

    await user.type(screen.getByLabelText('Name'), 'agent');
    await pickOption(user, 'Expires', '30 days');
    await user.click(screen.getByRole('button', { name: 'Create token' }));

    await waitFor(() => expect(captured.body?.['expires_in_days']).toBe(30));
  });

  it.each([
    ['7 days', 7],
    ['90 days', 90],
    ['1 year', 365],
    ['Never', null],
  ])('sends the %s preset as expires_in_days %s', async (label, days) => {
    server.use(http.get(`${BASE}/tokens`, () => HttpResponse.json([])));
    const captured = captureCreate();
    await renderTokens();
    const user = userEvent.setup();
    await openNewToken(user);

    await user.type(screen.getByLabelText('Name'), 'agent');
    await pickOption(user, 'Expires', label);
    await user.click(screen.getByRole('button', { name: 'Create token' }));

    await waitFor(() => expect(captured.body).toHaveProperty('expires_in_days', days));
  });

  it('shows the chosen expiry and owner in their selects', async () => {
    server.use(http.get(`${BASE}/tokens`, () => HttpResponse.json([])));
    await renderTokens();
    const user = userEvent.setup();
    await openNewToken(user);
    const expires = screen.getByRole('combobox', { name: 'Expires' });
    const owner = screen.getByRole('combobox', { name: 'Owner' });

    expect(expires).toHaveTextContent('90 days');
    expect(owner).toHaveTextContent('Personal');

    await pickOption(user, 'Owner', 'Installation');

    expect(owner).toHaveTextContent('Installation');
    expect(expires).toHaveTextContent('Never');
  });

  it("switching the owner resets the expiry to that kind of token's default", async () => {
    server.use(http.get(`${BASE}/tokens`, () => HttpResponse.json([])));
    const captured = captureCreate();
    await renderTokens();
    const user = userEvent.setup();
    await openNewToken(user);

    await user.type(screen.getByLabelText('Name'), 'agent');
    await pickOption(user, 'Expires', '7 days');
    await pickOption(user, 'Owner', 'Installation');
    await pickOption(user, 'Owner', 'Personal');
    await user.click(screen.getByRole('button', { name: 'Create token' }));

    await waitFor(() => expect(captured.body?.['expires_in_days']).toBe(90));
  });

  it('states when the revealed token expires', async () => {
    server.use(http.get(`${BASE}/tokens`, () => HttpResponse.json([])));
    captureCreate({ expires_at: '2027-03-03T12:00:00Z' });
    await renderTokens();
    const user = userEvent.setup();
    await openNewToken(user);

    await user.type(screen.getByLabelText('Name'), 'agent');
    await user.click(screen.getByRole('button', { name: 'Create token' }));

    expect(await screen.findByText(/Expires on Mar \d, 2027/)).toBeInTheDocument();
  });

  it('states that a revealed token without an expiry never expires', async () => {
    server.use(http.get(`${BASE}/tokens`, () => HttpResponse.json([])));
    captureCreate({ expires_at: null });
    await renderTokens();
    const user = userEvent.setup();
    await openNewToken(user);

    await user.type(screen.getByLabelText('Name'), 'agent');
    await user.click(screen.getByRole('button', { name: 'Create token' }));

    expect(await screen.findByText(/Never expires/)).toBeInTheDocument();
  });

  it('offers a member only the scopes they may grant, and no ownership choice', async () => {
    server.use(http.get(`${BASE}/tokens`, () => HttpResponse.json([])));
    await renderTokens('member');
    await openNewToken(userEvent.setup());

    expect(await screen.findByLabelText(/telemetry:read/)).toBeInTheDocument();
    expect(screen.getByLabelText(/issues:write/)).not.toBeChecked();
    expect(screen.queryByLabelText(/artifacts:write/)).not.toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Owner' })).not.toBeInTheDocument();
  });

  it('says what each scope is for', async () => {
    server.use(http.get(`${BASE}/tokens`, () => HttpResponse.json([])));
    await renderTokens();
    await openNewToken(userEvent.setup());

    expect(screen.getByLabelText(/telemetry:read/)).toHaveAccessibleName(
      /Read telemetry from agents and the Outpost TUI\./,
    );
    expect(screen.getByLabelText(/issues:write/)).toHaveAccessibleName(
      /Resolve and mute Issues from the Outpost TUI\./,
    );
    expect(screen.getByLabelText(/artifacts:write/)).toHaveAccessibleName(
      /Upload source maps from CI with sentry-cli\./,
    );
  });

  it('disables the create button until a name is entered', async () => {
    server.use(http.get(`${BASE}/tokens`, () => HttpResponse.json([])));
    await renderTokens();
    const user = userEvent.setup();
    await openNewToken(user);

    expect(screen.getByRole('button', { name: 'Create token' })).toBeDisabled();

    await user.type(screen.getByLabelText('Name'), 'ci-new');

    expect(screen.getByRole('button', { name: 'Create token' })).toBeEnabled();
  });

  it('disables the create button when every scope is cleared', async () => {
    server.use(http.get(`${BASE}/tokens`, () => HttpResponse.json([])));
    await renderTokens();
    const user = userEvent.setup();
    await openNewToken(user);

    await user.type(screen.getByLabelText('Name'), 'ci-new');
    await user.click(screen.getByLabelText(/telemetry:read/));

    expect(screen.getByRole('button', { name: 'Create token' })).toBeDisabled();
    expect(await screen.findByText('Select at least one scope.')).toBeInTheDocument();
  });

  it('shows an inline error when the name is left blank', async () => {
    server.use(http.get(`${BASE}/tokens`, () => HttpResponse.json([])));
    await renderTokens();
    const user = userEvent.setup();
    await openNewToken(user);

    await user.click(screen.getByLabelText('Name'));
    await user.tab();

    expect(await screen.findByText('Token name is required.')).toBeInTheDocument();
  });

  it('reports a create failure through the Feedback toast', async () => {
    server.use(
      http.get(`${BASE}/tokens`, () => HttpResponse.json([])),
      http.post(`${BASE}/tokens`, () => new HttpResponse(null, { status: 500 })),
    );
    await renderTokens();
    const user = userEvent.setup();
    await openNewToken(user);

    await user.type(screen.getByLabelText('Name'), 'ci-new');
    await user.click(screen.getByRole('button', { name: 'Create token' }));

    await waitFor(() => expect(feedback.error).toHaveBeenCalledWith('Could not create token.'));
  });

  it('closes the dialog on Cancel and reopens it with the defaults', async () => {
    server.use(http.get(`${BASE}/tokens`, () => HttpResponse.json([])));
    await renderTokens();
    const user = userEvent.setup();
    await openNewToken(user);

    await user.type(screen.getByLabelText('Name'), 'half typed');
    await user.click(screen.getByLabelText(/artifacts:write/));
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    await openNewToken(user);
    expect(screen.getByLabelText('Name')).toHaveValue('');
    expect(screen.getByLabelText(/artifacts:write/)).not.toBeChecked();
  });

  it('still opens New token after the token list fails to load', async () => {
    const failed = held();
    failed.release();
    server.use(
      http.get(`${BASE}/tokens`, () =>
        failed.answer(() => new HttpResponse(null, { status: 500 })),
      ),
    );
    await renderTokens();
    const user = userEvent.setup();
    await failed.answered;

    expect(within(screen.getByRole('table')).getByText('No tokens yet.')).toBeInTheDocument();
    await openNewToken(user);
  });

  describe('the Outpost TUI preset', () => {
    const TUI_TOKEN = {
      name: 'Outpost TUI',
      scopes: ['telemetry:read', 'issues:write'],
      personal: true,
      expires_in_days: 90,
    };

    const preset = () => screen.getByRole('button', { name: 'Outpost TUI' });

    beforeEach(() => {
      server.use(http.get(`${BASE}/tokens`, () => HttpResponse.json([])));
    });

    it.each(['admin', 'member'] as const)('fills in the whole form for a %s', async (role) => {
      const captured = captureCreate();
      await renderTokens(role);
      const user = userEvent.setup();
      await openNewToken(user);
      expect(preset()).toHaveAttribute('aria-pressed', 'false');

      await user.click(preset());

      expect(preset()).toHaveAttribute('aria-pressed', 'true');
      await user.click(screen.getByRole('button', { name: 'Create token' }));
      await waitFor(() => expect(captured.body).toEqual(TUI_TOKEN));
    });

    it('replaces other choices but keeps a name already entered', async () => {
      const captured = captureCreate();
      await renderTokens();
      const user = userEvent.setup();
      await openNewToken(user);
      await user.type(screen.getByLabelText('Name'), 'laptop');
      await user.click(screen.getByLabelText(/telemetry:read/));
      await user.click(screen.getByLabelText(/artifacts:write/));
      await pickOption(user, 'Owner', 'Installation');

      await user.click(preset());
      await user.click(screen.getByRole('button', { name: 'Create token' }));

      await waitFor(() => expect(captured.body).toEqual({ ...TUI_TOKEN, name: 'laptop' }));
    });

    it.each([
      [
        'a Scope is added',
        async (user: ReturnType<typeof userEvent.setup>) =>
          user.click(screen.getByLabelText(/artifacts:write/)),
      ],
      [
        'a Scope is removed',
        async (user: ReturnType<typeof userEvent.setup>) =>
          user.click(screen.getByLabelText(/issues:write/)),
      ],
      [
        'the expiry changes',
        (user: ReturnType<typeof userEvent.setup>) => pickOption(user, 'Expires', '7 days'),
      ],
    ])('is no longer chosen once %s', async (_, change) => {
      await renderTokens();
      const user = userEvent.setup();
      await openNewToken(user);
      await user.click(preset());
      expect(preset()).toHaveAttribute('aria-pressed', 'true');

      await change(user);

      expect(preset()).toHaveAttribute('aria-pressed', 'false');
    });

    it('is not chosen for an Installation Token, whatever its expiry', async () => {
      await renderTokens();
      const user = userEvent.setup();
      await openNewToken(user);
      await user.click(preset());

      await pickOption(user, 'Owner', 'Installation');
      await pickOption(user, 'Expires', '90 days');

      expect(preset()).toHaveAttribute('aria-pressed', 'false');
    });

    it('replaces a name of only spaces', async () => {
      await renderTokens();
      const user = userEvent.setup();
      await openNewToken(user);
      await user.type(screen.getByLabelText('Name'), '  ');

      await user.click(preset());

      expect(screen.getByLabelText('Name')).toHaveValue('Outpost TUI');
    });

    it('leaves no history entry that would open the form again', async () => {
      await renderTokens('member');
      const router = TestBed.inject(Router);
      const navigate = vi.spyOn(router, 'navigate');
      await router.navigateByUrl('/?preset=tui');

      await screen.findByRole('dialog');
      await waitFor(() => expect(router.url).toBe('/'));

      expect(navigate).toHaveBeenCalledWith([], expect.objectContaining({ replaceUrl: true }));
    });

    it('is chosen when the Outpost TUI opens the page, once', async () => {
      const captured = captureCreate();
      await renderTokens('member', { preset: 'tui' });

      await screen.findByRole('dialog');
      expect(preset()).toHaveAttribute('aria-pressed', 'true');
      await waitFor(() => expect(TestBed.inject(Router).url).toBe('/'));
      const user = userEvent.setup();
      await user.click(screen.getByRole('button', { name: 'Create token' }));

      await waitFor(() => expect(captured.body).toEqual(TUI_TOKEN));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    });

    it('does not open the form without a known preset', async () => {
      await renderTokens('member', { preset: 'other' });

      expect(await screen.findByText('No tokens yet.')).toBeInTheDocument();
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  });
});
