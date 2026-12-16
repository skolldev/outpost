import type { IncomingMessage, ServerResponse } from 'node:http';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { trustNodeAndOperatingSystem } from '../net/certificates.js';
import { HttpClient } from '../net/http-client.js';
import type { SignIn, StartingPoint } from '../sign-in.js';
import { httpServer } from '../testing/servers.js';
import { openTerminal, type Terminal } from '../testing/terminal.js';
import type { Issue } from '../tui-api.js';
import { App } from './App.js';
import { ColorEnabled } from './color.js';

const TOKEN = 'outpost_good';
const DOWN = '\x1b[B';
const UP = '\x1b[A';
const ESCAPE = '\x1b';

const outpost = {
  issues: [] as Issue[],
  hasMore: false,
  expired: new Set<string>(),
  failWith: undefined as number | undefined,
};

let url: string;
let saved: SignIn[];
let opened: string[];

function issue(id: number, title: string, more: Partial<Issue> = {}): Issue {
  return {
    id,
    project_id: 1,
    title,
    level: 'error',
    event_count: 1_234,
    last_seen: new Date(Date.now() - 180_000).toISOString(),
    ...more,
  };
}

function answer(request: IncomingMessage, response: ServerResponse): void {
  const token = request.headers.authorization?.replace('Bearer ', '');
  if (outpost.failWith) {
    response.writeHead(outpost.failWith).end();
  } else if (token && outpost.expired.has(token)) {
    response
      .writeHead(401, { 'www-authenticate': 'Bearer error_description="The access token expired"' })
      .end();
  } else if (token !== TOKEN) {
    response.writeHead(401, { 'www-authenticate': 'Bearer' }).end();
  } else if (request.url === '/api/tui/projects') {
    response.end(JSON.stringify([{ id: 1, slug: 'shop', name: 'Shop API' }]));
  } else if (request.url === '/api/tui/issues?status=unresolved') {
    response.end(JSON.stringify({ issues: outpost.issues, has_more: outpost.hasMore }));
  } else {
    response.end(JSON.stringify({ outpost_version: '1.2.3' }));
  }
}

function open(
  start: StartingPoint,
  options: {
    fromVariable?: boolean;
    color?: boolean;
    save?: (signIn: SignIn) => Promise<void>;
    columns?: number;
    rows?: number;
  } = {},
): Terminal {
  return openTerminal(
    <ColorEnabled value={options.color ?? true}>
      <App
        start={start}
        tokenComesFromVariable={options.fromVariable ?? false}
        http={new HttpClient({ env: {}, trust: trustNodeAndOperatingSystem(() => []) })}
        save={options.save ?? ((signIn) => Promise.resolve(void saved.push(signIn)))}
        openInBrowser={(page) => opened.push(page)}
        refreshEveryMs={100}
      />
    </ColorEnabled>,
    options,
  );
}

function selectedLine(terminal: Terminal): string | undefined {
  return terminal
    .frame()
    .split('\n')
    .find((line) => line.startsWith('›'));
}

beforeEach(async () => {
  Object.assign(outpost, {
    issues: [issue(1, 'Checkout failed'), issue(2, 'Cart is empty'), issue(3, 'Timeout')],
    hasMore: false,
    expired: new Set(),
    failWith: undefined,
  });
  saved = [];
  opened = [];
  url = (await httpServer(answer)).origin;
});

