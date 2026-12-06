import type { Rule } from 'eslint';

import { isToolDirective } from './directive.ts';
import { noRawResourceValue } from './no-raw-resource-value.ts';

const noComments: Rule.RuleModule = {
  meta: {
    type: 'suggestion',
    docs: { description: 'Disallow code comments (ADR-0031).' },
    messages: {
      comment:
        'Comments are banned (ADR-0031). Move a decision into an ADR, a debt into an issue, or the meaning into a name or a test. See the /delete-comment skill.',
    },
    schema: [],
  },
  create(context) {
    const source = context.sourceCode;
    return {
      Program() {
        for (const comment of source.getAllComments()) {
          if ((comment.type as string) === 'Shebang') continue;
          if (isToolDirective(source.getText(comment as never))) continue;
          context.report({ loc: comment.loc!, messageId: 'comment' });
        }
      },
    };
  },
};

export default {
  meta: { name: 'outpost' },
  rules: { 'no-comments': noComments, 'no-raw-resource-value': noRawResourceValue },
};
