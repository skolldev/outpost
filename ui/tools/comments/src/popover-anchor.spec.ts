import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

const ui = fileURLToPath(new URL('../../..', import.meta.url));
const eslint = new ESLint({ cwd: ui });

const UNANCHORED = /opened through \[state\]/;

async function messages(text: string, filePath: string): Promise<string[]> {
  const [result] = await eslint.lintText(text, { filePath: `${ui}/${filePath}` });
  return (result?.messages ?? []).map((message) => message.message);
}

describe('a popover opened through [state]', () => {
  it('must name the element it opens under', async () => {
    const found = await messages(
      `<hlm-popover [state]="open() ? 'open' : 'closed'"><button hlmPopoverTrigger>Add</button></hlm-popover>`,
      'src/app/example.html',
    );

    expect(found).toEqual([expect.stringMatching(UNANCHORED)]);
  });

  it('passes once it binds attachTo', async () => {
    const found = await messages(
      `<hlm-popover [state]="open() ? 'open' : 'closed'" [attachTo]="trigger"><button #trigger hlmPopoverTrigger>Add</button></hlm-popover>`,
      'src/app/example.html',
    );

    expect(found).toEqual([]);
  });

  it('leaves a popover opened only by its trigger alone', async () => {
    const found = await messages(
      `<hlm-popover><button hlmPopoverTrigger>Add</button></hlm-popover>`,
      'src/app/example.html',
    );

    expect(found).toEqual([]);
  });

  it('applies to the attribute form and to inline templates', async () => {
    const found = await messages(
      `import { Component } from '@angular/core';

@Component({
  selector: 'app-example',
  template: \`<div hlmPopover [state]="state"><button hlmPopoverTrigger>Add</button></div>\`,
})
export class Example {
  state = 'closed' as const;
}
`,
      'src/app/example.ts',
    );

    expect(found).toEqual([expect.stringMatching(UNANCHORED)]);
  });
});