describe('signing in', () => {
  it('asks for the URL and a token, saves them and shows the Issues', async () => {
    const terminal = open({});
    await terminal.shows('Which Outpost do you want to watch?');

    await terminal.press(url);
    await terminal.press('\r');
    await terminal.shows(`${url}/settings/api-tokens`);
    expect(saved).toEqual([]);
    await terminal.press(`\x1b[200~ ${TOKEN}\n\x1b[201~`);
    expect(terminal.frame()).toContain(`API Token: ${'•'.repeat(TOKEN.length)}`);
    expect(terminal.frame()).not.toContain(TOKEN);
    await terminal.press('\r');

    await terminal.shows('Checkout failed');
    expect(saved).toEqual([{ url, token: TOKEN }]);
  });

  it('asks only for the URL when OUTPOST_TOKEN is set, and does not save that token', async () => {
    const terminal = open({ token: TOKEN }, { fromVariable: true });

    await terminal.press(url);
    await terminal.press('\r');

    await terminal.shows('Checkout failed');
    expect(saved).toEqual([{ url }]);
  });

  it('opens the token page on request', async () => {
    const terminal = open({ url });

    await terminal.press('\r');

    expect(opened).toEqual([`${url}/settings/api-tokens`]);
  });

  it('keeps a refused token out of the file and says why', async () => {
    const terminal = open({ url });

    await terminal.press('outpost_wrong');
    await terminal.press('\r');

    await terminal.shows('Outpost does not know this API Token.');
    expect(saved).toEqual([]);
  });

  it('stays on the URL when nothing like Outpost answers there', async () => {
    const other = await httpServer((_, response) => response.end('<html>'));
    const terminal = open({});

    await terminal.press('ftp://outpost.test');
    await terminal.press('\r');
    await terminal.shows('That is not a URL.');
    await terminal.press('\x15');
    await terminal.press(other.origin);
    await terminal.press('\r');

    await terminal.shows('not like an Outpost this program can use');
    expect(terminal.frame()).toContain('Which Outpost do you want to watch?');
  });

  it('goes back to the URL with Escape', async () => {
    const terminal = open({ url });

    await terminal.press(ESCAPE);

    await terminal.shows('Which Outpost do you want to watch?');
  });

  it('says when the sign-in could not be saved', async () => {
    const terminal = open({ url }, { save: () => Promise.reject(new Error('disk is full')) });

    await terminal.press(TOKEN);
    await terminal.press('\r');

    await terminal.shows('disk is full');
  });

  it('returns to the token step when the token expires while watching', async () => {
    const terminal = open({ url, token: TOKEN });
    await terminal.shows('Checkout failed');

    outpost.expired.add(TOKEN);

    await terminal.shows('This API Token has expired.');
    expect(terminal.frame()).toContain('Paste an API Token');
    expect(terminal.frame()).not.toContain('OUTPOST_TOKEN');
  });

  it('points at OUTPOST_TOKEN when that is the refused one', async () => {
    const terminal = open({ url, token: 'outpost_revoked' }, { fromVariable: true });

    await terminal.shows('may have been revoked');
    await terminal.shows('from OUTPOST_TOKEN');
  });
});

