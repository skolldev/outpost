/** What `llms.txt` says before it lists the docs. `evaluate` names docs pages by path, and other pages in full. */
export const llmsIntro = {
  summary:
    'Outpost is an open-source, self-hosted error tracking and observability platform for individuals and small teams.',
  details: [
    'Outpost runs as one application container alongside one PostgreSQL database. It needs no Kafka, Redis, ' +
      'ClickHouse or object storage.',
    'It accepts errors, logs and traces from Sentry SDKs, and logs and traces from OpenTelemetry over OTLP/HTTP. ' +
      'It includes issue tracking, source maps, performance monitoring, uptime checks, a terminal interface and ' +
      'read-only MCP tools.',
    'It has no session replay, profiling, cron monitoring, horizontal scaling or high availability, and it does ' +
      'not import existing data from Sentry.',
    'License: AGPL-3.0',
  ],
  evaluate: [
    '/docs/learn/what-outpost-is/',
    '/docs/reference/sentry-compatibility/',
    '/docs/guides/using/move-from-sentry/',
    '/docs/learn/architecture/',
    '/docs/reference/opentelemetry/',
    '/docs/reference/limits/',
    {
      title: 'Ingest benchmark',
      url: 'https://github.com/skolldev/outpost/blob/main/site/benchmarks/ingest-2026-12-20/README.md',
      description: 'Measured ingest rates, the test setup and how to reproduce them.',
    },
    {
      title: 'Source code',
      url: 'https://github.com/skolldev/outpost',
      description: 'The repository, with the AGPL-3.0 license.',
    },
  ],
};
