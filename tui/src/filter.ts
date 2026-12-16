import type { Project } from './tui-api.js';

export interface Filter {
  readonly projects: readonly Pick<Project, 'id' | 'name'>[];
  readonly environments: readonly string[];
}

export type Param = [name: string, value: string];

export const EVERYTHING: Filter = { projects: [], environments: [] };

export function isEverything({ projects, environments }: Filter): boolean {
  return projects.length === 0 && environments.length === 0;
}

export function filterParams({ projects, environments }: Filter): Param[] {
  return [
    ...projects.map(({ id }): Param => ['project', String(id)]),
    ...environments.map((name): Param => ['environment', name]),
  ];
}

export function describeFilter({ projects, environments }: Filter): string {
  const names = projects.map(({ name }) => name).join(', ') || 'every Project';
  return [names, environments.join(', ')].filter((part) => part).join(' · ');
}
