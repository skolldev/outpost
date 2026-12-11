import { provideHttpClient } from '@angular/common/http';
import { render, screen, waitFor, within } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw/http';

import { deferred, held } from '../../../../mocks/deferred';
import { server } from '../../../../mocks/node';
import { Feedback } from '../../../core/feedback';
import { Project, UptimeMonitor } from '../../../core/models';
import { UptimeMonitorsSettings } from './uptime-monitors';

const BASE = '*/api/internal';

const PROJECT: Project = {
  id: 1,
  slug: 'shop-frontend',
  name: 'shop-frontend',
  platform: 'javascript-angular',
  created_at: '2026-01-01T00:00:00Z',
};

const MONITOR: UptimeMonitor = {
  id: 3,
  project_id: 1,
  project_slug: 'shop-frontend',
  environment: 'prod',
  url: 'https://shop.example.com/health',
  interval_seconds: 60,
  timeout_seconds: 10,
  consecutive_failures: 0,
  created_at: '2026-01-01T00:00:00Z',
};

async function pickOption(
  user: ReturnType<typeof userEvent.setup>,
  comboboxName: string,
  optionName: string,
): Promise<void> {
  await user.click(await screen.findByRole('combobox', { name: comboboxName }));
  await user.click(await screen.findByRole('option', { name: optionName }));
}

async function openNewMonitor(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await user.click(screen.getByRole('button', { name: 'New monitor' }));
  await screen.findByRole('dialog');
}

let feedback: { success: ReturnType<typeof vi.fn>; error: ReturnType<typeof vi.fn> };

function renderMonitors() {
  feedback = { success: vi.fn(), error: vi.fn() };
  return render(UptimeMonitorsSettings, {
    providers: [provideHttpClient(), { provide: Feedback, useValue: feedback }],
  });
}

