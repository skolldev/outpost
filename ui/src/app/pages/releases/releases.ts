import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { httpResource } from '@angular/common/http';
import { HlmSelectImports } from '@spartan-ng/helm/select';

import { API_BASE } from '../../core/api-base';
import { ProjectsStore } from '../../core/projects';
import { Release, ReleaseArtifact } from '../../core/models';
import { timeAgo } from '../../shared/ui';

@Component({
  selector: 'app-releases',
  imports: [DatePipe, HlmSelectImports],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './releases.html',
})
export class ReleasesPage {
  readonly projectsStore = inject(ProjectsStore);

  readonly project = signal<number | undefined>(undefined);

  private readonly releasesResource = httpResource<Release[]>(
    () => {
      const project = this.project();
      return project == null ? undefined : { url: `${API_BASE}/releases`, params: { project } };
    },
    { defaultValue: [] },
  );
  readonly releases = this.releasesResource.value;

  readonly expanded = signal<string | null>(null);

  private readonly artifactsResource = httpResource<ReleaseArtifact[]>(
    () => {
      const version = this.expanded();
      const project = this.project();
      return version == null || project == null
        ? undefined
        : {
            url: `${API_BASE}/releases/${encodeURIComponent(version)}/artifacts`,
            params: { project },
          };
    },
    { defaultValue: [] },
  );
  readonly artifacts = computed(() =>
    this.artifactsResource.isLoading() ? [] : this.artifactsResource.value(),
  );

  readonly timeAgo = timeAgo;

  readonly projectLabel = (value: number): string => this.projectsStore.name(value);

  onProjectChange(value: number | null | undefined): void {
    this.project.set(value ?? undefined);
    this.expanded.set(null);
  }

  toggle(release: Release): void {
    this.expanded.update((version) => (version === release.version ? null : release.version));
  }

  size(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  }
}
