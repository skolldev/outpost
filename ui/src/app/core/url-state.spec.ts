import { computed } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';

import { param, urlPath, urlSearch, urlState } from './url-state';

const SCHEMA = {
  status: param.oneOf(['unresolved', 'resolved', ''], 'unresolved'),
  sort: param.oneOf(['last_seen', 'count'], 'last_seen'),
  release: param.string(),
  errors: param.flag(),
  min: param.number(),
  level: param.strings(),
  project: param.numbers(),
};

/** A router sitting at `url`, with every path routable so only the query string matters. */
async function at(url: string): Promise<Router> {
  TestBed.configureTestingModule({ providers: [provideRouter([{ path: '**', children: [] }])] });
  const router = TestBed.inject(Router);
  await router.navigateByUrl(url);
  return router;
}

const state = () => TestBed.runInInjectionContext(() => urlState(SCHEMA));

describe('urlState', () => {
  it('reads each param as the type its codec names', async () => {
    await at(
      '/x?status=resolved&sort=count&release=shop@2.0.0&errors=true&min=310.5&level=info&level=error&project=1&project=2',
    );

    expect(state().value()).toEqual({
      status: 'resolved',
      sort: 'count',
      release: 'shop@2.0.0',
      errors: true,
      min: 310.5,
      level: ['info', 'error'],
      project: [1, 2],
    });
  });

  it('reads an absent param as its default', async () => {
    await at('/x');

    expect(state().value()).toEqual({
      status: 'unresolved',
      sort: 'last_seen',
      release: '',
      errors: false,
      min: undefined,
      level: [],
      project: [],
    });
  });

  /** A hand-edited URL is input: what a codec cannot read must not reach a request. */
  it('reads a value it cannot use as the default', async () => {
    await at('/x?sort=p95&errors=yes&min=fast&level=&project=abc&project=3&project=');

    const value = state().value();
    expect(value.sort).toBe('last_seen');
    expect(value.errors).toBe(false);
    expect(value.min).toBeUndefined();
    expect(value.level).toEqual([]);
    expect(value.project).toEqual([3]);
  });

  /** `status=` is the Issues page's "All": present and empty, which is not the same as absent. */
  it('tells an empty choice from an absent one', async () => {
    await at('/x?status=');

    expect(state().select('status')()).toBe('');
  });

  it('writes a patch to the URL, leaving defaults out and other params alone', async () => {
    const router = await at('/x?window=a..b&sort=count');

    state().set({ status: 'resolved', sort: 'last_seen', level: ['warn', 'error'], min: 0 });

    await vi.waitFor(() =>
      expect(router.url).toBe('/x?window=a..b&status=resolved&level=warn&level=error&min=0'),
    );
  });

  it('removes a param when it is set back to nothing', async () => {
    const router = await at('/x?level=warn&errors=true&min=310&release=shop@2.0.0');

    state().set({ level: [], errors: false, min: undefined, release: '' });

    await vi.waitFor(() => expect(router.url).toBe('/x'));
  });

  it('writes an empty choice as a present, empty param', async () => {
    const router = await at('/x');

    state().set({ status: '' });

    await vi.waitFor(() => expect(router.url).toBe('/x?status='));
  });

  /** A request built from one param must not refetch because another one changed. */
  it('keeps a param’s value identical while only other params change', async () => {
    const router = await at('/x?level=info&level=error');
    const level = state().select('level');
    const before = level();

    await router.navigateByUrl('/x?level=info&level=error&status=resolved&unrelated=1');

    expect(level()).toBe(before);
  });

  it('follows the URL when it changes', async () => {
    const router = await at('/x?status=resolved');
    const status = state().select('status');

    await router.navigateByUrl('/x');

    expect(status()).toBe('unresolved');
  });

  /** What a link carries: the schema's own params, without defaults or anyone else's params. */
  it('offers the current values as query params, defaults left out', async () => {
    await at('/x?status=resolved&sort=last_seen&project=1&project=2&unrelated=1');

    expect(state().params()).toEqual({ status: 'resolved', project: ['1', '2'] });
  });

  it('adds a history entry by default and replaces it on request', async () => {
    const router = await at('/x');
    const navigate = vi.spyOn(router, 'navigate');
    const url = state();

    url.set({ sort: 'count' });
    url.set({ sort: 'count' }, { replaceUrl: true });

    expect(navigate.mock.calls[0][1]?.replaceUrl).toBeFalsy();
    expect(navigate.mock.calls[1][1]?.replaceUrl).toBe(true);
  });
});