describe('the Issue list', () => {
  it('shows title, level as a word, Project, event count and last seen', async () => {
    const terminal = open({ url, token: TOKEN });

    await terminal.shows('3 unresolved Issues');
    expect(selectedLine(terminal)).toMatch(/^› error +Checkout failed +Shop API +1\.2K +3m ago$/);
    expect(terminal.frame()).toContain('live');
  });

  it('says when it shows only the most recent ones', async () => {
    outpost.hasMore = true;

    await open({ url, token: TOKEN }).shows('3 most recently seen unresolved Issues');
  });

  it('says when there are none', async () => {
    outpost.issues = [];

    await open({ url, token: TOKEN }).shows('No unresolved Issues.');
  });

  it.each([
    ['arrows', DOWN, UP],
    ['j and k', 'j', 'k'],
  ])('moves with %s', async (_, down, up) => {
    const terminal = open({ url, token: TOKEN });
    await terminal.shows('Checkout failed');

    await terminal.press(down);
    await terminal.press(down);
    expect(selectedLine(terminal)).toContain('Timeout');
    await terminal.press(up);
    expect(selectedLine(terminal)).toContain('Cart is empty');
  });

  it('refreshes by itself and keeps the selected Issue selected', async () => {
    const terminal = open({ url, token: TOKEN });
    await terminal.shows('Checkout failed');
    await terminal.press('j');

    outpost.issues = [issue(9, 'Brand new'), ...outpost.issues];

    await terminal.shows('Brand new');
    expect(selectedLine(terminal)).toContain('Cart is empty');
  });

  it('scrolls a list longer than the screen', async () => {
    outpost.issues = Array.from({ length: 30 }, (_, i) => issue(i + 1, `Number ${i + 1}.`));
    const terminal = open({ url, token: TOKEN }, { rows: 10 });
    await terminal.shows('Number 1.');
    expect(terminal.frame()).not.toContain('Number 30.');

    for (let i = 0; i < 29; i++) {
      await terminal.press('j');
    }

    expect(selectedLine(terminal)).toContain('Number 30.');
    expect(terminal.frame()).not.toContain('Number 1.');
    expect(terminal.frame().split('\n').length).toBeLessThan(10);
  });

  it('keeps every Issue on one line in a narrow terminal', async () => {
    outpost.issues = [issue(1, 'A title much longer than fits '.repeat(5)), issue(2, 'Second')];
    const terminal = open({ url, token: TOKEN }, { columns: 50 });

    await terminal.shows('Second');
    const lines = terminal.frame().split('\n');
    expect(lines.findIndex((line) => line.includes('Second'))).toBe(
      lines.findIndex((line) => line.startsWith('›')) + 1,
    );
    expect(selectedLine(terminal)).toMatch(/3m ago$/);
  });

  it('lists every key with ? and hides them again', async () => {
    const terminal = open({ url, token: TOKEN });
    await terminal.shows('Checkout failed');

    await terminal.press('?');
    for (const key of ['↓ or j', '↑ or k', '?', 'q or Ctrl+C']) {
      expect(terminal.frame()).toContain(key);
    }
    expect(terminal.frame()).not.toContain('Checkout failed');
    await terminal.press('?');

    expect(terminal.frame()).toContain('Checkout failed');
  });

  it('quits with q', async () => {
    const terminal = open({ url, token: TOKEN });
    await terminal.shows('Checkout failed');
    const exited = vi.fn();
    void terminal.exited().then(exited);

    await terminal.press('q');

    await expect.poll(() => exited.mock.calls.length).toBe(1);
  });

  it('keeps the last Issues while reconnecting and recovers by itself', async () => {
    const terminal = open({ url, token: TOKEN });
    await terminal.shows('live');

    outpost.failWith = 503;
    await terminal.shows('reconnecting… last updated');
    expect(terminal.frame()).toContain('Checkout failed');
    expect(terminal.frame()).toContain('answered with an error (503)');

    outpost.failWith = undefined;
    await terminal.shows('live');
    expect(terminal.frame()).not.toContain('reconnecting');
  });

  it('draws a hostile Issue title as plain text on one line', async () => {
    outpost.issues = [
      issue(1, '\x1b[2J\x1b[1;1H\x1b]0;owned\x07pay\r\nload\x9b31m‮'),
      issue(2, 'Second'),
    ];
    const terminal = open({ url, token: TOKEN }, { color: false });

    await terminal.shows('pay load');
    expect(terminal.raw()).not.toMatch(/\x1b\[2J|\x1b\[1;1H|\x1b\]|[\x07\r\x9b]|\p{Bidi_Control}/u);
    expect(terminal.frame()).not.toContain('owned');
  });
});

describe('colour', () => {
  const RED = '\x1b[31m';
  const ANY_COLOR = /\x1b\[(3|4|9|10)\d+m/;

  it("uses the terminal's own 16 colours", async () => {
    const terminal = open({ url, token: TOKEN });

    await terminal.shows('Checkout failed');
    expect(terminal.raw()).toContain(RED);
    expect(terminal.raw()).toMatch(ANY_COLOR);
    expect(terminal.raw()).not.toMatch(/\x1b\[[34]8;/);
  });

  it('is off under NO_COLOR', async () => {
    const terminal = open({ url, token: TOKEN }, { color: false });

    await terminal.shows('Checkout failed');
    expect(terminal.raw()).not.toMatch(ANY_COLOR);
    expect(selectedLine(terminal)).toContain('Checkout failed');
  });
});
