import assert from 'node:assert/strict';
import { test } from 'node:test';
import { coverageProblems } from './docs-coverage.mjs';
import { readPage } from './docs-links.mjs';

const page = (content) => readPage(`<main><div class="sl-markdown-content">${content}</div></main>`);
const pages = ({ settings = '', tools = '', scopes = '' }) => ({
  pages: new Map([
    ['/docs/reference/configuration/', page(settings)],
    ['/docs/reference/agent-tools/', page(tools)],
    ['/docs/reference/scopes/', page(scopes)],
  ]),
});
const heading = (name) => `<h3 id="x"><code dir="auto">${name}</code></h3>`;

const server = {
  applicationYaml: 'url: ${OUTPOST_DB_URL:jdbc:postgresql://localhost:5432/outpost}\nspool: ${OUTPOST_SPOOL:${java.io.tmpdir}/x}',
  mcpSurface: '{"tools":[{"name":"list_issues","inputSchema":{}}]}',
  apiTokenService: 'public static final String SCOPE_TELEMETRY_READ = "telemetry:read";',
};
const documented = {
  settings: heading('OUTPOST_DB_URL') + heading('OUTPOST_SPOOL'),
  tools: heading('list_issues'),
  scopes: heading('telemetry:read'),
};

test('docs with a heading for every setting, Tool and Scope are complete', () => {
  assert.deepEqual(coverageProblems(server, pages(documented)), []);
});

test('a setting, Tool or Scope without a heading is reported', () => {
  assert.deepEqual(coverageProblems(server, pages({ settings: heading('OUTPOST_DB_URL') })), [
    'The setting OUTPOST_SPOOL has no heading in /docs/reference/configuration/',
    'The Tool list_issues has no heading in /docs/reference/agent-tools/',
    'The Scope telemetry:read has no heading in /docs/reference/scopes/',
  ]);
});

test('a heading for a setting, Tool or Scope the server does not have is reported', () => {
  const stale = {
    settings: documented.settings + heading('OUTPOST_GONE'),
    tools: documented.tools + heading('get_event_raw'),
    scopes: documented.scopes + heading('issues:read'),
  };
  assert.deepEqual(coverageProblems(server, pages(stale)), [
    '/docs/reference/configuration/ documents the setting OUTPOST_GONE, which the server does not have',
    '/docs/reference/agent-tools/ documents the Tool get_event_raw, which the server does not have',
    '/docs/reference/scopes/ documents the Scope issues:read, which the server does not have',
  ]);
});

test('a heading that only mentions code is prose', () => {
  const prose = { ...documented, tools: documented.tools + '<h2>What <code>caveats</code> means</h2>' };
  assert.deepEqual(coverageProblems(server, pages(prose)), []);
});

test('a missing Reference page is reported', () => {
  const built = pages(documented);
  built.pages.delete('/docs/reference/scopes/');
  assert.deepEqual(coverageProblems(server, built), ['There is no page /docs/reference/scopes/']);
});

test('the internal self-monitoring settings need no heading (ADR-0061)', () => {
  const internal = { ...server, applicationYaml: server.applicationYaml + '\ndsn: ${OUTPOST_SELF_MONITORING_UI_DSN:}' };
  assert.deepEqual(coverageProblems(internal, pages(documented)), []);
});
