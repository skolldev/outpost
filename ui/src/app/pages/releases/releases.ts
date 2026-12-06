import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { DatePipe } from '@angular/common';
import { httpResource } from '@angular/common/http';
import { HlmSelectImports } from '@spartan-ng/helm/select';

import { API_BASE } from '../../core/api-base';
import { GLOBAL_FILTERS } from '../../core/filters';
import { ProjectsStore } from '../../core/projects';
import { valueOr } from '../../core/value-or';
import { Release, ReleaseArtifact } from '../../core/models';
import { param, urlState } from '../../core/url-state';
import { timeAgo } from '../../shared/ui';

@Component({
  selector: 'app-releases',
  imports: [DatePipe, HlmSelectImports],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './releases.html',
})
export class ReleasesPage {
  readonly projectsStore = inject(ProjectsStore);

  private readonly url = urlState({ project: GLOBAL_FILTERS.project, release: param.string() });

  readonly project = computed(() => {
    const projects = this.url.select('project')();
    return projects.length === 1 ? projects[0] : undefined;
  });

  private readonly releasesResource = httpResource<Release[]>(
    () => {
      const project = this.project();
      return project == null ? undefined : { url: `${API_BASE}/releases`, params: { project } };
    },
    { defaultValue: [] },
  );
  readonly releases = valueOr(this.releasesResource, []);

  readonly expanded = computed(() => this.url.select('release')() || null);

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
  readonly artifacts = valueOr(this.artifactsResource, []);

  readonly timeAgo = timeAgo;

  readonly projectLabel = (value: number): string => this.projectsStore.name(value);

  onProjectChange(value: number | null | undefined): void {
    this.url.set({ project: value == null ? [] : [value], release: '' });
  }

  toggle(release: Release): void {
    this.url.set({ release: this.expanded() === release.version ? '' : release.version });
  }

  size(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  }
}
