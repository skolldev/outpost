import { EventDetail, SentryEventData, StackFrame } from '../../core/models';
import { Frame, VendorRun, eventContents } from './event-contents';

function eventWith(data: SentryEventData, symbolication_status = 'symbolicated'): EventDetail {
  return {
    id: 'evt-1',
    timestamp: '2026-07-01T00:00:00Z',
    environment: 'prod',
    release: null,
    level: 'error',
    message: null,
    user_ident: null,
    trace_id: null,
    project_id: 1,
    issue_id: 1,
    exception_type: null,
    symbolication_status,
    prev_event_id: null,
    next_event_id: null,
    data,
  };
}

function contentsOf(data: SentryEventData) {
  return eventContents(eventWith(data));
}

const app = (name: string, more: StackFrame = {}): StackFrame => ({
  function: name,
  in_app: true,
  ...more,
});
const vendor = (name: string, more: StackFrame = {}): StackFrame => ({
  function: name,
  in_app: false,
  ...more,
});

function framesOf(frames: StackFrame[]) {
  return contentsOf({ exception: { values: [{ type: 'Error', stacktrace: { frames } }] } });
}

function named(row: Frame | VendorRun): string {
  return row.kind === 'frame'
    ? `${row.source.function}${row.vendor ? ' (vendor)' : ''}`
    : `${row.label}: ${row.frames.map(({ source }) => source.function).join(', ')}`;
}

describe('the stack of an Event', () => {
  it('reads newest first, the last exception of a chain at the top', () => {
    const { stacks } = contentsOf({
      exception: { values: [{ type: 'Cause' }, { type: 'Primary' }] },
    });

    expect(stacks.map(({ exception }) => exception.type)).toEqual(['Primary', 'Cause']);
  });

  it('accepts a chain sent as a bare array, and none at all', () => {
    expect(contentsOf({ exception: [{ type: 'Bare' }] }).stacks).toHaveLength(1);
    expect(contentsOf({ exception: {} }).stacks).toEqual([]);
    expect(contentsOf({}).stacks).toEqual([]);
  });

  it('folds each run of vendor frames, even a run of one, and never an in-app frame', () => {
    const { stacks } = framesOf([
      vendor('oldest'),
      app('first'),
      app('second'),
      vendor('middle'),
      vendor('newer'),
      app('newest'),
    ]);

    expect(stacks[0].rows.map(named)).toEqual([
      'newest',
      '2 vendor frames: newer, middle',
      'second',
      'first',
      '1 vendor frame: oldest',
    ]);
  });

  it('folds nothing when no frame is in-app, and marks the ones called vendor', () => {
    const { stacks } = framesOf([vendor('known'), { function: 'unknown' }]);

    expect(stacks[0].rows.map(named)).toEqual(['unknown', 'known (vendor)']);
  });

  it('numbers the source lines around the failing one', () => {
    const { stacks } = framesOf([
      app('run', {
        lineno: 12,
        pre_context: ['ten', 'eleven'],
        context_line: 'twelve',
        post_context: ['thirteen'],
      }),
      app('bare', { context_line: '' }),
      app('none'),
    ]);

    expect(stacks[0].rows.map((row) => row.kind === 'frame' && row.context)).toEqual([
      null,
      [{ no: 0, text: '', current: true }],
      [
        { no: 10, text: 'ten', current: false },
        { no: 11, text: 'eleven', current: false },
        { no: 12, text: 'twelve', current: true },
        { no: 13, text: 'thirteen', current: false },
      ],
    ]);
  });
});

describe('what is open at first', () => {
  const source = { context_line: 'code' };

  function openNames(frames: StackFrame[]): string[] {
    return framesOf(frames).openAtFirst.map((item) => named(item as Frame | VendorRun));
  }

  it('is the newest in-app frame with source, over a newer vendor one', () => {
    expect(
      openNames([app('older', source), app('newest', source), app('bare'), vendor('lib', source)]),
    ).toEqual(['newest']);
  });

  it('is the newest vendor frame with source, and its run, when no in-app frame has any', () => {
    expect(openNames([vendor('old', source), vendor('lib', source), app('bare')])).toEqual([
      '2 vendor frames: lib, old',
      'lib (vendor)',
    ]);
  });

  it('is nothing without source or without an exception', () => {
    expect(openNames([app('bare')])).toEqual([]);
    expect(contentsOf({}).openAtFirst).toEqual([]);
  });
});

