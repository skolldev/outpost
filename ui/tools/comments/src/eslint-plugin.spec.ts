import { RuleTester } from 'eslint';
import { afterAll, describe, it } from 'vitest';

import plugin from './eslint-plugin.ts';

RuleTester.afterAll = afterAll;
RuleTester.describe = describe;
RuleTester.it = it;

new RuleTester().run('no-comments', plugin.rules['no-comments'], {
  valid: [
    'const a = 1;',
    "const a = '// not a comment';",
    '// eslint-disable-next-line no-unused-vars\nconst a = 1;',
    '/* eslint no-console: off */\nconsole.log(1);',
    '// @ts-check\nconst a = 1;',
    '#!/usr/bin/env node\nconst a = 1;',
  ],
  invalid: [
    { code: '// why\nconst a = 1;', errors: [{ messageId: 'comment' }] },
    { code: '/** Doc. */\nfunction f() {}', errors: [{ messageId: 'comment' }] },
    { code: 'const a = 1; /* why */ // and why', errors: 2 },
  ],
});
