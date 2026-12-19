const names = (text, pattern) => [...new Set([...text.matchAll(pattern)].map(([, name]) => name))];

const REFERENCES = [
  {
    kind: 'setting',
    page: '/docs/reference/configuration/',
    inCode: ({ applicationYaml }) => names(applicationYaml, /\$\{(OUTPOST_(?!SELF_MONITORING_)\w+)/g),
  },
  {
    kind: 'Tool',
    page: '/docs/reference/agent-tools/',
    inCode: ({ mcpSurface }) => JSON.parse(mcpSurface).tools.map(({ name }) => name),
  },
  {
    kind: 'Scope',
    page: '/docs/reference/scopes/',
    inCode: ({ apiTokenService }) => names(apiTokenService, /String SCOPE_\w+ = "([^"]+)"/g),
  },
];

/** Where the Reference pages and the server disagree on which settings, Tools and Scopes exist. */
export function coverageProblems(server, site) {
  return REFERENCES.flatMap(({ kind, page, inCode }) => {
    const documented = site.pages.get(page)?.codeHeadings;
    if (!documented) return [`There is no page ${page}`];
    const existing = inCode(server);
    return [
      ...existing
        .filter((name) => !documented.includes(name))
        .map((name) => `The ${kind} ${name} has no heading in ${page}`),
      ...documented
        .filter((name) => !existing.includes(name))
        .map((name) => `${page} documents the ${kind} ${name}, which the server does not have`),
    ];
  });
}
