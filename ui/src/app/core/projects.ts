import { Injectable, computed } from '@angular/core';
import { httpResource } from '@angular/common/http';

import { API_BASE } from './api-base';
import { Project } from './models';

@Injectable({ providedIn: 'root' })
export class ProjectsStore {
  private readonly resource = httpResource<Project[]>(() => `${API_BASE}/projects`, {
    defaultValue: [],
  });

  readonly projects = this.resource.value;

  private readonly nameById = computed(
    () => new Map(this.projects().map((project) => [project.id, project.name])),
  );

  name(id: number): string {
    return this.nameById().get(id) ?? `project ${id}`;
  }

  reload(): void {
    this.resource.reload();
  }
}