describe('UptimeMonitorsSettings', () => {
  it('lists existing monitors', async () => {
    server.use(
      http.get(`${BASE}/projects`, () => HttpResponse.json([PROJECT])),
      http.get(`${BASE}/uptime/monitors`, () => HttpResponse.json([MONITOR])),
    );
    await renderMonitors();

    expect(await screen.findByText('https://shop.example.com/health')).toBeInTheDocument();
  });

  it('loads the environment list when a project is picked', async () => {
    server.use(
      http.get(`${BASE}/projects`, () => HttpResponse.json([PROJECT])),
      http.get(`${BASE}/uptime/monitors`, () => HttpResponse.json([])),
      http.get(`${BASE}/projects/:id/environments`, () => HttpResponse.json(['prod', 'dev'])),
    );
    await renderMonitors();
    const user = userEvent.setup();
    await openNewMonitor(user);

    await pickOption(user, 'Project', 'shop-frontend');

    await user.click(await screen.findByRole('combobox', { name: 'Environment' }));
    expect(await screen.findByRole('option', { name: 'prod' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'dev' })).toBeInTheDocument();
  });

  it("drops the previous project's environments while the next project's load", async () => {
    const OTHER: Project = { ...PROJECT, id: 2, slug: 'shop-backend', name: 'shop-backend' };
    const otherEnvs = deferred();
    server.use(
      http.get(`${BASE}/projects`, () => HttpResponse.json([PROJECT, OTHER])),
      http.get(`${BASE}/uptime/monitors`, () => HttpResponse.json([])),
      http.get(`${BASE}/projects/:id/environments`, async ({ params }) => {
        if (params['id'] === String(OTHER.id)) {
          await otherEnvs.promise;
          return HttpResponse.json(['staging']);
        }
        return HttpResponse.json(['prod', 'dev']);
      }),
    );
    await renderMonitors();
    const user = userEvent.setup();
    await openNewMonitor(user);
    await pickOption(user, 'Project', 'shop-frontend');
    await screen.findByRole('combobox', { name: 'Environment' });

    await pickOption(user, 'Project', 'shop-backend');

    await waitFor(() =>
      expect(screen.queryByRole('combobox', { name: 'Environment' })).not.toBeInTheDocument(),
    );
    expect(screen.getByPlaceholderText('prod')).toBeInTheDocument();

    otherEnvs.resolve();

    await user.click(await screen.findByRole('combobox', { name: 'Environment' }));
    expect(await screen.findByRole('option', { name: 'staging' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'dev' })).not.toBeInTheDocument();
  });

  it('creates a monitor and reloads the list', async () => {
    let created: unknown = null;
    const monitors: UptimeMonitor[] = [];
    server.use(
      http.get(`${BASE}/projects`, () => HttpResponse.json([PROJECT])),
      http.get(`${BASE}/uptime/monitors`, () => HttpResponse.json(monitors)),
      http.get(`${BASE}/projects/:id/environments`, () => HttpResponse.json(['prod'])),
      http.post(`${BASE}/uptime/monitors`, async ({ request }) => {
        created = await request.json();
        monitors.push(MONITOR);
        return HttpResponse.json(MONITOR);
      }),
    );
    await renderMonitors();
    const user = userEvent.setup();
    await openNewMonitor(user);

    await pickOption(user, 'Project', 'shop-frontend');
    await pickOption(user, 'Environment', 'prod');
    await user.type(screen.getByLabelText('URL'), 'https://shop.example.com/health');
    await user.click(screen.getByRole('button', { name: 'Create monitor' }));

    await waitFor(() =>
      expect(
        within(screen.getByRole('table')).getByText('https://shop.example.com/health'),
      ).toBeInTheDocument(),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(created).toMatchObject({
      project_id: 1,
      environment: 'prod',
      url: 'https://shop.example.com/health',
      interval_seconds: 60,
      timeout_seconds: 10,
    });
    expect(feedback.success).toHaveBeenCalledWith('Monitor created.');
  });

  it('keeps the submit disabled until project, environment, and url are valid', async () => {
    server.use(
      http.get(`${BASE}/projects`, () => HttpResponse.json([PROJECT])),
      http.get(`${BASE}/uptime/monitors`, () => HttpResponse.json([])),
      http.get(`${BASE}/projects/:id/environments`, () => HttpResponse.json(['prod'])),
    );
    await renderMonitors();
    const user = userEvent.setup();
    await openNewMonitor(user);

    const submit = screen.getByRole('button', { name: 'Create monitor' });
    expect(submit).toBeDisabled();

    await pickOption(user, 'Project', 'shop-frontend');
    await pickOption(user, 'Environment', 'prod');
    expect(submit).toBeDisabled();

    await user.type(screen.getByLabelText('URL'), 'https://shop.example.com/health');
    expect(submit).toBeEnabled();
  });

  it('shows an inline error for an invalid url', async () => {
    server.use(
      http.get(`${BASE}/projects`, () => HttpResponse.json([PROJECT])),
      http.get(`${BASE}/uptime/monitors`, () => HttpResponse.json([])),
    );
    await renderMonitors();
    const user = userEvent.setup();
    await openNewMonitor(user);

    await user.type(screen.getByLabelText('URL'), 'not-a-url');
    await user.tab();

    expect(await screen.findByText('Enter a valid http(s) URL.')).toBeInTheDocument();
  });

  it('shows an inline error for an out-of-range timeout', async () => {
    server.use(
      http.get(`${BASE}/projects`, () => HttpResponse.json([PROJECT])),
      http.get(`${BASE}/uptime/monitors`, () => HttpResponse.json([])),
    );
    await renderMonitors();
    const user = userEvent.setup();
    await openNewMonitor(user);

    const timeout = screen.getByLabelText('Timeout (s)');
    await user.clear(timeout);
    await user.type(timeout, '99');
    await user.tab();

    expect(await screen.findByText('Must be 1–30 seconds.')).toBeInTheDocument();
  });

  it('surfaces an error when saving fails', async () => {
    server.use(
      http.get(`${BASE}/projects`, () => HttpResponse.json([PROJECT])),
      http.get(`${BASE}/uptime/monitors`, () => HttpResponse.json([])),
      http.get(`${BASE}/projects/:id/environments`, () => HttpResponse.json(['prod'])),
      http.post(`${BASE}/uptime/monitors`, () => new HttpResponse(null, { status: 400 })),
    );
    await renderMonitors();
    const user = userEvent.setup();
    await openNewMonitor(user);

    await pickOption(user, 'Project', 'shop-frontend');
    await pickOption(user, 'Environment', 'prod');
    await user.type(screen.getByLabelText('URL'), 'https://shop.example.com/health');
    await user.click(screen.getByRole('button', { name: 'Create monitor' }));

    await waitFor(() =>
      expect(feedback.error).toHaveBeenCalledWith('Could not save monitor — check the URL.'),
    );
  });

  it('explains why a Test connection failed', async () => {
    server.use(
      http.get(`${BASE}/projects`, () => HttpResponse.json([PROJECT])),
      http.get(`${BASE}/uptime/monitors`, () => HttpResponse.json([])),
      http.post(`${BASE}/uptime/monitors/test`, () =>
        HttpResponse.json({
          success: false,
          status_code: 502,
          latency_ms: 31,
          error: 'HTTP 502',
          failure_kind: 'http_status',
          requested_url: 'https://shop.example.com/health',
          final_url: 'https://shop.example.com/login',
          response_excerpt: 'Bad gateway: upstream "orders" unreachable',
          response_headers: { server: 'nginx' },
        }),
      ),
    );
    await renderMonitors();
    const user = userEvent.setup();
    await openNewMonitor(user);

    await user.type(screen.getByLabelText('URL'), 'https://shop.example.com/health');
    await user.click(screen.getByRole('button', { name: 'Test connection' }));

    expect(await screen.findByText(/Failed — HTTP 502/)).toBeInTheDocument();
    expect(screen.getByText('https://shop.example.com/login')).toBeInTheDocument();
    expect(screen.getByText('Bad gateway: upstream "orders" unreachable')).toBeInTheDocument();
  });

  it('edits a monitor in a prefilled dialog', async () => {
    let sent: unknown = null;
    server.use(
      http.get(`${BASE}/projects`, () => HttpResponse.json([PROJECT])),
      http.get(`${BASE}/uptime/monitors`, () => HttpResponse.json([MONITOR])),
      http.get(`${BASE}/projects/:id/environments`, () => HttpResponse.json(['prod'])),
      http.put(`${BASE}/uptime/monitors/:id`, async ({ request }) => {
        sent = await request.json();
        return HttpResponse.json(MONITOR);
      }),
    );
    await renderMonitors();
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Edit uptime monitor')).toBeInTheDocument();
    const url = within(dialog).getByLabelText('URL');
    expect(url).toHaveValue('https://shop.example.com/health');

    await user.clear(url);
    await user.type(url, 'https://shop.example.com/ready');
    await user.click(within(dialog).getByRole('button', { name: 'Save monitor' }));

    await waitFor(() => expect(feedback.success).toHaveBeenCalledWith('Monitor updated.'));
    expect(sent).toMatchObject({ project_id: 1, url: 'https://shop.example.com/ready' });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('closes the dialog on Cancel and reopens it empty', async () => {
    server.use(
      http.get(`${BASE}/projects`, () => HttpResponse.json([PROJECT])),
      http.get(`${BASE}/uptime/monitors`, () => HttpResponse.json([])),
    );
    await renderMonitors();
    const user = userEvent.setup();
    await openNewMonitor(user);

    await user.type(screen.getByLabelText('URL'), 'https://half-typed');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    await openNewMonitor(user);
    expect(screen.getByLabelText('URL')).toHaveValue('');
  });

  it('lists no monitors, and still opens New monitor, after the list fails to load', async () => {
    const failed = held();
    failed.release();
    server.use(
      http.get(`${BASE}/projects`, () => HttpResponse.json([PROJECT])),
      http.get(`${BASE}/uptime/monitors`, () =>
        failed.answer(() => new HttpResponse(null, { status: 500 })),
      ),
    );
    await renderMonitors();
    const user = userEvent.setup();
    await failed.answered;

    expect(screen.queryByRole('button', { name: /Edit|Delete/ })).not.toBeInTheDocument();
    await openNewMonitor(user);

    expect(screen.getByRole('combobox', { name: 'Project' })).toBeInTheDocument();
  });

  it("takes a typed Environment when the project's environments fail to load", async () => {
    const failed = held();
    failed.release();
    server.use(
      http.get(`${BASE}/projects`, () => HttpResponse.json([PROJECT])),
      http.get(`${BASE}/uptime/monitors`, () => HttpResponse.json([])),
      http.get(`${BASE}/projects/:id/environments`, () =>
        failed.answer(() => new HttpResponse(null, { status: 500 })),
      ),
    );
    await renderMonitors();
    const user = userEvent.setup();
    await openNewMonitor(user);

    await pickOption(user, 'Project', 'shop-frontend');
    await failed.answered;
    await user.type(screen.getByRole('textbox', { name: 'Environment' }), 'staging');

    expect(screen.getByRole('textbox', { name: 'Environment' })).toHaveValue('staging');
    expect(screen.getByRole('combobox', { name: 'Project' })).toHaveTextContent('shop-frontend');
  });
});
