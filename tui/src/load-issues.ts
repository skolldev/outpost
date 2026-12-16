import type { Filter } from './filter.js';
import type { IssuePage, Project, TuiApi } from './tui-api.js';

export interface LoadedIssues {
  readonly projects: readonly Project[];
  readonly page: IssuePage;
  readonly filter: Filter;
  readonly gone: readonly string[];
}

export async function loadIssues(
  api: Pick<TuiApi, 'projects' | 'environments' | 'unresolvedIssues'>,
  remembered: Filter,
  signal?: AbortSignal,
): Promise<LoadedIssues> {
  const projects = await api.projects(signal);
  const kept = remembered.projects.filter(({ id }) =>
    projects.some((project) => project.id === id),
  );
  const existing = remembered.environments.length
    ? (
        await api.environments(
          kept.map(({ id }) => id),
          signal,
        )
      ).existing
    : [];
  const environments = remembered.environments.filter((name) => existing.includes(name));
  const gone = [
    ...remembered.projects.filter((project) => !kept.includes(project)).map(({ name }) => name),
    ...remembered.environments.filter((name) => !environments.includes(name)),
  ];
  const filter = gone.length ? { projects: kept, environments } : remembered;
  return { projects, page: await api.unresolvedIssues(filter, signal), filter, gone };
}
