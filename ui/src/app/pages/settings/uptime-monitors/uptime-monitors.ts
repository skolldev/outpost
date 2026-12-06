import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { httpResource } from '@angular/common/http';
import { form, FormField, FormRoot, max, min, pattern, required } from '@angular/forms/signals';
import { firstValueFrom } from 'rxjs';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmDialogImports } from '@spartan-ng/helm/dialog';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { HlmSelectImports } from '@spartan-ng/helm/select';

import { Api } from '../../../core/api';
import { valueOr } from '../../../core/value-or';
import { API_BASE } from '../../../core/api-base';
import { Feedback } from '../../../core/feedback';
import { UptimeMonitor, UptimeTestResult } from '../../../core/models';
import { ProjectsStore } from '../../../core/projects';
import { FailureDetailsView, failureHeadline } from '../../uptime/failure-details';

@Component({
  selector: 'app-uptime-monitor-settings',
  imports: [
    FormRoot,
    FormField,
    HlmButton,
    HlmDialogImports,
    HlmInput,
    HlmFieldImports,
    HlmSelectImports,
    FailureDetailsView,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './uptime-monitors.html',
})
export class UptimeMonitorsSettings {
  private readonly api = inject(Api);
  private readonly feedback = inject(Feedback);
  readonly projectsStore = inject(ProjectsStore);

  private readonly monitorsResource = httpResource<UptimeMonitor[]>(
    () => `${API_BASE}/uptime/monitors`,
    { defaultValue: [] },
  );
  readonly monitors = valueOr(this.monitorsResource, []);

  readonly testResult = signal<UptimeTestResult | 'pending' | null>(null);
  readonly failureHeadline = failureHeadline;
  readonly editingMonitorId = signal<number | null>(null);
  readonly dialogOpen = signal(false);

  private readonly model = signal({
    projectId: '',
    environment: '',
    url: '',
    interval: '60',
    timeout: 10,
  });

  readonly monitorForm = form(
    this.model,
    (path) => {
      required(path.projectId, { message: 'Select a project.' });
      required(path.environment, { message: 'Environment is required.' });
      required(path.url, { message: 'URL is required.' });
      pattern(path.url, /^https?:\/\/\S+$/i, { message: 'Enter a valid http(s) URL.' });
      required(path.timeout, { message: 'Timeout is required.' });
      min(path.timeout, 1, { message: 'Must be 1–30 seconds.' });
      max(path.timeout, 30, { message: 'Must be 1–30 seconds.' });
    },
    {
      submission: {
        action: async () => {
          const m = this.model();
          const body = {
            project_id: Number(m.projectId),
            environment: m.environment,
            url: m.url,
            interval_seconds: Number(m.interval),
            timeout_seconds: m.timeout,
          };
          const editing = this.editingMonitorId();
          try {
            if (editing === null) {
              await firstValueFrom(this.api.createUptimeMonitor(body));
            } else {
              await firstValueFrom(this.api.updateUptimeMonitor(editing, body));
            }
            this.closeDialog();
            this.monitorsResource.reload();
            this.feedback.success(editing === null ? 'Monitor created.' : 'Monitor updated.');
          } catch {
            this.feedback.error('Could not save monitor — check the URL.');
          }
        },
      },
    },
  );

  private readonly envsResource = httpResource<string[]>(
    () => {
      const id = Number(this.model().projectId);
      return id ? `${API_BASE}/projects/${id}/environments` : undefined;
    },
    { defaultValue: [] },
  );
  readonly monitorEnvs = valueOr(this.envsResource, []);

  readonly projectOptions = computed(() =>
    this.projectsStore.projects().map((project) => ({
      value: String(project.id),
      name: project.name,
    })),
  );
  readonly projectLabel = (value: string): string =>
    this.projectOptions().find((project) => project.value === value)?.name ?? value;

  readonly intervals = [30, 60, 300, 900, 3600].map((seconds) => ({
    value: String(seconds),
    label: this.intervalLabel(seconds),
  }));
  readonly intervalLabelFor = (value: string): string =>
    this.intervals.find((option) => option.value === value)?.label ?? value;

  readonly envLabel = (value: string): string => value;

  newMonitor(): void {
    this.resetMonitorForm();
    this.dialogOpen.set(true);
  }

  editMonitor(monitor: UptimeMonitor): void {
    this.editingMonitorId.set(monitor.id);
    this.monitorForm().reset({
      projectId: String(monitor.project_id),
      environment: monitor.environment,
      url: monitor.url,
      interval: String(monitor.interval_seconds),
      timeout: monitor.timeout_seconds,
    });
    this.testResult.set(null);
    this.dialogOpen.set(true);
  }

  closeDialog(): void {
    this.dialogOpen.set(false);
  }

  async deleteMonitor(monitor: UptimeMonitor): Promise<void> {
    try {
      await firstValueFrom(this.api.deleteUptimeMonitor(monitor.id));
      this.monitorsResource.reload();
      this.feedback.success('Monitor deleted.');
    } catch {
      this.feedback.error('Could not delete monitor.');
    }
  }

  async testMonitor(): Promise<void> {
    this.testResult.set('pending');
    const { url, timeout } = this.model();
    try {
      this.testResult.set(await firstValueFrom(this.api.testUptimeMonitor(url, Number(timeout))));
    } catch {
      this.testResult.set(null);
      this.feedback.error('Test request failed — check the URL.');
    }
  }

  intervalLabel(seconds: number): string {
    return seconds < 60 ? `${seconds}s` : `${seconds / 60}m`;
  }

  private resetMonitorForm(): void {
    this.editingMonitorId.set(null);
    this.monitorForm().reset({
      projectId: '',
      environment: '',
      url: '',
      interval: '60',
      timeout: 10,
    });
    this.testResult.set(null);
  }
}
