import { isEverything, type Filter } from './filter.js';
import { asObject, readJsonObject, writeJsonForOwnerOnly } from './json-file.js';

export type FiltersByInstallation = Readonly<Record<string, Filter>>;

export interface RememberedFilters {
  readonly read: () => Promise<FiltersByInstallation>;
  readonly save: (installation: string, filter: Filter) => Promise<void>;
  readonly settled: () => Promise<void>;
}

export function rememberedFilters(file: string, directory: string): RememberedFilters {
  let saving = Promise.resolve();

  const write = async (installation: string, filter: Filter) => {
    const saved = await readJsonObject(file);
    const directories = asObject(saved[installation]);
    delete directories[directory];
    await writeJsonForOwnerOnly(file, {
      ...saved,
      [installation]: {
        ...directories,
        ...(isEverything(filter) ? {} : { [directory]: filter }),
      },
    });
  };

  return {
    read: async () =>
      Object.fromEntries(
        Object.entries(await readJsonObject(file))
          .filter(([, directories]) => asObject(directories)[directory])
          .map(([installation, directories]) => [
            installation,
            parsed(asObject(directories)[directory]),
          ]),
      ),
    save: (installation, filter) => {
      const saved = saving.then(() => write(installation, filter));
      saving = saved.catch(() => undefined);
      return saved;
    },
    settled: () => saving,
  };
}

function parsed(saved: unknown): Filter {
  const { projects, environmentNames } = asObject(saved);
  return {
    projects: listOf(projects)
      .map(asObject)
      .flatMap(({ id, name }) =>
        Number.isSafeInteger(id) ? [{ id: id as number, name: String(name ?? id) }] : [],
      ),
    environmentNames: listOf(environmentNames).filter((name) => typeof name === 'string'),
  };
}

function listOf(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : [];
}
