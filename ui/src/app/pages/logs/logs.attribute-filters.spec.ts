import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { fireEvent, screen, waitFor, within } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw/http';

import { fakeGlobalFilters } from '../../../mocks/global-filters';
import { server } from '../../../mocks/node';
import { held } from '../../../mocks/deferred';
import { LogAttributeKeys, LogAttributeValues, LogRecord } from '../../core/models';
import {
  answerSuggestions,
  BASE,
  LOG,
  page,
  FakeEventSource,
  renderLogs,
  rowToggle,
  SECOND,
  setUpLogsPage,
} from '../../../mocks/logs-page';

describe('LogsPage', () => {
  setUpLogsPage();

  describe('attribute filters', () => {
    function captureFilterParams(): {
      attr: string[];
      traceId: string | null;
      release: string | null;
    }[] {
      const seen: { attr: string[]; traceId: string | null; release: string | null }[] = [];
      server.use(
        http.get(`${BASE}/logs`, ({ request }) => {
          const params = new URL(request.url).searchParams;
          seen.push({
            attr: params.getAll('attr'),
            traceId: params.get('trace_id'),
            release: params.get('release'),
          });
          return HttpResponse.json(page([LOG]));
        }),
      );
      return seen;
    }

    function highlightNextSuggestion(field: string): void {
      fireEvent.keyDown(screen.getByRole('combobox', { name: field }), {
        key: 'ArrowDown',
        keyCode: 40,
      });
    }

    async function options(name: string): Promise<(string | undefined)[]> {
      const listbox = await screen.findByRole('listbox', { name });
      return (await within(listbox).findAllByRole('option')).map((option) =>
        option.textContent?.trim(),
      );
    }

    async function addFilter(key: string, value: string): Promise<void> {
      const user = userEvent.setup();
      await user.click(screen.getByRole('button', { name: 'Add filter' }));
      await user.type(screen.getByRole('combobox', { name: 'Filter key' }), key);
      await user.type(screen.getByRole('combobox', { name: 'Filter value' }), `${value}{Enter}`);
    }

    it('reloads with an attribute filter built from a key and a value', async () => {
      const seen = captureFilterParams();
      await renderLogs();
      await screen.findByText('checkout failed for user');

      await addFilter('user.id', '42');

      await waitFor(() => expect(seen.at(-1)?.attr).toEqual(['user.id=42']));
      expect(screen.getByRole('button', { name: 'Remove user.id filter' })).toHaveTextContent(
        'user.id = 42',
      );
    });

    it('filters by an attribute clicked in an expanded row', async () => {
      const seen = captureFilterParams();
      await renderLogs();
      const user = userEvent.setup();
      await user.click(await screen.findByText('checkout failed for user'));

      await user.click(await screen.findByRole('button', { name: 'Filter logs by cart.size = 3' }));

      await waitFor(() => expect(seen.at(-1)?.attr).toEqual(['cart.size=3']));
      expect(screen.getByRole('button', { name: 'Remove cart.size filter' })).toBeInTheDocument();
    });

    it('gives the attribute filters one tab stop and moves between them with the arrow keys', async () => {
      captureFilterParams();
      await renderLogs();
      const user = userEvent.setup();
      await user.click(await screen.findByText('checkout failed for user'));
      await screen.findByRole('link', { name: 'Trace →' });
      const filter = (key: string) =>
        screen.getByRole('button', { name: new RegExp(`^Filter logs by ${key} = `) });

      while (!document.activeElement?.matches('[data-attribute-filter]')) await user.tab();
      expect(filter('trace_id')).toHaveFocus();
      await user.tab();
      expect(screen.getByRole('button', { name: 'Copy JSON' })).toHaveFocus();

      await user.tab({ shift: true });
      await user.keyboard('{ArrowDown}');
      expect(filter('release')).toHaveFocus();
      await user.keyboard('{ArrowDown}{ArrowDown}');
      expect(filter('cart.size')).toHaveFocus();
      await user.keyboard('{Home}');
      expect(filter('trace_id')).toHaveFocus();
      await user.keyboard('{End}');
      expect(filter('cart.size')).toHaveFocus();
      await user.keyboard('{ArrowUp}');
      expect(filter('release')).toHaveFocus();
      expect(fireEvent.keyDown(filter('release'), { key: 'ArrowDown' })).toBe(false);
      expect(filter('cart.size')).toHaveFocus();
      await user.keyboard('{ArrowUp}');

      await user.tab();
      await user.tab({ shift: true });
      expect(filter('release')).toHaveFocus();
      expect(filter('release')).toHaveAttribute('aria-keyshortcuts', 'ArrowDown ArrowUp Home End');
    });

    it('keeps the tab stop where it was when the record is expanded again', async () => {
      captureFilterParams();
      await renderLogs();
      const user = userEvent.setup();
      await user.click(await screen.findByText('checkout failed for user'));
      const filter = (key: string) =>
        screen.getByRole('button', { name: new RegExp(`^Filter logs by ${key} = `) });
      while (!document.activeElement?.matches('[data-attribute-filter]')) await user.tab();
      await user.keyboard('{ArrowDown}');
      expect(filter('release')).toHaveFocus();

      await user.click(rowToggle('checkout failed for user'));
      await user.click(rowToggle('checkout failed for user'));

      expect(
        await screen.findByRole('button', { name: /^Filter logs by release = / }),
      ).toHaveAttribute('tabindex', '0');
      expect(filter('trace_id')).toHaveAttribute('tabindex', '-1');
    });

    it('puts the tab stop on the first filter even when earlier fields have none', async () => {
      server.use(
        http.get(`${BASE}/logs`, () =>
          HttpResponse.json(
            page([{ ...LOG, trace_id: null, release: null, attributes: { 'user.id': 'u1' } }]),
          ),
        ),
      );
      await renderLogs();
      await userEvent.setup().click(await screen.findByText('checkout failed for user'));

      expect(
        await screen.findByRole('button', { name: 'Filter logs by user.id = u1' }),
      ).toHaveAttribute('tabindex', '0');
    });

    it('sends trace_id and release as their own params, not as attributes', async () => {
      const seen = captureFilterParams();
      await renderLogs();
      const user = userEvent.setup();
      await user.click(await screen.findByText('checkout failed for user'));

      await user.click(
        await screen.findByRole('button', { name: 'Filter logs by release = shop@1.0.0' }),
      );
      await user.click(
        await screen.findByRole('button', { name: 'Filter logs by trace_id = trace-abc' }),
      );

      await waitFor(() =>
        expect(seen).toContainEqual({ attr: [], traceId: 'trace-abc', release: 'shop@1.0.0' }),
      );
      expect(screen.getByRole('button', { name: 'Remove release filter' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Remove trace_id filter' })).toBeInTheDocument();
    });

    it('drops a release or trace filter when its chip is removed', async () => {
      const seen = captureFilterParams();
      await renderLogs({ queryParams: { release: 'shop@1.0.0', trace_id: 'trace-abc' } });
      const user = userEvent.setup();
      await waitFor(() =>
        expect(seen).toEqual(
          expect.arrayContaining([
            { attr: [], traceId: 'trace-abc', release: 'shop@1.0.0' },
            { attr: [], traceId: 'trace-abc', release: null },
          ]),
        ),
      );
      seen.length = 0;

      await user.click(screen.getByRole('button', { name: 'Remove release filter' }));

      await waitFor(() =>
        expect(seen).toContainEqual({ attr: [], traceId: 'trace-abc', release: null }),
      );
      expect(
        screen.queryByRole('button', { name: 'Remove release filter' }),
      ).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Remove trace_id filter' })).toBeInTheDocument();
      expect(TestBed.inject(Router).url).not.toContain('release=');
    });

    it('leads from a trace filter back to the trace', async () => {
      captureFilterParams();
      await renderLogs({
        queryParams: { trace_id: 'trace-abc' },
        filters: fakeGlobalFilters({ environments: ['prod'], range: 'all' }),
      });

      expect(await screen.findByRole('link', { name: 'Trace →' })).toHaveAttribute(
        'href',
        '/traces/trace-abc?environment=prod&range=all',
      );
    });

    it('offers no trace link without a trace filter', async () => {
      captureFilterParams();
      await renderLogs();
      await screen.findByText('checkout failed for user');

      expect(screen.queryByRole('link', { name: 'Trace →' })).not.toBeInTheDocument();
    });

    it('replaces the value when a second filter names the same key', async () => {
      const seen = captureFilterParams();
      await renderLogs();
      await screen.findByText('checkout failed for user');

      await addFilter('user.id', '42');
      await waitFor(() => expect(seen.at(-1)?.attr).toEqual(['user.id=42']));
      await addFilter('user.id', '43');

      await waitFor(() => expect(seen.at(-1)?.attr).toEqual(['user.id=43']));
      expect(screen.getAllByRole('button', { name: 'Remove user.id filter' })).toHaveLength(1);
    });

    it('keeps other filters when one chip is removed', async () => {
      const seen = captureFilterParams();
      await renderLogs();
      const user = userEvent.setup();
      await screen.findByText('checkout failed for user');
      await addFilter('user.id', '42');
      await addFilter('server.address', 'api-1');
      await waitFor(() => expect(seen.at(-1)?.attr).toHaveLength(2));

      await user.click(screen.getByRole('button', { name: 'Remove user.id filter' }));

      await waitFor(() => expect(seen.at(-1)?.attr).toEqual(['server.address=api-1']));
      expect(
        screen.queryByRole('button', { name: 'Remove user.id filter' }),
      ).not.toBeInTheDocument();
    });

    it('carries the filters into the live tail', async () => {
      captureFilterParams();
      await renderLogs();
      const user = userEvent.setup();
      await screen.findByText('checkout failed for user');
      await addFilter('user.id', '42');
      await screen.findByRole('button', { name: 'Remove user.id filter' });

      await user.click(screen.getByRole('switch', { name: 'Live tail' }));

      await waitFor(() => expect(FakeEventSource.instances).toHaveLength(1));
      const params = new URL(FakeEventSource.instances[0].url, 'http://localhost').searchParams;
      expect(params.getAll('attr')).toEqual(['user.id=42']);
    });

    it('suggests the keys and values the server reports, even on an empty page', async () => {
      server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([]))));
      const requests = answerSuggestions(['server.address', 'user.id', 'sentry.sdk.name'], {
        'server.address': ['api-1', 'api-2'],
      });
      await renderLogs({
        filters: fakeGlobalFilters({ project: [1], from: '2026-06-17T00:00:00.000Z' }),
        queryParams: { level: 'error', attr: 'region=eu', attr_not: 'user.id=7' },
      });
      const user = userEvent.setup();
      await screen.findAllByText(/No log records/);

      await user.click(screen.getByRole('button', { name: 'Add filter' }));
      await user.keyboard('{ArrowDown}');
      expect(await options('Filter key')).toEqual([
        'trace_id',
        'release',
        'server.address',
        'user.id',
        'sentry.sdk.name',
      ]);

      await user.keyboard('server.address ');
      await user.click(screen.getByRole('combobox', { name: 'Filter value' }));
      await user.keyboard('{ArrowDown}');
      expect(await options('Filter value')).toEqual(['api-1', 'api-2']);

      const keys = requests.keys.at(-1)!;
      expect(keys.getAll('project')).toEqual(['1']);
      expect(keys.get('from')).toBe('2026-06-17T00:00:00.000Z');
      expect([...keys.keys()].sort()).toEqual(['from', 'project']);
      const values = requests.values.at(-1)!;
      expect(values.get('key')).toBe('server.address');
      expect(values.getAll('level')).toEqual(['error']);
      expect(values.getAll('attr')).toEqual(['region=eu']);
      expect(values.getAll('attr_not')).toEqual(['user.id=7']);
      expect(values.getAll('project')).toEqual(['1']);
      expect(values.get('from')).toBe('2026-06-17T00:00:00.000Z');
      expect(values.has('cursor')).toBe(false);
    });

    it('asks for the values of a key once typing pauses, not on every keystroke', async () => {
      server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG]))));
      const requests = answerSuggestions(['server.address'], { 'server.address': ['api-1'] });
      await renderLogs();
      const user = userEvent.setup();
      await screen.findByText('checkout failed for user');

      await user.click(screen.getByRole('button', { name: 'Add filter' }));
      await user.keyboard('server.address');
      await user.click(screen.getByRole('combobox', { name: 'Filter value' }));
      await user.keyboard('{ArrowDown}');
      expect(await options('Filter value')).toEqual(['api-1']);

      expect(requests.values.map((params) => params.get('key'))).toEqual(['server.address']);
    });

    it('says suggestions are loading while the server answers', async () => {
      server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG]))));
      const keys = held();
      server.use(
        http.get(`${BASE}/logs/attribute-keys`, () =>
          keys.answer(() =>
            HttpResponse.json<LogAttributeKeys>({ keys: [{ key: 'user.id', count: 1 }] }),
          ),
        ),
      );
      await renderLogs();
      const user = userEvent.setup();
      await screen.findByText('checkout failed for user');

      await user.click(screen.getByRole('button', { name: 'Add filter' }));
      await user.keyboard('{ArrowDown}');
      await keys.requested;
      expect(await screen.findByText('Loading keys…')).toBeInTheDocument();

      keys.release();
      await keys.answered;
      expect(await options('Filter key')).toEqual(['trace_id', 'release', 'user.id']);
      expect(screen.queryByText('Loading keys…')).not.toBeInTheDocument();
    });

    it('says values are loading while the server answers, and only for keys it asks about', async () => {
      server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG]))));
      answerSuggestions(['server.address']);
      const values = held();
      let asked = 0;
      server.use(
        http.get(`${BASE}/logs/attribute-values`, () => {
          asked++;
          return values.answer(() =>
            HttpResponse.json<LogAttributeValues>({
              values: [{ value: 'api-1', count: 1 }],
              sampled_records: 1,
            }),
          );
        }),
      );
      await renderLogs();
      const user = userEvent.setup();
      await screen.findByText('checkout failed for user');
      await user.click(screen.getByRole('button', { name: 'Add filter' }));
      const key = screen.getByRole('combobox', { name: 'Filter key' });
      await user.keyboard('{ArrowDown}');
      await options('Filter key');
      expect(screen.queryByText('Loading values…')).not.toBeInTheDocument();

      const value = screen.getByRole('combobox', { name: 'Filter value' });
      const openValues = async () => {
        await user.click(value);
        await user.keyboard('{ArrowDown}');
      };
      await user.type(key, 'server.address ');
      await openValues();
      expect(await screen.findByText('Loading values…')).toBeInTheDocument();
      expect(asked).toBe(0);
      await values.requested;
      values.release();
      await values.answered;
      expect(await options('Filter value')).toEqual(['api-1']);
      expect(screen.queryByText('Loading values…')).not.toBeInTheDocument();

      for (const typed of ['release', 'a=b']) {
        await user.clear(key);
        await user.type(key, typed);
        await openValues();
        expect(screen.queryByText('Loading values…')).not.toBeInTheDocument();
      }
    });

    it('asks for keys only once Add filter is opened', async () => {
      const requests = answerSuggestions(['user.id']);
      server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG]))));
      await renderLogs();
      const user = userEvent.setup();
      await screen.findByText('checkout failed for user');
      expect(requests.keys).toHaveLength(0);

      await user.click(screen.getByRole('button', { name: 'Add filter' }));

      await waitFor(() => expect(requests.keys).toHaveLength(1));
    });

    it('suggests the release and trace values of the loaded records', async () => {
      const requests = answerSuggestions([]);
      server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG]))));
      await renderLogs();
      const user = userEvent.setup();
      await screen.findByText('checkout failed for user');

      await user.click(screen.getByRole('button', { name: 'Add filter' }));
      await user.keyboard('release');
      await user.click(screen.getByRole('combobox', { name: 'Filter value' }));
      await user.keyboard('{ArrowDown}');

      expect(await options('Filter value')).toEqual(['shop@1.0.0']);
      expect(requests.values).toHaveLength(0);
    });

    it('drops the previous key’s values as soon as the key changes', async () => {
      server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG]))));
      answerSuggestions(['server.address', 'user.id'], { 'server.address': ['api-1'] });
      await renderLogs();
      const user = userEvent.setup();
      await screen.findByText('checkout failed for user');
      await user.click(screen.getByRole('button', { name: 'Add filter' }));
      const key = screen.getByRole('combobox', { name: 'Filter key' });
      await user.type(key, 'server.address');
      await user.click(screen.getByRole('combobox', { name: 'Filter value' }));
      await user.keyboard('{ArrowDown}');
      await options('Filter value');

      await user.clear(key);
      await user.type(key, 'user.id');

      expect(screen.queryByRole('option', { name: 'api-1' })).not.toBeInTheDocument();
    });

    it('keeps suggesting the record fields when key suggestions fail to load', async () => {
      server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG]))));
      server.use(
        http.get(`${BASE}/logs/attribute-keys`, () => new HttpResponse(null, { status: 500 })),
      );
      await renderLogs();
      const user = userEvent.setup();
      await screen.findByText('checkout failed for user');

      await user.click(screen.getByRole('button', { name: 'Add filter' }));
      await user.keyboard('{ArrowDown}');

      expect(await options('Filter key')).toEqual(['trace_id', 'release']);
    });

    it('narrows suggestions to what has been typed, ignoring case and surrounding spaces', async () => {
      server.use(
        http.get(`${BASE}/logs`, () =>
          HttpResponse.json(
            page([{ ...LOG, attributes: { 'user.id': 'u-1', 'server.address': 'api-1' } }]),
          ),
        ),
      );
      answerSuggestions(['user.id', 'server.address']);
      await renderLogs();
      const user = userEvent.setup();
      await screen.findByText('checkout failed for user');

      await user.click(screen.getByRole('button', { name: 'Add filter' }));
      await user.keyboard('SERV ');

      const list = await screen.findByRole('listbox', { name: 'Filter key' });
      expect(
        within(list)
          .getAllByRole('option')
          .map((o) => o.textContent?.trim()),
      ).toEqual(['server.address']);
    });

    it('fills the key from a suggestion picked with Enter and moves on to the value', async () => {
      server.use(
        http.get(`${BASE}/logs`, () =>
          HttpResponse.json(page([{ ...LOG, attributes: { 'server.address': 'api-1' } }])),
        ),
      );
      answerSuggestions(['server.address']);
      await renderLogs();
      const user = userEvent.setup();
      await screen.findByText('checkout failed for user');

      await user.click(screen.getByRole('button', { name: 'Add filter' }));
      await user.keyboard('server');
      await screen.findByRole('listbox', { name: 'Filter key' });
      highlightNextSuggestion('Filter key');
      await user.keyboard('{Enter}');

      await waitFor(() =>
        expect(screen.getByRole('combobox', { name: 'Filter key' })).toHaveValue('server.address'),
      );
      expect(screen.getByRole('combobox', { name: 'Filter value' })).toHaveFocus();
      expect(screen.getByRole('dialog', { name: 'Add filter' })).toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: 'Remove server.address filter' }),
      ).not.toBeInTheDocument();
    });

    it('adds the value suggestion picked with Enter', async () => {
      const attrs: string[][] = [];
      server.use(
        http.get(`${BASE}/logs`, ({ request }) => {
          attrs.push(new URL(request.url).searchParams.getAll('attr'));
          return HttpResponse.json(page([{ ...LOG, attributes: { 'server.address': 'api-1' } }]));
        }),
      );
      answerSuggestions(['server.address'], { 'server.address': ['api-1'] });
      await renderLogs();
      const user = userEvent.setup();
      await screen.findByText('checkout failed for user');

      await user.click(screen.getByRole('button', { name: 'Add filter' }));
      await user.keyboard('server.address{Enter}api');
      await screen.findByRole('option', { name: 'api-1' });
      highlightNextSuggestion('Filter value');
      await user.keyboard('{Enter}');

      await waitFor(() => expect(attrs.at(-1)).toEqual(['server.address=api-1']));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    });

    it('fills a field from a suggestion clicked with the pointer', async () => {
      const attrs: string[][] = [];
      server.use(
        http.get(`${BASE}/logs`, ({ request }) => {
          attrs.push(new URL(request.url).searchParams.getAll('attr'));
          return HttpResponse.json(page([{ ...LOG, attributes: { 'server.address': 'api-1' } }]));
        }),
      );
      answerSuggestions(['server.address'], { 'server.address': ['api-1'] });
      await renderLogs();
      const user = userEvent.setup();
      await screen.findByText('checkout failed for user');

      await user.click(screen.getByRole('button', { name: 'Add filter' }));
      await user.keyboard('serv');
      await user.click(await screen.findByRole('option', { name: 'server.address' }));
      await user.click(screen.getByRole('combobox', { name: 'Filter value' }));
      await user.keyboard('a');
      await user.click(await screen.findByRole('option', { name: 'api-1' }));
      expect(screen.getByRole('dialog', { name: 'Add filter' })).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Add' }));

      await waitFor(() => expect(attrs.at(-1)).toEqual(['server.address=api-1']));
    });

    it('trims the typed key and value', async () => {
      const seen = captureFilterParams();
      await renderLogs();
      await screen.findByText('checkout failed for user');

      await addFilter(' user.id ', ' 42 ');

      await waitFor(() => expect(seen.at(-1)?.attr).toEqual(['user.id=42']));
      expect(screen.getByRole('button', { name: 'Remove user.id filter' })).toBeInTheDocument();
    });

    it('starts from an empty draft after the builder is dismissed', async () => {
      captureFilterParams();
      await renderLogs();
      const user = userEvent.setup();
      await screen.findByText('checkout failed for user');
      await user.click(screen.getByRole('button', { name: 'Add filter' }));
      await user.keyboard('user.id');
      await user.click(screen.getByRole('combobox', { name: 'Filter value' }));
      await user.keyboard('42');

      await user.keyboard('{Escape}{Escape}');
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      await user.click(screen.getByRole('button', { name: 'Add filter' }));

      expect(await screen.findByRole('combobox', { name: 'Filter key' })).toHaveValue('');
      expect(screen.getByRole('combobox', { name: 'Filter value' })).toHaveValue('');
    });

    it('opens the builder as a dialog and focuses its key field', async () => {
      captureFilterParams();
      await renderLogs();
      const user = userEvent.setup();
      await screen.findByText('checkout failed for user');
      const button = screen.getByRole('button', { name: 'Add filter' });
      expect(button).toHaveAttribute('aria-expanded', 'false');

      await user.click(button);

      const dialog = screen.getByRole('dialog', { name: 'Add filter' });
      expect(screen.getByRole('button', { name: 'Add filter' })).toHaveAttribute(
        'aria-expanded',
        'true',
      );
      expect(within(dialog).getByRole('combobox', { name: 'Filter key' })).toHaveFocus();
      expect(within(dialog).getByRole('combobox', { name: 'Filter value' })).toHaveAttribute(
        'placeholder',
        'exact value',
      );
      expect(within(dialog).getByRole('button', { name: 'Add' })).toBeDisabled();
    });

    describe('with f', () => {
      const CHECKOUT: LogRecord = { ...LOG, attributes: { logger: 'checkout' } };
      const PAYMENT: LogRecord = {
        ...SECOND,
        attributes: { 'user.id': 'u-7', logger: 'payments' },
      };

      async function keyOptions(): Promise<(string | undefined)[]> {
        await userEvent.setup().keyboard('{ArrowDown}');
        return within(await screen.findByRole('listbox', { name: 'Filter key' }))
          .getAllByRole('option')
          .map((option) => option.textContent?.trim());
      }

      async function chooseKey(key: string): Promise<void> {
        await userEvent.setup().keyboard(key);
        await screen.findByRole('listbox', { name: 'Filter key' });
        highlightNextSuggestion('Filter key');
        await userEvent.setup().keyboard('{Enter}');
        await waitFor(() =>
          expect(screen.getByRole('combobox', { name: 'Filter value' })).toHaveFocus(),
        );
      }

      beforeEach(() => {
        server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([CHECKOUT, PAYMENT]))));
        answerSuggestions(['logger', 'user.id']);
      });

      it('lists the focused record’s keys first and fills in its value for the chosen key', async () => {
        const attrs: string[][] = [];
        server.use(
          http.get(`${BASE}/logs`, ({ request }) => {
            attrs.push(new URL(request.url).searchParams.getAll('attr'));
            return HttpResponse.json(page([CHECKOUT, PAYMENT]));
          }),
        );
        await renderLogs();
        const user = userEvent.setup();
        await screen.findByText('payment declined');

        await user.keyboard('jjf');

        const dialog = await screen.findByRole('dialog', { name: 'Add filter' });
        expect(within(dialog).getByRole('combobox', { name: 'Filter key' })).toHaveFocus();
        expect(await keyOptions()).toEqual(['trace_id', 'release', 'user.id', 'logger']);

        await chooseKey('logger');
        expect(screen.getByRole('combobox', { name: 'Filter key' })).toHaveValue('logger');
        expect(screen.getByRole('combobox', { name: 'Filter value' })).toHaveValue('payments');

        await user.keyboard('{Enter}');
        await waitFor(() => expect(attrs.at(-1)).toEqual(['logger=payments']));
      });

      it('takes back the filled-in value when the key changes, but keeps a value typed over it', async () => {
        await renderLogs();
        const user = userEvent.setup();
        await screen.findByText('payment declined');
        await user.keyboard('jjf');
        await screen.findByRole('dialog', { name: 'Add filter' });
        await chooseKey('logger');
        const key = screen.getByRole('combobox', { name: 'Filter key' });
        const value = screen.getByRole('combobox', { name: 'Filter value' });

        await user.type(key, ' ');
        expect(value).toHaveValue('payments');

        await user.type(key, '{Backspace}{Backspace}');
        expect(value).toHaveValue('');

        await user.type(key, 'r');
        expect(value).toHaveValue('payments');
        await user.clear(value);
        await user.type(value, 'refunds');
        await user.type(key, '{Backspace}');
        expect(value).toHaveValue('refunds');
      });

      it('keeps a value typed before the key', async () => {
        await renderLogs();
        const user = userEvent.setup();
        await screen.findByText('payment declined');
        await user.keyboard('jjf');
        await screen.findByRole('dialog', { name: 'Add filter' });

        await user.type(screen.getByRole('combobox', { name: 'Filter value' }), 'refunds');
        await user.type(screen.getByRole('combobox', { name: 'Filter key' }), 'logger');

        expect(screen.getByRole('combobox', { name: 'Filter value' })).toHaveValue('refunds');
      });

      it('keeps the record it was opened from when f is pressed again', async () => {
        await renderLogs();
        const user = userEvent.setup();
        await screen.findByText('payment declined');
        await user.keyboard('jjf');
        await screen.findByRole('dialog', { name: 'Add filter' });
        (document.activeElement as HTMLElement).blur();

        await user.keyboard('f');
        await user.click(screen.getByRole('combobox', { name: 'Filter key' }));
        await chooseKey('logger');

        expect(screen.getByRole('combobox', { name: 'Filter value' })).toHaveValue('payments');
      });

      it('anchors Add filter to its button rather than the middle of the page', async () => {
        await renderLogs();
        await screen.findByText('payment declined');

        await userEvent.setup().keyboard('f');

        const dialog = await screen.findByRole('dialog', { name: 'Add filter' });
        expect(dialog.closest('.cdk-overlay-connected-position-bounding-box')).not.toBeNull();
        expect(dialog.closest('.cdk-global-overlay-wrapper')).toBeNull();
      });

      it('offers the usual keys and fills in no value without a focused record', async () => {
        await renderLogs();
        const user = userEvent.setup();
        await screen.findByText('payment declined');

        await user.keyboard('f');

        const dialog = await screen.findByRole('dialog', { name: 'Add filter' });
        expect(within(dialog).getByRole('combobox', { name: 'Filter key' })).toHaveFocus();
        expect(await keyOptions()).toEqual(['trace_id', 'release', 'logger', 'user.id']);

        await chooseKey('logger');
        expect(screen.getByRole('combobox', { name: 'Filter value' })).toHaveValue('');
      });

      it('fills in nothing after Add filter is opened with the pointer from a focused record', async () => {
        await renderLogs();
        const user = userEvent.setup();
        await screen.findByText('payment declined');
        await user.keyboard('jjf');
        await screen.findByRole('dialog', { name: 'Add filter' });
        await user.keyboard('{Escape}{Escape}');
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

        await user.click(screen.getByRole('button', { name: 'Add filter' }));

        expect(await keyOptions()).toEqual(['trace_id', 'release', 'logger', 'user.id']);
        await chooseKey('logger');
        expect(screen.getByRole('combobox', { name: 'Filter value' })).toHaveValue('');
      });

      it('types into the search box instead', async () => {
        await renderLogs();
        const user = userEvent.setup();
        await screen.findByText('payment declined');

        await user.click(screen.getByRole('searchbox', { name: 'Search log body' }));
        await user.keyboard('f');

        expect(screen.getByRole('searchbox', { name: 'Search log body' })).toHaveValue('f');
        expect(screen.queryByRole('dialog', { name: 'Add filter' })).not.toBeInTheDocument();
      });

      it('is listed in the shortcuts help', async () => {
        await renderLogs();
        const user = userEvent.setup();
        await screen.findByText('payment declined');

        await user.keyboard('?');

        const dialog = await screen.findByRole('dialog');
        const group = within(dialog).getByRole('heading', { name: 'Logs' }).parentElement!;
        expect(within(group).getByText('Add filter').nextElementSibling).toHaveTextContent('f');
      });
    });

    it('says how values are matched when attribute filters leave nothing', async () => {
      server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([]))));
      await renderLogs();
      await screen.findByRole('heading', { name: 'No log records in the last 14 days.' });
      expect(
        screen.queryByText('Filter values match exactly, including case.'),
      ).not.toBeInTheDocument();

      await addFilter('user.id', '42');

      expect(
        await screen.findByRole('heading', {
          name: 'No log records match the current filters in the last 14 days.',
        }),
      ).toBeInTheDocument();
      expect(screen.getByText('Filter values match exactly, including case.')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Clear filters' })).toBeInTheDocument();
    });

    it('clears every level and value filter at once from the empty state', async () => {
      const requests: URLSearchParams[] = [];
      server.use(
        http.get(`${BASE}/logs`, ({ request }) => {
          requests.push(new URL(request.url).searchParams);
          return HttpResponse.json(page([]));
        }),
      );
      await renderLogs();
      const user = userEvent.setup();
      await screen.findByRole('heading', { name: 'No log records in the last 14 days.' });
      await user.click(screen.getByRole('button', { name: 'error' }));
      await addFilter('trace_id', 't-1');
      await addFilter('release', 'shop@2');
      await addFilter('user.id', '42');
      await waitFor(() => expect(requests.at(-1)?.getAll('attr')).toEqual(['user.id=42']));
      expect(requests.at(-1)?.get('trace_id')).toBe('t-1');
      expect(requests.at(-1)?.get('release')).toBe('shop@2');
      expect(requests.at(-1)?.getAll('level')).toEqual(['error']);

      await user.click(screen.getByRole('button', { name: 'Clear filters' }));

      expect(
        await screen.findByRole('heading', { name: 'No log records in the last 14 days.' }),
      ).toBeInTheDocument();
      const last = requests.at(-1)!;
      expect(last.getAll('level')).toEqual([]);
      expect(last.get('trace_id')).toBeNull();
      expect(last.get('release')).toBeNull();
      expect(last.getAll('attr')).toEqual([]);
    });

    it('keeps the surrounding whitespace of a clicked value', async () => {
      const attrs: string[][] = [];
      server.use(
        http.get(`${BASE}/logs`, ({ request }) => {
          attrs.push(new URL(request.url).searchParams.getAll('attr'));
          return HttpResponse.json(page([{ ...LOG, attributes: { note: ' padded ' } }]));
        }),
      );
      await renderLogs();
      const user = userEvent.setup();
      await user.click(await screen.findByText('checkout failed for user'));

      await user.click(await screen.findByRole('button', { name: /^Filter logs by note =/ }));

      await waitFor(() => expect(attrs.at(-1)).toEqual(['note= padded ']));
    });

    it('refuses a filter without a value', async () => {
      const seen = captureFilterParams();
      await renderLogs();
      const user = userEvent.setup();
      await screen.findByText('checkout failed for user');

      await addFilter('   ', '42');
      expect(screen.getByRole('button', { name: 'Add' })).toBeDisabled();
      await user.keyboard('{Escape}');
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

      await addFilter('user.id', '   ');
      expect(screen.getByRole('button', { name: 'Add' })).toBeDisabled();

      await user.type(screen.getByRole('combobox', { name: 'Filter value' }), '42');
      expect(screen.getByRole('button', { name: 'Add' })).toBeEnabled();
      expect(seen.every((request) => request.attr.length === 0)).toBe(true);
    });

    it('refuses a key containing "="', async () => {
      const seen = captureFilterParams();
      await renderLogs();
      await screen.findByText('checkout failed for user');

      await addFilter('a=b', 'c');

      expect(screen.getByRole('button', { name: 'Add' })).toBeDisabled();
      expect(seen.every((request) => request.attr.length === 0)).toBe(true);
    });
  });
});
