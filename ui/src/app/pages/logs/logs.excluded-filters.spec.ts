import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { fireEvent, screen, waitFor, within } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw/http';

import { server } from '../../../mocks/node';
import {
  BASE,
  LOG,
  page,
  FakeEventSource,
  renderLogs,
  setUpLogsPage,
} from '../../../mocks/logs-page';

describe('LogsPage', () => {
  setUpLogsPage();

  describe('excluded attribute values', () => {
    function captureFilterParams(): { attr: string[]; attrNot: string[] }[] {
      const seen: { attr: string[]; attrNot: string[] }[] = [];
      server.use(
        http.get(`${BASE}/logs`, ({ request }) => {
          const params = new URL(request.url).searchParams;
          seen.push({ attr: params.getAll('attr'), attrNot: params.getAll('attr_not') });
          return HttpResponse.json(page([LOG]));
        }),
      );
      return seen;
    }

    async function addFilter(key: string, op: '=' | '≠', value: string): Promise<void> {
      const user = userEvent.setup();
      await user.click(screen.getByRole('button', { name: 'Add filter' }));
      await user.type(screen.getByRole('combobox', { name: 'Filter key' }), key);
      if (op === '≠') await user.click(screen.getByRole('button', { name: 'does not equal' }));
      await user.type(screen.getByRole('combobox', { name: 'Filter value' }), `${value}{Enter}`);
    }

    function urlParams(): URLSearchParams {
      return new URL(TestBed.inject(Router).url, 'http://x').searchParams;
    }

    it('offers an equals / does-not-equal toggle between key and value, set to equals', async () => {
      captureFilterParams();
      await renderLogs();
      await screen.findByText('checkout failed for user');

      await userEvent.setup().click(screen.getByRole('button', { name: 'Add filter' }));

      const dialog = screen.getByRole('dialog', { name: 'Add filter' });
      const toggle = within(dialog).getByRole('group', { name: 'Match' });
      expect(within(toggle).getByRole('button', { name: 'equals' })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      expect(within(toggle).getByRole('button', { name: 'equals' })).toHaveTextContent('=');
      expect(within(toggle).getByRole('button', { name: 'does not equal' })).toHaveTextContent('≠');
      expect(within(toggle).getByRole('button', { name: 'does not equal' })).toHaveAttribute(
        'aria-pressed',
        'false',
      );
      const order = [
        within(dialog).getByRole('combobox', { name: 'Filter key' }),
        toggle,
        within(dialog).getByRole('combobox', { name: 'Filter value' }),
      ];
      expect(
        order.every(
          (element, i) =>
            i === 0 ||
            order[i - 1].compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING,
        ),
      ).toBe(true);
    });

    it('excludes a value with ≠ and shows it as a chip', async () => {
      const seen = captureFilterParams();
      await renderLogs();
      await screen.findByText('checkout failed for user');

      await addFilter('logger', '≠', 'HikariPool-1');

      await waitFor(() =>
        expect(seen.at(-1)).toEqual({ attr: [], attrNot: ['logger=HikariPool-1'] }),
      );
      expect(
        screen.getByRole('button', { name: 'Remove logger ≠ HikariPool-1 filter' }),
      ).toHaveTextContent('logger ≠ HikariPool-1');
      expect(urlParams().getAll('attr_not')).toEqual(['logger=HikariPool-1']);
    });

    it('starts the next filter from equals again', async () => {
      captureFilterParams();
      await renderLogs();
      await screen.findByText('checkout failed for user');
      await addFilter('logger', '≠', 'HikariPool-1');
      await screen.findByRole('button', { name: 'Remove logger ≠ HikariPool-1 filter' });

      await userEvent.setup().click(screen.getByRole('button', { name: 'Add filter' }));

      expect(await screen.findByRole('button', { name: 'equals' })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
    });

    it('keeps every excluded value of a key and removes them one at a time', async () => {
      const seen = captureFilterParams();
      await renderLogs();
      const user = userEvent.setup();
      await screen.findByText('checkout failed for user');

      await addFilter('logger', '≠', 'HikariPool-1');
      await addFilter('logger', '≠', 'kafka');
      await waitFor(() =>
        expect(seen.at(-1)?.attrNot).toEqual(['logger=HikariPool-1', 'logger=kafka']),
      );

      await user.click(screen.getByRole('button', { name: 'Remove logger ≠ HikariPool-1 filter' }));

      await waitFor(() => expect(seen.at(-1)?.attrNot).toEqual(['logger=kafka']));
      expect(
        screen.getByRole('button', { name: 'Remove logger ≠ kafka filter' }),
      ).toBeInTheDocument();
    });

    it('lists an excluded value once however often it is added', async () => {
      const seen = captureFilterParams();
      await renderLogs();
      await screen.findByText('checkout failed for user');

      await addFilter('logger', '≠', 'kafka');
      await addFilter('logger', '≠', 'kafka');

      await waitFor(() => expect(seen.at(-1)?.attrNot).toEqual(['logger=kafka']));
      expect(screen.getAllByRole('button', { name: 'Remove logger ≠ kafka filter' })).toHaveLength(
        1,
      );
      expect(urlParams().getAll('attr_not')).toEqual(['logger=kafka']);
    });

    it('replaces the excluded values of a key when an equality is added for it', async () => {
      const seen = captureFilterParams();
      await renderLogs();
      await screen.findByText('checkout failed for user');
      await addFilter('logger', '≠', 'HikariPool-1');
      await addFilter('logger', '≠', 'kafka');
      await addFilter('user.id', '≠', '7');

      await addFilter('logger', '=', 'checkout');

      await waitFor(() =>
        expect(seen.at(-1)).toEqual({ attr: ['logger=checkout'], attrNot: ['user.id=7'] }),
      );
      expect(screen.queryByRole('button', { name: /^Remove logger ≠ / })).not.toBeInTheDocument();
      expect(urlParams().getAll('attr_not')).toEqual(['user.id=7']);
    });

    it('replaces the equality of a key when a value is excluded for it', async () => {
      const seen = captureFilterParams();
      await renderLogs();
      await screen.findByText('checkout failed for user');
      await addFilter('logger', '=', 'checkout');
      await addFilter('user.id', '=', '7');

      await addFilter('logger', '≠', 'kafka');

      await waitFor(() =>
        expect(seen.at(-1)).toEqual({ attr: ['user.id=7'], attrNot: ['logger=kafka'] }),
      );
      expect(urlParams().getAll('attr_not')).toEqual(['logger=kafka']);
      expect(
        screen.queryByRole('button', { name: 'Remove logger filter' }),
      ).not.toBeInTheDocument();
    });

    it('excludes a value from an expanded row with the − button', async () => {
      const seen = captureFilterParams();
      await renderLogs();
      const user = userEvent.setup();
      await user.click(await screen.findByText('checkout failed for user'));

      await user.click(
        await screen.findByRole('button', { name: 'Exclude logs with cart.size = 3' }),
      );

      await waitFor(() => expect(seen.at(-1)?.attrNot).toEqual(['cart.size=3']));
      expect(
        screen.getByRole('button', { name: 'Remove cart.size ≠ 3 filter' }),
      ).toBeInTheDocument();
    });

    it('offers no − button for trace_id and release, which are not attributes', async () => {
      captureFilterParams();
      await renderLogs();
      await userEvent.setup().click(await screen.findByText('checkout failed for user'));
      await screen.findByRole('button', { name: 'Exclude logs with cart.size = 3' });

      expect(screen.queryByRole('button', { name: /^Exclude logs with trace_id / })).toBeNull();
      expect(screen.queryByRole('button', { name: /^Exclude logs with release / })).toBeNull();
    });

    it('moves between a filter button and its − button with the left and right arrows', async () => {
      captureFilterParams();
      await renderLogs();
      const user = userEvent.setup();
      await user.click(await screen.findByText('checkout failed for user'));
      const filter = await screen.findByRole('button', { name: 'Filter logs by cart.size = 3' });
      const exclude = screen.getByRole('button', { name: 'Exclude logs with cart.size = 3' });
      expect(exclude).toHaveAttribute('tabindex', '-1');
      expect(filter).toHaveAttribute('aria-keyshortcuts', 'ArrowDown ArrowUp Home End ArrowRight');

      filter.focus();
      await user.keyboard('{ArrowRight}');
      expect(exclude).toHaveFocus();
      await user.keyboard('{ArrowLeft}');
      expect(filter).toHaveFocus();
      expect(fireEvent.keyDown(filter, { key: 'ArrowRight' })).toBe(false);
      expect(exclude).toHaveFocus();
      expect(fireEvent.keyDown(exclude, { key: 'ArrowLeft' })).toBe(false);
      expect(filter).toHaveFocus();

      screen.getByRole('button', { name: /^Filter logs by release = / }).focus();
      await user.keyboard('{ArrowRight}');
      expect(screen.getByRole('button', { name: /^Filter logs by release = / })).toHaveFocus();
    });

    it('refuses ≠ on trace_id and release, which are not attributes', async () => {
      const seen = captureFilterParams();
      await renderLogs();
      const user = userEvent.setup();
      await screen.findByText('checkout failed for user');

      for (const key of ['trace_id', 'release']) {
        await user.click(screen.getByRole('button', { name: 'Add filter' }));
        await user.type(screen.getByRole('combobox', { name: 'Filter key' }), key);
        await user.click(screen.getByRole('button', { name: 'does not equal' }));
        await user.type(screen.getByRole('combobox', { name: 'Filter value' }), 'x');
        expect(screen.getByRole('button', { name: 'Add' })).toBeDisabled();
        await user.click(screen.getByRole('button', { name: 'equals' }));
        expect(screen.getByRole('button', { name: 'Add' })).toBeEnabled();
        await user.keyboard('{Escape}{Escape}');
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      }
      expect(seen.every((request) => request.attrNot.length === 0)).toBe(true);
    });

    it('reads excluded values from the URL', async () => {
      const seen = captureFilterParams();
      await renderLogs({
        queryParams: {
          attr_not: ['logger=kafka', 'logger=HikariPool-1', 'logger=kafka', 'user.id=kafka'],
        },
      });

      await waitFor(() =>
        expect(seen.at(-1)?.attrNot).toEqual([
          'logger=kafka',
          'logger=HikariPool-1',
          'user.id=kafka',
        ]),
      );
      expect(screen.getAllByRole('button', { name: 'Remove logger ≠ kafka filter' })).toHaveLength(
        1,
      );
      expect(
        screen.getByRole('button', { name: 'Remove user.id ≠ kafka filter' }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: 'Remove logger ≠ kafka filter' }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: 'Remove logger ≠ HikariPool-1 filter' }),
      ).toBeInTheDocument();
    });

    it('lets an equality in the URL win over excluded values of the same key', async () => {
      const seen = captureFilterParams();
      await renderLogs({
        queryParams: {
          attr: 'logger=checkout',
          attr_not: ['logger=kafka', 'user.id=7', 'bare', '=kafka'],
        },
      });

      await waitFor(() =>
        expect(seen.at(-1)).toEqual({ attr: ['logger=checkout'], attrNot: ['user.id=7'] }),
      );
      expect(screen.queryByRole('button', { name: /^Remove logger ≠ / })).not.toBeInTheDocument();
    });

    it('drops the excluded values with every other filter from the empty state', async () => {
      server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([]))));
      await renderLogs({ queryParams: { attr_not: 'logger=kafka' } });
      const user = userEvent.setup();

      await user.click(await screen.findByRole('button', { name: 'Clear filters' }));

      await waitFor(() => expect(urlParams().getAll('attr_not')).toEqual([]));
    });

    it('carries the excluded values into the live tail', async () => {
      captureFilterParams();
      await renderLogs({ queryParams: { attr_not: 'logger=kafka' } });
      const user = userEvent.setup();
      await screen.findByText('checkout failed for user');

      await user.click(screen.getByRole('switch', { name: 'Live tail' }));

      await waitFor(() => expect(FakeEventSource.instances).toHaveLength(1));
      const params = new URL(FakeEventSource.instances[0].url, 'http://localhost').searchParams;
      expect(params.getAll('attr_not')).toEqual(['logger=kafka']);
    });
  });
});