describe('the breadcrumbs of an Event', () => {
  function crumb(raw: object) {
    return contentsOf({ breadcrumbs: { values: [raw] } }).breadcrumbs[0];
  }

  it('accepts a bare array, and none at all', () => {
    expect(contentsOf({ breadcrumbs: [{ message: 'a' }] }).breadcrumbs).toHaveLength(1);
    expect(contentsOf({}).breadcrumbs).toEqual([]);
  });

  it.each([
    ['epoch seconds', 1_782_864_000.5, '2026-07-01T00:00:00.500Z'],
    ['an ISO time', '2026-07-01T00:00:00Z', '2026-07-01T00:00:00.000Z'],
  ])('reads %s', (_, timestamp, iso) => {
    expect(crumb({ timestamp }).time?.toISOString()).toBe(iso);
  });

  it.each([undefined, null, 'yesterday-ish'])('has no time for %s', (timestamp) => {
    expect(crumb({ timestamp }).time).toBeNull();
  });

  it('shows the message and keeps its plain data apart', () => {
    expect(
      crumb({ category: 'fetch', message: 'GET /cart', data: { status: 500, body: {}, id: null } }),
    ).toMatchObject({
      category: 'fetch',
      text: 'GET /cart',
      data: [['status', '500']],
      expandable: true,
    });
  });

  it('shows the data as its text when there is no message', () => {
    expect(crumb({ type: 'ui', data: { from: '/a', to: '/b' } })).toMatchObject({
      category: 'ui',
      text: 'from=/a to=/b',
      data: [],
      expandable: false,
    });
  });

  it.each([
    [{ category: 'x'.repeat(14), message: 'y'.repeat(40) }, false],
    [{ category: 'x'.repeat(15) }, true],
    [{ message: 'y'.repeat(41) }, true],
    [{ data: { url: 'y'.repeat(40) } }, true],
    [{}, false],
  ])('expands only what a row cannot hold: %o', (raw, expandable) => {
    expect(crumb(raw).expandable).toBe(expandable);
  });
});

describe('the tags and contexts of an Event', () => {
  it('reads tags sent as an object or as pairs', () => {
    const pairs = [['release', '1.0']];
    expect(contentsOf({ tags: { release: '1.0' } }).tags).toEqual(pairs);
    expect(contentsOf({ tags: pairs as never }).tags).toEqual(pairs);
    expect(contentsOf({}).tags).toEqual([]);
  });

  it('lists the user, the known contexts and the request, with plain values only', () => {
    const { contexts } = contentsOf({
      user: { id: 7, geo: { city: 'Pune' } },
      contexts: {
        trace: { span_id: 'a' },
        device: { model: 'Mac' },
        runtime: { name: 'node' },
        os: {},
        browser: { name: 'Firefox', version: null },
      },
      request: { url: '/cart', method: 'GET', headers: { host: 'shop' } },
    });

    expect(contexts).toEqual([
      { name: 'user', entries: [['id', '7']] },
      { name: 'browser', entries: [['name', 'Firefox']] },
      { name: 'runtime', entries: [['name', 'node']] },
      { name: 'device', entries: [['model', 'Mac']] },
      {
        name: 'request',
        entries: [
          ['method', 'GET'],
          ['url', '/cart'],
        ],
      },
    ]);
  });

  it.each([
    [{ url: '/cart' }, [['url', '/cart']]],
    [{ method: 'GET' }, [['method', 'GET']]],
  ])('shows a request that names only %o', (request, entries) => {
    expect(contentsOf({ request }).contexts).toEqual([{ name: 'request', entries }]);
  });

  it('leaves out an empty user, a request without address, and contexts sent as null', () => {
    expect(
      contentsOf({ user: {}, request: { headers: {} }, contexts: null as never }).contexts,
    ).toEqual([]);
  });
});

it.each([[null], ['oops'], { values: ['oops', 7] }, { values: {} }, { values: null }])(
  'skips malformed lists and keeps the rest of the Event: %o',
  (malformed) => {
    const contents = contentsOf({
      exception: malformed as never,
      breadcrumbs: malformed as never,
      tags: { release: '1.0' },
    });

    expect(contents).toMatchObject({
      stacks: [],
      breadcrumbs: [],
      tags: [['release', '1.0']],
    });
  },
);

it('skips a malformed frame', () => {
  expect(framesOf([null as never, 'oops' as never, app('run')]).stacks[0].rows.map(named)).toEqual([
    'run',
  ]);
});

describe('the symbolication warning', () => {
  const missing = [{ debug_id: 'abc', abs_path: '/main.js' }];

  it.each([
    ['partial', true],
    ['missing_sourcemap', false],
  ])('names the missing source maps when the status is %s', (status, partial) => {
    const event = eventWith({ _outpost_symbolication: { status, missing } }, status);
    expect(eventContents(event).symbolication).toEqual({ partial, missing });
  });

  it('names none when the server listed none, and is absent once symbolicated', () => {
    expect(eventContents(eventWith({}, 'partial')).symbolication).toEqual({
      partial: true,
      missing: [],
    });
    expect(contentsOf({}).symbolication).toBeNull();
  });
});
