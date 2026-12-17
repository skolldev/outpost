import { provideHttpClient } from '@angular/common/http';
import { render, screen, waitFor, within } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw/http';

import { held } from '../../../../mocks/deferred';
import { server } from '../../../../mocks/node';
import { Feedback } from '../../../core/feedback';
import { Project, ProjectKey } from '../../../core/models';
import { ProjectsSettings } from './projects';

const BASE = '*/api/internal';

const PROJECT: Project = {
  id: 1,
  slug: 'shop-frontend',
  name: 'shop-frontend',
  platform: 'javascript-angular',
  created_at: '2026-01-01T00:00:00Z',
};

const KEY: ProjectKey = {
  id: 10,
  project_id: 1,
  public_key: 'pub-abc',
  is_active: true,
  created_at: '2026-01-01T00:00:00Z',
  dsn: 'https://pub-abc@outpost.example/1',
  otlp_endpoint: 'https://outpost.example/api/1/integration/otlp',
};

let feedback: { success: ReturnType<typeof vi.fn>; error: ReturnType<typeof vi.fn> };

function renderProjects() {
  feedback = { success: vi.fn(), error: vi.fn() };
  return render(ProjectsSettings, {
    providers: [provideHttpClient(), { provide: Feedback, useValue: feedback }],
  });
}

