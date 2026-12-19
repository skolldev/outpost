import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { Clipboard } from '../../../core/clipboard';
import { rxResource } from '@angular/core/rxjs-interop';
import {
  disabled,
  form,
  FormField,
  FormRoot,
  maxLength,
  pattern,
  required,
} from '@angular/forms/signals';
import { firstValueFrom, forkJoin, of, type Observable } from 'rxjs';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { HlmSelectImports } from '@spartan-ng/helm/select';
import { HlmCardImports } from '@spartan-ng/helm/card';
import { HlmDialogImports } from '@spartan-ng/helm/dialog';

import { Api } from '../../../core/api';
import { valueOr } from '../../../core/value-or';
import { Feedback } from '../../../core/feedback';
import { Project, ProjectKey } from '../../../core/models';
import { ProjectsStore } from '../../../core/projects';

@Component({
  selector: 'app-project-settings',
  imports: [
    FormRoot,
    FormField,
    HlmButton,
    HlmInput,
    HlmFieldImports,
    HlmSelectImports,
    HlmCardImports,
    HlmDialogImports,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './projects.html',
})
export class ProjectsSettings {
  private readonly clipboard = inject(Clipboard);
  private readonly api = inject(Api);
  private readonly feedback = inject(Feedback);
  readonly projectsStore = inject(ProjectsStore);

  readonly expandedProject = signal<number | null>(null);
  readonly copied = signal<string | null>(null);
  readonly dialogOpen = signal(false);
  readonly editingProjectId = signal<number | null>(null);

  private readonly keysResource = rxResource({
    params: () => this.projectsStore.projects().map((project) => project.id),
    stream: ({ params: ids }) => {
      if (ids.length === 0) return of<Record<number, ProjectKey[]>>({});
      const requests: Record<number, Observable<ProjectKey[]>> = {};
      for (const id of ids) requests[id] = this.api.projectKeys(id);
      return forkJoin(requests);
    },
    defaultValue: {},
  });
  readonly keysByProject = valueOr(this.keysResource, {});

  readonly activeKey = computed<ProjectKey | null>(() => {
    const id = this.expandedProject();
    if (id === null) return null;
    return this.keysByProject()[id]?.find((key) => key.is_active) ?? null;
  });

  private readonly model = signal(blankProject());

  readonly projectForm = form(
    this.model,
    (path) => {
      required(path.slug, { message: 'Slug is required.' });
      pattern(path.slug, /^[a-z0-9][a-z0-9-]*$/, {
        message: 'Lowercase letters, numbers, and dashes only.',
      });
      disabled(path.slug, () => this.editingProjectId() !== null);
      required(path.name, {
        message: 'Name is required.',
        when: () => this.editingProjectId() !== null,
      });
      maxLength(path.name, MAX_NAME_LENGTH, {
        message: `At most ${MAX_NAME_LENGTH} characters.`,
      });
      required(path.platform, {
        message: 'Select a platform.',
        when: () => this.editingProjectId() === null,
      });
    },
    {
      submission: {
        action: async (field) => {
          const { slug, name, platform } = this.model();
          const editing = this.editingProjectId();
          try {
            if (editing === null) {
              const project = await firstValueFrom(
                this.api.createProject(
                  slug,
                  name.trim() || slug,
                  platform === 'other' ? null : platform,
                ),
              );
              this.expandedProject.set(project.id);
            } else {
              await firstValueFrom(this.api.renameProject(editing, name.trim()));
            }
            this.closeDialog();
            this.projectsStore.reload();
            this.feedback.success(editing === null ? 'Project created.' : 'Project updated.');
          } catch (error) {
            const conflict = conflictOn(error);
            if (conflict) {
              return {
                kind: 'server',
                message: conflict.detail,
                fieldTree: field[conflict.field],
              };
            }
            this.feedback.error(
              editing === null
                ? 'Could not create project — check the slug.'
                : 'Could not update project.',
            );
          }
          return undefined;
        },
      },
    },
  );

  newProject(): void {
    this.editingProjectId.set(null);
    this.projectForm().reset(blankProject());
    this.dialogOpen.set(true);
  }

  editProject(project: Project): void {
    this.editingProjectId.set(project.id);
    this.projectForm().reset({ slug: project.slug, name: project.name, platform: '' });
    this.dialogOpen.set(true);
  }

  closeDialog(): void {
    this.dialogOpen.set(false);
  }

  readonly platforms = [
    { value: 'javascript-angular', label: 'Angular' },
    { value: 'java-spring-boot', label: 'Spring Boot' },
    { value: 'opentelemetry', label: 'OpenTelemetry' },
    { value: 'other', label: 'Other' },
  ];

  readonly platformLabel = (value: string): string =>
    this.platforms.find((platform) => platform.value === value)?.label ?? value;

  toggleProject(projectId: number): void {
    this.expandedProject.set(this.expandedProject() === projectId ? null : projectId);
  }

  async addKey(projectId: number): Promise<void> {
    await firstValueFrom(this.api.createProjectKey(projectId));
    this.keysResource.reload();
  }

  async setKeyActive(projectId: number, key: ProjectKey): Promise<void> {
    await firstValueFrom(this.api.setKeyActive(projectId, key.id, !key.is_active));
    this.keysResource.reload();
  }

  angularSnippet(dsn: string): string {
    return `Sentry.init({
  dsn: '${dsn}',
  environment: 'production',
  release: 'my-app@1.0.0',
  integrations: [Sentry.browserTracingIntegration()],
  tracesSampleRate: 1.0,
});`;
  }

  readonly springDependencies = `dependencies {
    implementation 'io.sentry:sentry-spring-boot-4-starter:8.69.0'
    implementation 'io.sentry:sentry-logback:8.69.0'
}`;

  springSnippet(dsn: string): string {
    return `sentry:
  dsn: ${dsn}
  environment: production
  release: my-api@1.0.0
  traces-sample-rate: 1.0
  logs:
    enabled: true`;
  }

  otlpSnippet(key: ProjectKey): string {
    return `OTEL_EXPORTER_OTLP_ENDPOINT=${key.otlp_endpoint}
OTEL_EXPORTER_OTLP_HEADERS=Authorization=Bearer%20${key.public_key}
OTEL_METRICS_EXPORTER=none`;
  }

  copy(text: string): void {
    void this.clipboard.copy(text, 'project setup').then((copied) => {
      if (!copied) {
        this.feedback.error('Couldn’t copy: the browser blocked clipboard access.');
        return;
      }
      this.copied.set(text);
      setTimeout(() => this.copied.set(null), 1500);
    });
  }
}

const MAX_NAME_LENGTH = 64;

function blankProject(): { slug: string; name: string; platform: string } {
  return { slug: '', name: '', platform: '' };
}

function conflictOn(error: unknown): { field: 'slug' | 'name'; detail: string } | null {
  if (!(error instanceof HttpErrorResponse) || error.status !== 409) return null;
  const body = error.error as { field?: unknown; detail?: unknown } | null;
  if ((body?.field !== 'slug' && body?.field !== 'name') || typeof body.detail !== 'string') {
    return null;
  }
  return { field: body.field, detail: body.detail };
}
