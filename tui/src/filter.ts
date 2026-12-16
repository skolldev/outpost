import type { Project } from './tui-api.js';

export interface Filter {
  readonly projects: readonly Pick<Project, 'id' | 'name'>[];
  readonly environmentNames: readonly string[];
}

export type Param = [name: string, value: string];

export const EVERYTHING: Filter = { projects: [], environmentNames: [] };

export function isEverything({ projects, environmentNames }: Filter): boolean {
  return projects.length === 0 && environmentNames.length === 0;
}

export function filterParams({ projects, environmentNames }: Filter): Param[] {
  return [
    ...projects.map(({ id }): Param => ['project', String(id)]),
    ...environmentNames.map((name): Param => ['environment', name]),
  ];
}

export function describeFilter({ projects, environmentNames }: Filter): string {
  const names = projects.map(({ name }) => name).join(', ') || 'every Project';
  return [names, environmentNames.join(', ')].filter((part) => part).join(' · ');
}