describe('ProjectsSettings', () => {
  it('lists projects from the shared store', async () => {
    server.use(
      http.get(`${BASE}/projects`, () => HttpResponse.json([PROJECT])),
      http.get(`${BASE}/projects/:id/keys`, () => HttpResponse.json([])),
    );
    await renderProjects();

    expect(await screen.findByRole('button', { name: /shop-frontend/ })).toBeInTheDocument();
  });

  it("shows each project's slug next to its name", async () => {
    server.use(
      http.get(`${BASE}/projects`, () =>
        HttpResponse.json([{ ...PROJECT, name: 'Shop Frontend' }]),
      ),
      http.get(`${BASE}/projects/:id/keys`, () => HttpResponse.json([])),
    );
    await renderProjects();

    const toggle = await screen.findByRole('button', { name: /Shop Frontend/ });
    expect(within(toggle).getByText('shop-frontend')).toBeInTheDocument();
  });

  it('shows the empty state when there are no projects', async () => {
    server.use(http.get(`${BASE}/projects`, () => HttpResponse.json([])));
    await renderProjects();

    expect(await screen.findByText(/No projects yet/)).toBeInTheDocument();
  });

  async function selectPlatform(user: ReturnType<typeof userEvent.setup>, name: string) {
    await user.click(screen.getByRole('combobox'));
    await user.click(await screen.findByRole('option', { name }));
  }

  async function openNewProject(user: ReturnType<typeof userEvent.setup>) {
    await user.click(await screen.findByRole('button', { name: 'New project' }));
    return screen.findByRole('dialog');
  }

  it('creates a project from the dialog, then closes it and expands the new project', async () => {
    let created: unknown = null;
    const projects = [PROJECT];
    server.use(
      http.get(`${BASE}/projects`, () => HttpResponse.json(projects)),
      http.post(`${BASE}/projects`, async ({ request }) => {
        created = await request.json();
        const next: Project = { ...PROJECT, id: 2, slug: 'checkout-api', name: 'Checkout API' };
        projects.push(next);
        return HttpResponse.json(next);
      }),
      http.get(`${BASE}/projects/:id/keys`, ({ params }) =>
        HttpResponse.json(params['id'] === '2' ? [{ ...KEY, id: 20, project_id: 2 }] : []),
      ),
    );
    await renderProjects();
    const user = userEvent.setup();
    const dialog = await openNewProject(user);
    expect(within(dialog).getByText('New project')).toBeInTheDocument();

    await user.type(within(dialog).getByLabelText('Slug'), 'checkout-api');
    await user.type(within(dialog).getByLabelText('Name'), 'Checkout API');
    await selectPlatform(user, 'Spring Boot');
    await user.click(within(dialog).getByRole('button', { name: 'Create project' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(created).toEqual({
      slug: 'checkout-api',
      name: 'Checkout API',
      platform: 'java-spring-boot',
    });
    expect(feedback.success).toHaveBeenCalledWith('Project created.');
    expect(await screen.findByText(KEY.dsn)).toBeInTheDocument();
  });

  it('defaults the name to the slug when it is left blank', async () => {
    let created: { slug: string; name: string; platform: string | null } | null = null;
    const projects = [PROJECT];
    server.use(
      http.get(`${BASE}/projects`, () => HttpResponse.json(projects)),
      http.post(`${BASE}/projects`, async ({ request }) => {
        created = (await request.json()) as typeof created;
        const next: Project = { ...PROJECT, id: 2, slug: 'new-app', name: 'new-app' };
        projects.push(next);
        return HttpResponse.json(next);
      }),
      http.get(`${BASE}/projects/:id/keys`, () => HttpResponse.json([])),
    );
    await renderProjects();
    const user = userEvent.setup();
    await openNewProject(user);

    await user.type(screen.getByLabelText('Slug'), 'new-app');
    await selectPlatform(user, 'Spring Boot');
    await user.click(screen.getByRole('button', { name: /create project/i }));

    await waitFor(() => expect(created).not.toBeNull());
    expect(created).toEqual({ slug: 'new-app', name: 'new-app', platform: 'java-spring-boot' });
    expect(feedback.success).toHaveBeenCalledWith('Project created.');
  });

  it('offers OpenTelemetry as a platform', async () => {
    let created: { platform: string | null } | null = null;
    server.use(
      http.get(`${BASE}/projects`, () => HttpResponse.json([PROJECT])),
      http.post(`${BASE}/projects`, async ({ request }) => {
        created = (await request.json()) as typeof created;
        return HttpResponse.json({ ...PROJECT, id: 2, slug: 'otel-app', name: 'otel-app' });
      }),
      http.get(`${BASE}/projects/:id/keys`, () => HttpResponse.json([])),
    );
    await renderProjects();
    const user = userEvent.setup();
    await openNewProject(user);

    await user.type(screen.getByLabelText('Slug'), 'otel-app');
    await selectPlatform(user, 'OpenTelemetry');
    await user.click(screen.getByRole('button', { name: /create project/i }));

    await waitFor(() =>
      expect(created).toEqual({ slug: 'otel-app', name: 'otel-app', platform: 'opentelemetry' }),
    );
  });

  it('maps the "Other" platform choice to a null platform', async () => {
    let created: { platform: string | null } | null = null;
    server.use(
      http.get(`${BASE}/projects`, () => HttpResponse.json([PROJECT])),
      http.post(`${BASE}/projects`, async ({ request }) => {
        created = (await request.json()) as typeof created;
        return HttpResponse.json({ ...PROJECT, id: 2, slug: 'plain', name: 'plain' });
      }),
      http.get(`${BASE}/projects/:id/keys`, () => HttpResponse.json([])),
    );
    await renderProjects();
    const user = userEvent.setup();
    await openNewProject(user);

    await user.type(screen.getByLabelText('Slug'), 'plain');
    await selectPlatform(user, 'Other');
    await user.click(screen.getByRole('button', { name: /create project/i }));

    await waitFor(() => expect(created).toEqual({ slug: 'plain', name: 'plain', platform: null }));
  });

  it('keeps the submit disabled until slug and platform are both valid', async () => {
    server.use(http.get(`${BASE}/projects`, () => HttpResponse.json([PROJECT])));
    await renderProjects();
    const user = userEvent.setup();
    await openNewProject(user);

    const submit = screen.getByRole('button', { name: /create project/i });
    expect(submit).toBeDisabled();

    await user.type(screen.getByLabelText('Slug'), 'new-app');
    expect(submit).toBeDisabled();

    await selectPlatform(user, 'Angular');
    expect(submit).toBeEnabled();
  });

  it('shows an inline error when the slug is left blank', async () => {
    server.use(http.get(`${BASE}/projects`, () => HttpResponse.json([PROJECT])));
    await renderProjects();
    const user = userEvent.setup();
    await openNewProject(user);

    await user.click(screen.getByLabelText('Slug'));
    await user.tab();

    expect(await screen.findByText('Slug is required.')).toBeInTheDocument();
  });

  it('shows an inline error for a non-kebab-case slug', async () => {
    server.use(http.get(`${BASE}/projects`, () => HttpResponse.json([PROJECT])));
    await renderProjects();
    const user = userEvent.setup();
    await openNewProject(user);

    await user.type(screen.getByLabelText('Slug'), 'Bad Slug');
    await user.tab();

    expect(
      await screen.findByText('Lowercase letters, numbers, and dashes only.'),
    ).toBeInTheDocument();
  });

  it('surfaces an error when project creation fails', async () => {
    server.use(
      http.get(`${BASE}/projects`, () => HttpResponse.json([PROJECT])),
      http.post(`${BASE}/projects`, () => new HttpResponse(null, { status: 400 })),
      http.get(`${BASE}/projects/:id/keys`, () => HttpResponse.json([])),
    );
    await renderProjects();
    const user = userEvent.setup();
    await openNewProject(user);

    await user.type(screen.getByLabelText('Slug'), 'dup-slug');
    await selectPlatform(user, 'Angular');
    await user.click(screen.getByRole('button', { name: /create project/i }));

    await waitFor(() =>
      expect(feedback.error).toHaveBeenCalledWith('Could not create project — check the slug.'),
    );
  });

  it.each([
    { field: 'slug', label: 'Slug', detail: 'A project with this slug already exists.' },
    { field: 'name', label: 'Name', detail: 'A project with this name already exists.' },
  ])(
    'shows a $field conflict inline and keeps the dialog open',
    async ({ field, label, detail }) => {
      server.use(
        http.get(`${BASE}/projects`, () => HttpResponse.json([PROJECT])),
        http.post(`${BASE}/projects`, () => HttpResponse.json({ detail, field }, { status: 409 })),
        http.get(`${BASE}/projects/:id/keys`, () => HttpResponse.json([])),
      );
      await renderProjects();
      const user = userEvent.setup();
      const dialog = await openNewProject(user);

      await user.type(within(dialog).getByLabelText('Slug'), 'shop-frontend');
      await user.type(within(dialog).getByLabelText('Name'), 'Shop');
      await selectPlatform(user, 'Angular');
      await user.click(within(dialog).getByRole('button', { name: 'Create project' }));

      const error = await within(dialog).findByText(detail);
      expect(within(dialog).getByLabelText(label).closest('[hlmField]')).toContainElement(error);
      expect(feedback.error).not.toHaveBeenCalled();
      expect(screen.getByRole('dialog')).toBeInTheDocument();
    },
  );

  it('renames a project in a dialog that shows its slug read-only', async () => {
    let patched: unknown = null;
    server.use(
      http.get(`${BASE}/projects`, () => HttpResponse.json([PROJECT])),
      http.get(`${BASE}/projects/:id/keys`, () => HttpResponse.json([])),
      http.patch(`${BASE}/projects/:id`, async ({ request }) => {
        patched = await request.json();
        return HttpResponse.json({ ...PROJECT, name: 'Shop Frontend' });
      }),
    );
    await renderProjects();
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Edit project')).toBeInTheDocument();
    expect(within(dialog).getByLabelText('Slug')).toHaveValue('shop-frontend');
    expect(within(dialog).getByLabelText('Slug')).toBeDisabled();
    expect(within(dialog).getByLabelText('Slug').closest('[hlmField]')).toHaveTextContent(
      "The slug can't be changed.",
    );
    expect(within(dialog).queryByRole('combobox')).not.toBeInTheDocument();
    const name = within(dialog).getByLabelText('Name');
    expect(name).toHaveValue('shop-frontend');

    await user.clear(name);
    await user.type(name, 'Shop Frontend');
    await user.click(within(dialog).getByRole('button', { name: 'Save project' }));

    await waitFor(() => expect(feedback.success).toHaveBeenCalledWith('Project updated.'));
    expect(patched).toEqual({ name: 'Shop Frontend' });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('requires a name when renaming', async () => {
    server.use(
      http.get(`${BASE}/projects`, () => HttpResponse.json([PROJECT])),
      http.get(`${BASE}/projects/:id/keys`, () => HttpResponse.json([])),
    );
    await renderProjects();
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    const dialog = await screen.findByRole('dialog');
    await user.clear(within(dialog).getByLabelText('Name'));
    await user.tab();

    expect(await within(dialog).findByText('Name is required.')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Save project' })).toBeDisabled();
  });

  it('expands a project to reveal its project keys and Sentry SDK snippets', async () => {
    server.use(
      http.get(`${BASE}/projects`, () => HttpResponse.json([PROJECT])),
      http.get(`${BASE}/projects/:id/keys`, () => HttpResponse.json([KEY])),
    );
    await renderProjects();
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: /shop-frontend/ }));

    expect(await screen.findByText('Project keys')).toBeInTheDocument();
    expect(screen.getByText(KEY.dsn)).toBeInTheDocument();
    const sentry = screen.getByRole('region', { name: 'Sentry SDK' });
    expect(sentry).toHaveTextContent('Log Records need sentry-logback next to the starter.');
    const [angular, dependencies, yaml] = within(sentry)
      .getAllByText((_, element) => element?.tagName === 'PRE')
      .map((pre) => pre.textContent);
    expect(angular).toContain("dsn: 'https://pub-abc@outpost.example/1',");
    expect(angular).toContain("release: 'my-app@1.0.0',");
    expect(angular).toContain('tracesSampleRate: 1.0,');
    expect(angular).not.toContain('enableLogs');
    expect(angular).not.toContain('APP_VERSION');
    expect(dependencies).toContain(
      "implementation 'io.sentry:sentry-spring-boot-4-starter:8.69.0'",
    );
    expect(dependencies).toContain("implementation 'io.sentry:sentry-logback:8.69.0'");
    expect(yaml).toContain('dsn: https://pub-abc@outpost.example/1');
    expect(yaml).toContain('release: my-api@1.0.0');
    expect(yaml).toContain('  logs:\n    enabled: true');
    expect(yaml).not.toContain('APP_VERSION');
  });

  it("shows the active key's OTLP endpoint and header for OpenTelemetry exporters, with metrics off", async () => {
    const revoked: ProjectKey = {
      ...KEY,
      id: 9,
      public_key: 'pub-old',
      is_active: false,
      dsn: 'https://pub-old@outpost.example/1',
    };
    server.use(
      http.get(`${BASE}/projects`, () => HttpResponse.json([PROJECT])),
      http.get(`${BASE}/projects/:id/keys`, () => HttpResponse.json([revoked, KEY])),
    );
    await renderProjects();
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: /shop-frontend/ }));

    const otlp = await screen.findByRole('region', { name: 'OpenTelemetry' });
    expect(otlp).toHaveTextContent('Send Log Records and Spans');
    expect(within(otlp).getByText(/OTEL_EXPORTER/).textContent).toBe(
      [
        'OTEL_EXPORTER_OTLP_ENDPOINT=https://outpost.example/api/1/integration/otlp',
        'OTEL_EXPORTER_OTLP_HEADERS=Authorization=Bearer%20pub-abc',
        'OTEL_METRICS_EXPORTER=none',
      ].join('\n'),
    );
    expect(otlp).not.toHaveTextContent('pub-old');
  });

  it('expands a project, with no keys, after the keys fail to load', async () => {
    const failed = held();
    failed.release();
    server.use(
      http.get(`${BASE}/projects`, () => HttpResponse.json([PROJECT])),
      http.get(`${BASE}/projects/:id/keys`, () =>
        failed.answer(() => new HttpResponse(null, { status: 500 })),
      ),
    );
    await renderProjects();
    const user = userEvent.setup();
    await failed.answered;

    await user.click(await screen.findByRole('button', { name: /shop-frontend/ }));

    expect(await screen.findByRole('heading', { name: 'Project keys' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'OpenTelemetry' })).not.toBeInTheDocument();
  });
});
