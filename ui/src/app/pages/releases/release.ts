import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { DatePipe } from '@angular/common';
import { HttpErrorResponse, httpResource } from '@angular/common/http';
import { Params, RouterLink } from '@angular/router';
import { HlmAlert, HlmAlertDescription, HlmAlertTitle } from '@spartan-ng/helm/alert';
import { HlmButton } from '@spartan-ng/helm/button';
import {
  HlmEmpty,
  HlmEmptyDescription,
  HlmEmptyHeader,
  HlmEmptyTitle,
} from '@spartan-ng/helm/empty';

import { API_BASE } from '../../core/api-base';
import { GLOBAL_FILTERS, GlobalFilters, environmentPhrase } from '../../core/filters';
import { releaseIssuesLabel, releaseIssuesParams } from '../../core/issue-list';
import { Release, ReleaseArtifact } from '../../core/models';
import { ProjectsStore } from '../../core/projects';
import { toQueryParams } from '../../core/query-params';
import { param, urlState } from '../../core/url-state';
import { latestValue } from '../../core/latest-value';
import { valueOr } from '../../core/value-or';
import { FULL_TIMESTAMP, timeAgo } from '../../shared/ui';
import { ReleaseComparisonSection } from './release-comparison';

interface ReleaseRequest {
  project: number;
  version: string;
  environment: string[];
}

@Component({
  selector: 'app-release',
  imports: [
    DatePipe,
    RouterLink,
    HlmAlert,
    HlmAlertDescription,
    HlmAlertTitle,
    HlmButton,
    HlmEmpty,
    HlmEmptyDescription,
    HlmEmptyHeader,
    HlmEmptyTitle,
    ReleaseComparisonSection,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './release.html',
})
export class ReleasePage {
  private readonly filters = inject(GlobalFilters);
  private readonly projects = inject(ProjectsStore);

  private readonly url = urlState({ project: GLOBAL_FILTERS.project, release: param.string() });

  readonly version = this.url.select('release');
  readonly project = computed(() => {
    const projects = this.url.select('project')();
    return projects.length === 1 ? projects[0] : undefined;
  });
  readonly projectName = computed(() => {
    const project = this.project();
    return project == null ? '' : this.projects.name(project);
  });

  readonly incompleteLink = computed(() => this.project() == null || !this.version());

  private readonly releaseResource = httpResource<Release>(() => {
    const project = this.project();
    const version = this.version();
    return project == null || !version
      ? undefined
      : {
          url: `${API_BASE}/releases/release`,
          params: toQueryParams<ReleaseRequest>({
            project,
            version,
            environment: this.filters.environments(),
          }),
        };
  });
  readonly release = latestValue(this.releaseResource, () => `${this.project()} ${this.version()}`);

  readonly notFound = computed(() => {
    const error = this.releaseResource.error();
    return error instanceof HttpErrorResponse && error.status === 404;
  });
  readonly failed = computed(() => this.releaseResource.error() != null && !this.notFound());
  readonly loading = computed(() => this.releaseResource.isLoading() && this.release() == null);

  private readonly artifactsResource = httpResource<ReleaseArtifact[]>(
    () => {
      const release = this.release();
      const project = this.project();
      return release == null || project == null
        ? undefined
        : {
            url: `${API_BASE}/releases/release/artifacts`,
            params: { project, version: release.version },
          };
    },
    { defaultValue: [] },
  );
  readonly artifacts = valueOr(this.artifactsResource, []);
  readonly artifactsFailed = computed(() => this.artifactsResource.error() != null);

  readonly firstSeen = computed(() =>
    Object.entries(this.release()?.first_seen_by_environment ?? {})
      .map(([environment, at]) => ({ environment, at }))
      .sort(
        (a, b) => Date.parse(a.at) - Date.parse(b.at) || a.environment.localeCompare(b.environment),
      ),
  );

  readonly issuesParams = computed<Params>(() =>
    this.filters.linkParams(releaseIssuesParams(this.project()!, this.version())),
  );
  readonly issuesScope = computed(() => environmentPhrase(this.filters.environments()));
  readonly issuesLabel = computed(() =>
    [releaseIssuesLabel(this.release()?.issue_count ?? 0, this.version()), this.issuesScope()]
      .filter(Boolean)
      .join(' '),
  );
  readonly sectionParams = computed<Params>(() =>
    this.filters.linkParams({ project: [this.project()!], release: this.version() }),
  );

  readonly backToListParams: Params = { release: null };
  readonly timeAgo = timeAgo;
  readonly FULL_TIMESTAMP = FULL_TIMESTAMP;

  size(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  }
}
