import { Signal, computed, inject } from '@angular/core';
import { httpResource } from '@angular/common/http';

import { API_BASE } from './api-base';
import { GlobalFilters } from './filters';
import { Release } from './models';
import { ProjectsStore } from './projects';
import { valueOr } from './value-or';

export interface ReleaseOptions {
  readonly project: Signal<number | undefined>;
  readonly versions: Signal<string[]>;
  readonly unavailable: Signal<boolean>;
}

export function releaseOptions(chosen: Signal<string>): ReleaseOptions {
  const filters = inject(GlobalFilters);
  const projects = inject(ProjectsStore);

  const project = computed<number | undefined>(() => {
    const selected = filters.project();
    if (selected.length === 1) return selected[0];
    if (selected.length > 1) return undefined;
    const all = projects.projects();
    return all.length === 1 ? all[0].id : undefined;
  });

  const list = httpResource<Release[]>(
    () => {
      const id = project();
      return id == null ? undefined : { url: `${API_BASE}/releases`, params: { project: id } };
    },
    { defaultValue: [] },
  );
  const rows = valueOr(list, []);

  const versions = computed<string[]>(() => {
    const listed = rows().map((release) => release.version);
    const version = chosen();
    return version && !listed.includes(version) ? [version, ...listed] : listed;
  });

  const unavailable = computed(() => versions().length === 0 && project() === undefined);

  return { project, versions, unavailable };
}
