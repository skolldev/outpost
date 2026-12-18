import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { DatePipe } from '@angular/common';
import { httpResource } from '@angular/common/http';
import { Params, RouterLink } from '@angular/router';
import { HlmSelectImports } from '@spartan-ng/helm/select';

import { API_BASE } from '../../core/api-base';
import { releaseIssuesParams } from '../../core/issue-list';
import { GLOBAL_FILTERS } from '../../core/filters';
import { ProjectsStore } from '../../core/projects';
import { valueOr } from '../../core/value-or';
import { Release } from '../../core/models';
import { urlState } from '../../core/url-state';
import { timeAgo } from '../../shared/ui';

@Component({
  selector: 'app-releases',
  imports: [DatePipe, RouterLink, HlmSelectImports],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './releases.html',
})
export class ReleasesPage {
  readonly projectsStore = inject(ProjectsStore);

  private readonly url = urlState({ project: GLOBAL_FILTERS.project });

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

  readonly timeAgo = timeAgo;

  readonly projectLabel = (value: number): string => this.projectsStore.name(value);

  onProjectChange(value: number | null | undefined): void {
    this.url.set({ project: value == null ? [] : [value] });
  }

  issuesParams(release: Release): Params {
    return releaseIssuesParams(this.project()!, release.version);
  }

  issuesLabel(release: Release): string {
    const noun = release.issue_count === 1 ? 'Issue' : 'Issues';
    return `${release.issue_count} ${noun} on ${release.version}`;
  }
}
