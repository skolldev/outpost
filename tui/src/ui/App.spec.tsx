import type { IncomingMessage, ServerResponse } from 'node:http';
import { json } from 'node:stream/consumers';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { trustNodeAndOperatingSystem } from '../net/certificates.js';
import { HttpClient } from '../net/http-client.js';
import type { SignIn, StartingPoint } from '../sign-in.js';
import { httpServer } from '../testing/servers.js';
import { openTerminal, type Terminal } from '../testing/terminal.js';
import type { Issue, IssuePeek, IssueStatus } from '../tui-api.js';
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
  mayChangeStatus: true,
  peeks: new Map<number, Partial<IssuePeek>>(),
  statuses: new Map<number, IssueStatus>(),
  changes: [] as string[],
  refuseChangesWith: undefined as number | undefined,
  answerIsLost: false,
  beforeChange: () => Promise.resolve(),
};

const NO_BROWSER_URL = 'Open this in a browser:';

let url: string;
let saved: SignIn[];
let opened: string[];
let hasBrowser: boolean;
let whileOpening: () => Promise<void>;

function issue(id: number, title: string, more: Partial<Issue> = {}): Issue {
  return {
    id,
    project_id: 1,
    title,
    level: 'error',
    event_count: 1_234,
    last_seen: new Date(Date.now() - 180_000 - id * 100).toISOString(),
    ...more,
  };
}

function peekOf(id: number): IssuePeek {
  return {
    id,
    message: `message of ${id}`,
    culprit: null,
    event_count: 1,
    users_affected: 0,
    first_seen: new Date(Date.now() - 3 * 86_400_000).toISOString(),
    last_seen: new Date(Date.now() - 180_000).toISOString(),
    environments: [],
    release: null,
    trace_id: null,
    in_app_frames: [],
    ...outpost.peeks.get(id),
  };
}

async function changeStatus(
  id: number,
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  const { status } = (await json(request)) as { status: IssueStatus };
  outpost.changes.push(`${id} ${status}`);
  await outpost.beforeChange();
  if (outpost.refuseChangesWith) {
    response.writeHead(outpost.refuseChangesWith).end();
    return;
  }
  const previous_status = outpost.statuses.get(id) ?? 'unresolved';
  outpost.statuses.set(id, status);
  if (outpost.answerIsLost) {
    response.destroy();
    return;
  }
  response.end(JSON.stringify({ status, previous_status }));
}

function answer(request: IncomingMessage, response: ServerResponse): void {
  const issueId = Number(/^\/api\/tui\/issues\/(\d+)$/.exec(request.url ?? '')?.[1]);
  const token = request.headers.authorization?.replace('Bearer ', '');
  if (outpost.failWith) {
    response.writeHead(outpost.failWith).end();
  } else if (token && outpost.expired.has(token)) {
    response
      .writeHead(401, { 'www-authenticate': 'Bearer error_description="The access token expired"' })
      .end();
  } else if (token !== TOKEN) {
    response.writeHead(401, { 'www-authenticate': 'Bearer' }).end();
  } else if (issueId && request.method === 'PATCH') {
    void changeStatus(issueId, request, response);
  } else if (issueId) {
    response.end(JSON.stringify(peekOf(issueId)));
  } else if (request.url === '/api/tui/projects') {
    response.end(JSON.stringify([{ id: 1, slug: 'shop', name: 'Shop API' }]));
  } else if (request.url === '/api/tui/issues?status=unresolved') {
    response.end(
      JSON.stringify({
        issues: outpost.issues.filter(
          ({ id }) => (outpost.statuses.get(id) ?? 'unresolved') === 'unresolved',
        ),
        has_more: outpost.hasMore,
        can_change_status: outpost.mayChangeStatus,
      }),
    );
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
    refreshEveryMs?: number;
  } = {},
): Terminal {
  return openTerminal(
    <ColorEnabled value={options.color ?? true}>
      <App
        start={start}
        tokenComesFromVariable={options.fromVariable ?? false}
        http={new HttpClient({ env: {}, trust: trustNodeAndOperatingSystem(() => []) })}
        save={options.save ?? ((signIn) => Promise.resolve(void saved.push(signIn)))}
        openInBrowser={(page) => {
          if (hasBrowser) {
            opened.push(page);
          }
          return whileOpening().then(() => hasBrowser);
        }}
        refreshEveryMs={options.refreshEveryMs ?? 100}
      />
    </ColorEnabled>,
    options,
  );
}

