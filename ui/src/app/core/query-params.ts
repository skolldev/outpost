export type QueryValue = string | number | boolean | readonly string[] | readonly number[];

export type QueryParams = Record<string, QueryValue>;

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
