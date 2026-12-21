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
    '/docs/guides/running/hardware-requirements/',
    '/docs/reference/benchmarks/',
    {
      title: 'Outpost compared with self-hosted Sentry',
      url: 'https://getoutpost.dev/sentry-alternative/',
      description: 'What each one needs to run, what keeps working and which features you give up.',
    },
    {
      title: 'Error tracking on PostgreSQL, without Kafka or ClickHouse',
      url: 'https://getoutpost.dev/blog/error-tracking-on-postgresql/',
      description: 'How Outpost queues, stores and searches telemetry, and where the design stops working.',
    },
    {
      title: 'Source code',
      url: 'https://github.com/skolldev/outpost',
      description: 'The repository, with the AGPL-3.0 license.',
    },
  ],
};
