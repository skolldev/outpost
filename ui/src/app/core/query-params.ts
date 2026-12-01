/** One query-param value: arrays become repeated params (`environment=a&environment=b`). */
export type QueryValue = string | number | boolean | readonly string[] | readonly number[];

/** Value shape accepted by both HttpParams and httpResource's `params` field. */
export type QueryParams = Record<string, QueryValue>;

/**
 * A `*Filters` object (`core/models.ts`, keyed by wire name) as query params. A
 * filter that narrows nothing — `undefined`, `null`, `''`, `[]` or `false` — is left
 * out, so the request stays stable while it's unset; `0` is a real bound and is kept.
 *
 * Pass the filters type explicitly (`toQueryParams<TraceFilters>({...})`) so a
 * misspelled key fails to compile rather than reaching the server.
 */
export function toQueryParams<F extends { [K in keyof F]: QueryValue | null | undefined }>(
  filters: F,
): QueryParams {
  const params: QueryParams = {};
  for (const [key, value] of Object.entries(filters) as [string, QueryValue | null | undefined][]) {
    if (value == null || value === '' || value === false) continue;
    if (Array.isArray(value) && value.length === 0) continue;
    params[key] = value;
  }
  return params;
}