function holdChanges(): () => void {
  let release: (() => void) | undefined;
  const held = new Promise<void>((resolve) => (release = resolve));
  outpost.beforeChange = () => held;
  return () => release?.();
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
    mayChangeStatus: true,
    peeks: new Map(),
    statuses: new Map(),
    changes: [],
    refuseChangesWith: undefined,
    answerIsLost: false,
    beforeChange: () => Promise.resolve(),
  });
  saved = [];
  opened = [];
  hasBrowser = true;
  whileOpening = () => Promise.resolve();
  url = (await httpServer(answer)).origin;
});

describe('signing in', () => {
  it('asks for the URL and a token, saves them and shows the Issues', async () => {
    const terminal = open({});
    await terminal.shows('Which Outpost do you want to watch?');

    await terminal.press(url);
    await terminal.press('\r');
    await terminal.shows(`${url}/settings/api-tokens?preset=tui`);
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

    expect(opened).toEqual([`${url}/settings/api-tokens?preset=tui`]);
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
    for (const key of [
      '↓ or j',
      '↑ or k',
      'Enter',
      'o ',
      't ',
      'r or e',
      'm ',
      'u ',
      '?',
      'q or Ctrl+C',
    ]) {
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

async function peeking(options: Parameters<typeof open>[1] = {}): Promise<Terminal> {
  const terminal = open({ url, token: TOKEN }, options);
  await terminal.shows('Cart is empty');
  await terminal.press('j');
  await terminal.press('\r');
  await terminal.shows('In-app frames');
  return terminal;
}

describe('the peek', () => {
  it('shows what it takes to judge an Issue', async () => {
    outpost.peeks.set(2, {
      message: 'TypeError: cart is empty\nwhile paying',
      culprit: 'CartService.pay',
      event_count: 1_234,
      users_affected: 37,
      environments: ['production', 'staging'],
      release: 'shop@2.1.0',
      in_app_frames: [
        { file: 'src/cart/pay.ts', line: 42 },
        { file: 'src/native.ts', line: null },
      ],
    });

    const frame = (await peeking()).frame();

    expect(frame).toContain('TypeError: cart is empty');
    expect(frame).toContain('while paying');
    expect(frame).toMatch(/Culprit +CartService\.pay/);
    expect(frame).toMatch(/Events +1\.2K, affecting 37 Application Users/);
    expect(frame).toMatch(/Seen +first 3d ago, last 3m ago/);
    expect(frame).toMatch(/Environments +production, staging/);
    expect(frame).toMatch(/Release +shop@2\.1\.0/);
    expect(frame).toMatch(/^ +src\/cart\/pay\.ts:42$/m);
    expect(frame).toMatch(/^ +src\/native\.ts$/m);
    expect(frame).not.toContain('Checkout failed');
  });

  it('says when no frame is in-app', async () => {
    expect((await peeking()).frame()).toContain('The latest Event has no in-app frames.');
  });

  it('keeps the line number of a path longer than the terminal', async () => {
    outpost.peeks.set(2, {
      in_app_frames: [{ file: `${'deep/'.repeat(30)}pay.ts`, line: 42 }],
    });

    expect((await peeking({ columns: 60 })).frame()).toMatch(/…\S*deep\/pay\.ts:42$/m);
  });

  it.each([24, 15])('fits %i rows, whatever the message', async (rows) => {
    outpost.peeks.set(2, {
      message: `${'endless '.repeat(500)}\n`.repeat(50),
      release: 'v1',
      trace_id: 'abc',
      in_app_frames: [1, 2, 3].map((line) => ({ file: 'pay.ts', line })),
    });

    const frame = (await peeking({ rows, columns: 80 })).frame();

    expect(frame.split('\n').length).toBeLessThan(rows);
    expect(frame).toContain('endless');
    expect(frame).toMatch(/Release +v1/);
    expect(frame).toContain('pay.ts:3');
    expect(frame).toContain('Esc returns');
  });

  it('wraps a message in wide characters without losing any', async () => {
    const message = Array.from({ length: 70 }, (_, i) => String.fromCodePoint(0x4e00 + i)).join('');
    outpost.peeks.set(2, { message });

    const frame = (await peeking({ columns: 80 })).frame();

    expect(frame.replace(/\s/g, '')).toContain(message);
  });

  it('draws a hostile Event as plain text', async () => {
    const hostile = '\x1b]0;owned\x07\x1b[2Jsafe\x9b31m';
    outpost.peeks.set(2, {
      message: hostile,
      culprit: hostile,
      release: hostile,
      environments: [hostile],
      in_app_frames: [{ file: hostile, line: 1 }],
    });

    const terminal = await peeking({ color: false });

    expect(terminal.raw()).not.toMatch(/\x1b\[2J|\x1b\]|[\x07\x9b]/);
    expect(terminal.frame()).not.toContain('owned');
    expect(terminal.frame()).toContain('safe:1');
  });

  it('returns to the same selection with Escape, also after a refresh', async () => {
    const terminal = await peeking();
    outpost.issues = [issue(9, 'Brand new'), ...outpost.issues];
    await terminal.shows('4 unresolved Issues');
    await terminal.press('j');

    await terminal.press(ESCAPE);

    expect(selectedLine(terminal)).toContain('Cart is empty');
    expect(terminal.frame()).not.toContain('In-app frames');
  });

  it('closes the list of keys first', async () => {
    const terminal = await peeking();
    await terminal.press('?');
    expect(terminal.frame()).not.toContain('In-app frames');

    await terminal.press(ESCAPE);
    expect(terminal.frame()).toContain('In-app frames');
  });

  it('says why when it cannot load, and recovers', async () => {
    const terminal = open({ url, token: TOKEN });
    await terminal.shows('Checkout failed');
    outpost.failWith = 503;
    await terminal.press('\r');
    await terminal.shows('answered with an error (503)');

    outpost.failWith = undefined;

    await terminal.shows('message of 1');
  });

  it('does nothing without an Issue', async () => {
    outpost.issues = [];
    const terminal = open({ url, token: TOKEN });
    await terminal.shows('No unresolved Issues.');

    for (const key of ['\r', 'o', 'r', 'm']) {
      await terminal.press(key);
    }

    expect(terminal.frame()).toContain('No unresolved Issues.');
    expect(opened).toEqual([]);
    expect(outpost.changes).toEqual([]);
  });
});

describe('opening the browser', () => {
  it('opens the selected Issue from the list and from the peek', async () => {
    const terminal = open({ url, token: TOKEN });
    await terminal.shows('Checkout failed');
    await terminal.press('o');
    await terminal.press('j');
    await terminal.press('\r');
    await terminal.press('o');

    expect(opened).toEqual([`${url}/issues/1`, `${url}/issues/2`]);
    expect(terminal.frame()).not.toContain(NO_BROWSER_URL);
  });

  it('opens the Trace of the latest Event', async () => {
    outpost.peeks.set(2, { trace_id: 'abc/../1' });
    const terminal = await peeking();
    expect(terminal.frame()).toMatch(/Trace +t opens it/);

    await terminal.press('t');

    expect(opened).toEqual([`${url}/traces/abc%2F..%2F1`]);
  });

  it('offers no Trace when there is none', async () => {
    const terminal = await peeking();
    expect(terminal.frame()).not.toMatch(/Trace +t opens it/);

    await terminal.press('t');

    expect(opened).toEqual([]);
  });

  it('shows the whole URL where no browser can be opened', async () => {
    hasBrowser = false;
    outpost.peeks.set(2, { trace_id: 'abc' });
    const terminal = await peeking();

    await terminal.press('o');
    await terminal.shows(`${NO_BROWSER_URL} ${url}/issues/2`);
    await terminal.press('t');
    await terminal.shows(`${NO_BROWSER_URL} ${url}/traces/abc`);
  });
});

describe('changing Issue status', () => {
  it.each([
    ['r', 'resolved', 'Resolved'],
    ['e', 'resolved', 'Resolved'],
    ['m', 'muted', 'Muted'],
  ])('%s makes the Issue %s at once', async (key, status, said) => {
    const terminal = open({ url, token: TOKEN });
    await terminal.shows('Checkout failed');

    await terminal.press('j');
    await terminal.press(key);

    expect(terminal.frame()).toContain('r resolves · m mutes');
    await terminal.shows(`${said} “Cart is empty”. u undoes it.`);
    expect(outpost.changes).toEqual([`2 ${status}`]);
    await terminal.shows('2 unresolved Issues');
    expect(selectedLine(terminal)).toContain('Timeout');
  });

  it('takes the Issue out before Outpost has answered', async () => {
    const letAnswer = holdChanges();
    const terminal = open({ url, token: TOKEN });
    await terminal.shows('Checkout failed');

    await terminal.press('r');

    await terminal.shows('Resolving “Checkout failed”…');
    expect(selectedLine(terminal)).toContain('Cart is empty');
    expect(terminal.frame()).toContain('2 unresolved Issues');
    letAnswer();
    await terminal.shows('Resolved “Checkout failed”.');
  });

  it('acts from the peek too and returns to the list', async () => {
    const terminal = await peeking();

    await terminal.press('m');

    await terminal.shows('Muted “Cart is empty”.');
    expect(terminal.frame()).not.toContain('In-app frames');
    expect(outpost.changes).toEqual(['2 muted']);
  });

  it('undoes the last change, then the one before it', async () => {
    outpost.statuses.set(2, 'unresolved');
    const terminal = open({ url, token: TOKEN });
    await terminal.shows('Checkout failed');
    await terminal.press('r');
    await terminal.shows('Resolved “Checkout failed”');
    await terminal.press('m');
    await terminal.shows('Muted “Cart is empty”');

    await terminal.press('u');
    await terminal.shows('“Cart is empty” is unresolved again.');
    await terminal.shows('2 unresolved Issues');
    await terminal.press('u');
    await terminal.shows('“Checkout failed” is unresolved again.');
    await terminal.shows('3 unresolved Issues');
    await terminal.press('u');
    await terminal.shows('Nothing to undo.');

    expect(outpost.changes).toEqual(['1 resolved', '2 muted', '2 unresolved', '1 unresolved']);
  });

  it('restores the status the Issue really had, not the one the list showed', async () => {
    const terminal = open({ url, token: TOKEN }, { refreshEveryMs: 60_000 });
    await terminal.shows('Checkout failed');
    outpost.statuses.set(1, 'muted');

    await terminal.press('r');
    await terminal.shows('Resolved “Checkout failed”');
    await terminal.press('u');

    await terminal.shows('“Checkout failed” is muted again.');
    expect(outpost.changes).toEqual(['1 resolved', '1 muted']);
    expect(terminal.frame()).toContain('2 unresolved Issues');
  });

  it('waits for the change it undoes', async () => {
    const letAnswer = holdChanges();
    const terminal = open({ url, token: TOKEN });
    await terminal.shows('Checkout failed');
    await terminal.press('r');
    await terminal.press('u');
    expect(outpost.changes).toEqual(['1 resolved']);

    letAnswer();

    await terminal.shows('“Checkout failed” is unresolved again.');
    expect(outpost.changes).toEqual(['1 resolved', '1 unresolved']);
  });

  it('puts the Issue back and says why when the change fails', async () => {
    const terminal = open({ url, token: TOKEN });
    await terminal.shows('Checkout failed');
    await terminal.press('r');
    await terminal.shows('Resolved “Checkout failed”');
    outpost.refuseChangesWith = 503;

    await terminal.press('m');

    await terminal.shows('Could not mute “Cart is empty”');
    expect(terminal.frame()).toContain('answered with an error (503)');
    expect(terminal.frame()).toContain('2 unresolved Issues');
    outpost.refuseChangesWith = undefined;
    await terminal.press('u');
    await terminal.shows('“Checkout failed” is unresolved again.');
  });

  it('puts back an Issue that the last answer from Outpost did not list', async () => {
    const terminal = open({ url, token: TOKEN }, { refreshEveryMs: 400 });
    await terminal.shows('Checkout failed');
    await terminal.press('r');
    await new Promise((resolve) => setTimeout(resolve, 500));
    await terminal.press('u');
    await terminal.shows('“Checkout failed” is unresolved again.');
    await terminal.press('k');
    outpost.refuseChangesWith = 503;

    await terminal.press('m');

    await terminal.shows('Could not mute “Checkout failed”');
    expect(terminal.frame()).toContain('3 unresolved Issues');
  });

  it('undoes a change that only looked as if it had failed the first time', async () => {
    const terminal = open({ url, token: TOKEN }, { refreshEveryMs: 60_000 });
    await terminal.shows('Checkout failed');
    outpost.answerIsLost = true;
    await terminal.press('r');
    await terminal.shows('Could not resolve “Checkout failed”');
    outpost.answerIsLost = false;
    await terminal.press('k');

    await terminal.press('r');
    await terminal.shows('Resolved “Checkout failed”');
    await terminal.press('u');

    await terminal.shows('“Checkout failed” is unresolved again.');
    expect(outpost.statuses.get(1)).toBe('unresolved');
  });

  it('keeps saying why a change failed while others succeed, until Escape', async () => {
    const terminal = open({ url, token: TOKEN });
    await terminal.shows('Checkout failed');
    outpost.refuseChangesWith = 404;
    await terminal.press('r');
    await terminal.shows('Could not resolve “Checkout failed”. Outpost no longer has this Issue.');
    outpost.refuseChangesWith = undefined;

    await terminal.press('m');
    await terminal.shows('Muted “Cart is empty”');
    expect(terminal.frame()).toContain('Could not resolve “Checkout failed”');

    await terminal.press(ESCAPE);
    expect(terminal.frame()).not.toContain('Could not resolve');
  });

  it('forgets a failure once the Issue is tried again', async () => {
    const terminal = open({ url, token: TOKEN });
    await terminal.shows('Checkout failed');
    outpost.refuseChangesWith = 404;
    await terminal.press('r');
    await terminal.shows('Could not resolve “Checkout failed”');
    outpost.refuseChangesWith = undefined;
    await terminal.press('k');

    await terminal.press('r');

    await terminal.shows('Resolved “Checkout failed”');
    expect(terminal.frame()).not.toContain('Could not resolve');
  });

  it('is not talked over by a browser that opens slowly', async () => {
    let finishOpening: (() => void) | undefined;
    whileOpening = () => new Promise((resolve) => (finishOpening = resolve));
    const terminal = open({ url, token: TOKEN });
    await terminal.shows('Checkout failed');
    await terminal.press('o');
    await terminal.press('r');
    await terminal.shows('Resolved “Checkout failed”');

    finishOpening?.();
    await terminal.press('j');

    expect(terminal.frame()).toContain('Resolved “Checkout failed”');
    expect(terminal.frame()).not.toContain('Opened in the browser.');
  });

  it('can try a failed undo again', async () => {
    const terminal = open({ url, token: TOKEN });
    await terminal.shows('Checkout failed');
    await terminal.press('r');
    await terminal.shows('Resolved “Checkout failed”');
    outpost.refuseChangesWith = 404;
    await terminal.press('u');
    await terminal.shows(
      'Could not undo the change to “Checkout failed”. Outpost no longer has this Issue.',
    );
    expect(terminal.frame()).toContain('2 unresolved Issues');

    outpost.refuseChangesWith = undefined;
    await terminal.press('u');

    await terminal.shows('“Checkout failed” is unresolved again.');
  });

  it('finishes a change before it quits, and quits at once when asked twice', async () => {
    const letAnswer = holdChanges();
    const terminal = open({ url, token: TOKEN });
    await terminal.shows('Checkout failed');
    const exited = vi.fn();
    void terminal.exited().then(exited);

    await terminal.press('r');
    await terminal.press('q');
    expect(exited).not.toHaveBeenCalled();
    expect(terminal.frame()).toContain('Finishing the last change. q quits now.');
    letAnswer();
    await expect.poll(() => exited.mock.calls.length).toBe(1);

    holdChanges();
    const impatient = open({ url, token: TOKEN });
    await impatient.shows('Cart is empty');
    const exitedToo = vi.fn();
    void impatient.exited().then(exitedToo);
    await impatient.press('r');
    await impatient.press('q');
    await impatient.press('q');
    await expect.poll(() => exitedToo.mock.calls.length).toBe(1);
  });

  it('finishes an undo that still waits for its change before it quits', async () => {
    const letAnswer = holdChanges();
    const terminal = open({ url, token: TOKEN });
    await terminal.shows('Checkout failed');
    const changesWhenExited = terminal.exited().then(() => [...outpost.statuses]);

    await terminal.press('r');
    await terminal.press('u');
    await terminal.press('q');
    letAnswer();

    expect(await changesWhenExited).toEqual([[1, 'unresolved']]);
  });

  it('stays open and says why when the change it waits for fails', async () => {
    const letAnswer = holdChanges();
    outpost.refuseChangesWith = 503;
    const terminal = open({ url, token: TOKEN });
    await terminal.shows('Checkout failed');
    const exited = vi.fn();
    void terminal.exited().then(exited);

    await terminal.press('r');
    await terminal.press('q');
    letAnswer();

    await terminal.shows('Could not resolve “Checkout failed”');
    expect(exited).not.toHaveBeenCalled();
  });

  it('ignores the keys while the list of keys is open or Ctrl is held', async () => {
    const terminal = open({ url, token: TOKEN });
    await terminal.shows('Checkout failed');

    await terminal.press('\x12');
    await terminal.press('?');
    for (const key of ['r', 'm', 'o', '\r']) {
      await terminal.press(key);
    }
    await terminal.press('?');

    expect(outpost.changes).toEqual([]);
    expect(opened).toEqual([]);
    expect(terminal.frame()).toContain('3 unresolved Issues');
  });

  it('is offered to a token that may change status', async () => {
    const terminal = open({ url, token: TOKEN });
    await terminal.shows('Checkout failed');

    await terminal.press('?');

    expect(terminal.frame()).toMatch(/Resolve[^]*Mute[^]*Undo/);
  });

  it('is not offered to a token that may only read', async () => {
    outpost.mayChangeStatus = false;
    const terminal = await peeking();

    for (const key of ['r', 'e', 'm', 'u']) {
      await terminal.press(key);
    }
    expect(terminal.frame()).toContain('In-app frames');
    expect(terminal.frame()).not.toMatch(/resolves|mutes/);
    await terminal.press('?');

    expect(terminal.frame()).toContain('Enter');
    expect(terminal.frame()).not.toMatch(/Resolve|Mute|Undo/);
    expect(outpost.changes).toEqual([]);
  });

  it('asks for a token again when Outpost refuses it', async () => {
    const terminal = open({ url, token: TOKEN }, { refreshEveryMs: 60_000 });
    await terminal.shows('Checkout failed');
    outpost.expired.add(TOKEN);

    await terminal.press('r');

    await terminal.shows('This API Token has expired.');
    expect(terminal.frame()).toContain('Paste an API Token');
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