describe('urlSearch', () => {
  // Short enough to wait out for real, long enough to observe the pause.
  const PAUSE = 20;
  const search = () => TestBed.runInInjectionContext(() => urlSearch('query', PAUSE));

  it('starts from the search in the URL', async () => {
    await at('/x?query=boom');
    const box = search();

    expect(box.text()).toBe('boom');
    expect(box.query()).toBe('boom');
  });

  it('shows typing at once and searches once it pauses', async () => {
    const router = await at('/x?status=resolved');
    const box = search();

    box.type('b');
    box.type('bo');

    expect(box.text()).toBe('bo');
    expect(box.query()).toBe('');
    await vi.waitFor(() => expect(box.query()).toBe('bo'));
    await vi.waitFor(() => expect(router.url).toBe('/x?status=resolved&query=bo'));
  });

  /** One search is one step back, however many pauses it took to type. */
  it('replaces the history entry rather than adding one per pause', async () => {
    const router = await at('/x');
    const navigate = vi.spyOn(router, 'navigate');
    const box = search();

    box.type('boom');

    await vi.waitFor(() => expect(navigate).toHaveBeenCalled());
    expect(navigate.mock.calls[0][1]?.replaceUrl).toBe(true);
  });

  it('removes the param when the box is cleared', async () => {
    const router = await at('/x?query=boom');
    const box = search();

    box.type('');

    await vi.waitFor(() => expect(router.url).toBe('/x'));
    expect(box.query()).toBe('');
  });

  /** Back, or a link to this page, changes the URL without the box being typed in. */
  it('follows a search that arrives through the URL', async () => {
    const router = await at('/x?query=boom');
    const box = search();

    await router.navigateByUrl('/x?query=other');

    expect(box.text()).toBe('other');
    expect(box.query()).toBe('other');

    await router.navigateByUrl('/x');

    expect(box.text()).toBe('');
    expect(box.query()).toBe('');
  });

  it('drops half-typed text when the URL names another search', async () => {
    const router = await at('/x');
    const box = search();

    box.type('half');
    await router.navigateByUrl('/x?query=other');
    await new Promise((resolve) => setTimeout(resolve, PAUSE * 2));

    expect(box.text()).toBe('other');
    expect(router.url).toBe('/x?query=other');
  });

  /** Another filter changing mid-word is not a new search, so it must not wipe the box. */
  it('keeps half-typed text when some other param changes', async () => {
    const router = await at('/x');
    const box = search();

    box.type('half');
    await router.navigateByUrl('/x?status=resolved');

    expect(box.text()).toBe('half');
    await vi.waitFor(() => expect(router.url).toBe('/x?status=resolved&query=half'));
  });
});

describe('urlPath', () => {
  const path = () => TestBed.runInInjectionContext(() => urlPath());

  it('reads the page path without query, fragment or matrix params', async () => {
    await at('/issues/42;tab=events?status=resolved#latest');

    expect(path()()).toBe('/issues/42');
  });

  it('follows a navigation to another page', async () => {
    const router = await at('/issues');
    const current = path();

    await router.navigateByUrl('/logs?level=error');

    expect(current()).toBe('/logs');
  });

  /** A dependent must not recompute on a query change, or a Logs brush drag would refetch the chart. */
  it('notifies no dependent when only the query changes', async () => {
    const router = await at('/logs');
    const current = path();
    let runs = 0;
    const dependent = computed(() => (runs++, current()));
    dependent();

    await router.navigateByUrl('/logs?window=2026-10-30T00:00:00Z..2026-10-31T00:00:00Z');
    dependent();

    expect(runs).toBe(1);
  });
});
