import assert from 'node:assert/strict';
import { test } from 'node:test';
import { searchTitle } from './search-title.mjs';

test('a search title names Outpost once', () => {
  assert.equal(searchTitle('Self-Hosted Uptime Monitoring'), 'Self-Hosted Uptime Monitoring | Outpost Docs');
  assert.equal(searchTitle('Migrate from Sentry to Outpost'), 'Migrate from Sentry to Outpost');
});
