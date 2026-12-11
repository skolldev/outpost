import { fireEvent, screen, waitFor, within } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw/http';

import { held } from '../../../mocks/deferred';
import { server } from '../../../mocks/node';
import {
  BASE,
  LOG,
  page,
  rowToggle,
  recordRows,
  shortcutGroups,
  announcer,
  followedLinks,
  renderLogs,
  startLive,
  SECOND,
  traceError,
  traceWith,
  answerTrace,
  setUpLogsPage,
} from '../../../mocks/logs-page';

describe('LogsPage', () => {
  setUpLogsPage();

  describe('keyboard', () => {
    beforeEach(() => {
      server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([LOG, SECOND]))));
    });

    it('reaches a record by Tab and discloses its detail row from the Time cell', async () => {
      await renderLogs();
      const user = userEvent.setup();
      await screen.findByText('checkout failed for user');
      const toggle = rowToggle('checkout failed for user');
      expect(toggle).toHaveAttribute('aria-expanded', 'false');
      expect(toggle).not.toHaveAttribute('aria-controls');

      screen.getByRole('button', { name: 'Keyboard shortcuts' }).focus();
      const stops: Element[] = [];
      while (document.activeElement !== toggle && stops.length < 10) {
        await user.tab();
        stops.push(document.activeElement as Element);
      }
      expect(toggle).toHaveFocus();
      expect(stops.every((stop) => stop.closest('table') === null || stop === toggle)).toBe(true);
      await user.keyboard('{Enter}');

      expect(toggle).toHaveAttribute('aria-expanded', 'true');
      const detail = document.getElementById(toggle.getAttribute('aria-controls') ?? '');
      expect(detail).toHaveTextContent('cart.size');
      expect(toggle).toHaveAttribute('aria-keyshortcuts', 'Enter o');
    });

    it('describes each record’s toggle by its level and body, so moving through rows tells them apart', async () => {
      await renderLogs();
      await screen.findByText('payment declined');

      expect(rowToggle('checkout failed for user')).toHaveAccessibleDescription(
        'error checkout failed for user',
      );
      expect(rowToggle('payment declined')).toHaveAccessibleDescription('error payment declined');
    });

    it('follows the trace, context and first Issue of the record in hand with t, c and i', async () => {
      answerTrace(traceWith([traceError({ issue_id: 7 }), traceError({ id: 'e2', issue_id: 9 })]));
      await renderLogs();
      const user = userEvent.setup();
      await user.click(await screen.findByText('checkout failed for user'));
      const related = await screen.findByRole('navigation', { name: 'Related' });
      const trace = await within(related).findByRole('link', { name: 'Trace →' });
      const context = within(related).getByRole('link', { name: 'Context ±30 sec →' });
      const [firstIssue, secondIssue] = await within(related).findAllByRole('link', {
        name: /^Issue /,
      });
      const followed = followedLinks();

      expect(rowToggle('checkout failed for user')).toHaveFocus();
      await user.keyboard('t');
      screen.getByRole('button', { name: 'Copy JSON' }).focus();
      await user.keyboard('c');
      (document.activeElement as HTMLElement).blur();
      await user.keyboard('i');

      expect(followed).toEqual([
        trace.getAttribute('href'),
        context.getAttribute('href'),
        '/issues/7',
      ]);
      expect(trace).toHaveAttribute('aria-keyshortcuts', 't');
      expect(context).toHaveAttribute('aria-keyshortcuts', 'c');
      expect(firstIssue).toHaveAttribute('aria-keyshortcuts', 'i');
      expect(secondIssue).not.toHaveAttribute('aria-keyshortcuts');
      expect(
        [...related.querySelectorAll('kbd')].map((kbd) => [
          kbd.previousElementSibling?.textContent?.replace(/\s+/g, ' ').trim(),
          kbd.textContent?.trim(),
        ]),
      ).toEqual([
        ['Trace →', 't'],
        ['Context ±30 sec →', 'c'],
        ['Issue IllegalStateException (same span) →', 'i'],
      ]);
    });

    it('follows nothing on t, c or i while the record in hand is collapsed or unclear', async () => {
      await renderLogs();
      const user = userEvent.setup();
      await screen.findByText('payment declined');
      const followed = followedLinks();

      await user.keyboard('j');
      await user.keyboard('tci');
      await user.click(screen.getByText('checkout failed for user'));
      await screen.findByRole('link', { name: 'Trace →' });
      rowToggle('payment declined').focus();
      await user.keyboard('tc');
      await user.click(screen.getByText('payment declined'));
      (document.activeElement as HTMLElement).blur();
      await user.keyboard('tc');

      expect(followed).toEqual([]);
    });

    it('follows the links of the expanded record that holds focus when several are open', async () => {
      await renderLogs();
      const user = userEvent.setup();
      await user.click(await screen.findByText('checkout failed for user'));
      await user.click(screen.getByText('payment declined'));
      const [, secondContext] = await screen.findAllByRole('link', { name: 'Context ±30 sec →' });
      const followed = followedLinks();

      screen.getAllByRole('button', { name: 'Copy JSON' })[1].focus();
      await user.keyboard('c');

      expect(followed).toEqual([secondContext.getAttribute('href')]);
    });

    it('follows no Issue on i when the record’s trace has none', async () => {
      await renderLogs();
      const user = userEvent.setup();
      await user.click(await screen.findByText('checkout failed for user'));
      await screen.findByRole('link', { name: 'Trace →' });
      const followed = followedLinks();

      await user.keyboard('i');

      expect(followed).toEqual([]);
    });

    it('lists the keys that follow a record’s links in the shortcuts help', async () => {
      await renderLogs();
      await screen.findByText('payment declined');

      await userEvent.setup().keyboard('?');

      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).getByText('Open the log record’s trace')).toBeInTheDocument();
      expect(
        within(dialog).getByText('Show the log record in context ±30 sec'),
      ).toBeInTheDocument();
      expect(within(dialog).getByText('Open the log record’s first issue')).toBeInTheDocument();
      expect(within(dialog).queryByText('Leave context')).not.toBeInTheDocument();
    });

    it('moves through records with j and k and toggles the focused one with Enter or o', async () => {
      await renderLogs();
      const user = userEvent.setup();
      await screen.findByText('payment declined');

      await user.keyboard('j');
      expect(rowToggle('checkout failed for user')).toHaveFocus();
      await user.keyboard('j');
      expect(rowToggle('payment declined')).toHaveFocus();
      await user.keyboard('j');
      expect(rowToggle('payment declined')).toHaveFocus();
      await user.keyboard('k');
      expect(rowToggle('checkout failed for user')).toHaveFocus();
      await user.keyboard('k');
      expect(rowToggle('checkout failed for user')).toHaveFocus();

      await user.keyboard('{Enter}');
      expect(rowToggle('checkout failed for user')).toHaveAttribute('aria-expanded', 'true');
      await user.keyboard('o');
      expect(rowToggle('checkout failed for user')).toHaveAttribute('aria-expanded', 'false');
      expect(screen.queryByText('cart.size')).not.toBeInTheDocument();
    });

    it('starts from the last record on k when no record has focus', async () => {
      await renderLogs();
      await screen.findByText('payment declined');

      await userEvent.setup().keyboard('k');

      expect(rowToggle('payment declined')).toHaveFocus();
    });

    it('leaves the arrow keys to the page until a record has focus', async () => {
      await renderLogs();
      const user = userEvent.setup();
      await screen.findByText('payment declined');

      await user.keyboard('{ArrowDown}');
      expect(document.body).toHaveFocus();

      await user.keyboard('j{ArrowDown}');
      expect(rowToggle('payment declined')).toHaveFocus();
      await user.keyboard('{ArrowUp}');
      expect(rowToggle('checkout failed for user')).toHaveFocus();
    });

    it('leaves focus alone on j and k when no records are shown', async () => {
      server.use(http.get(`${BASE}/logs`, () => HttpResponse.json(page([]))));
      await renderLogs();
      await screen.findByRole('heading', { name: /^No log records/ });

      await userEvent.setup().keyboard('jk');

      expect(document.body).toHaveFocus();
    });

    it('does not toggle a row clicked to finish a text selection', async () => {
      await renderLogs();
      const cell = (await screen.findByText('payment declined')).closest('td') as HTMLElement;
      window.getSelection()?.selectAllChildren(cell);

      fireEvent.click(cell);

      expect(rowToggle('payment declined')).toHaveAttribute('aria-expanded', 'false');
      window.getSelection()?.removeAllRanges();
    });

    it('shows no records before the first page answers', async () => {
      const first = held();
      server.use(
        http.get(`${BASE}/logs`, () => first.answer(() => HttpResponse.json(page([LOG])))),
      );
      await renderLogs();

      await first.requested;
      await screen.findByRole('table');
      expect(recordRows()).toHaveLength(0);
      expect(announcer().textContent?.trim()).toBe('');
      first.release();
      await first.answered;
    });

    it('ignores o when no record has focus', async () => {
      await renderLogs();
      await screen.findByText('payment declined');

      await userEvent.setup().keyboard('o');

      expect(screen.queryByText('cart.size')).not.toBeInTheDocument();
    });

    it('focuses the search box on / and moves from it to the first record on ArrowDown', async () => {
      await renderLogs();
      const user = userEvent.setup();
      await screen.findByText('payment declined');
      const search = screen.getByRole('searchbox', { name: 'Search log body' });
      expect(search).toHaveAttribute('aria-keyshortcuts', '/');

      await user.keyboard('/');
      expect(search).toHaveFocus();
      expect(search).toHaveValue('');

      await user.keyboard('{ArrowDown}');
      expect(rowToggle('checkout failed for user')).toHaveFocus();
    });

    it('lets j and / be typed into the search box', async () => {
      await renderLogs();
      const user = userEvent.setup();
      await screen.findByText('payment declined');
      const search = screen.getByRole('searchbox', { name: 'Search log body' });

      await user.type(search, 'j/k');

      expect(search).toHaveValue('j/k');
      expect(search).toHaveFocus();
    });

    it('groups the shortcuts help by what the page shows', async () => {
      await renderLogs();
      await screen.findByText('payment declined');
      const user = userEvent.setup();

      await user.keyboard('?');
      let dialog = await screen.findByRole('dialog');
      expect(shortcutGroups(dialog)).toEqual(['Logs', 'Levels', 'Volume chart', 'Help']);
      expect(within(dialog).getByText('Search')).toBeInTheDocument();
      await user.keyboard('{Escape}');
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

      await startLive();
      await user.keyboard('?');
      dialog = await screen.findByRole('dialog');
      expect(shortcutGroups(dialog)).toEqual(['Logs', 'Levels', 'Help']);
    });

    it('lists the level keys in the shortcuts help', async () => {
      await renderLogs();
      await screen.findByText('payment declined');

      await userEvent.setup().keyboard('?');

      const dialog = await screen.findByRole('dialog');
      const group = within(dialog).getByRole('heading', { name: 'Levels' }).parentElement!;
      expect(
        within(group)
          .getAllByRole('term')
          .map((term) => [term.textContent?.trim(), term.nextElementSibling!.textContent?.trim()]),
      ).toEqual([
        ['Show or hide trace', '1'],
        ['Show or hide debug', '2'],
        ['Show or hide info', '3'],
        ['Show or hide warn', '4'],
        ['Show or hide error', '5'],
        ['Show or hide fatal', '6'],
        ['All levels', '0'],
      ]);
    });

    it('opens the shortcuts help on ?', async () => {
      await renderLogs();
      await screen.findByText('payment declined');

      await userEvent.setup().keyboard('?');

      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).getByText('Next log record')).toBeInTheDocument();
      expect(within(dialog).getByRole('heading', { name: 'Logs' })).toBeInTheDocument();
      expect(within(dialog).getByRole('heading', { name: 'Help' })).toBeInTheDocument();
      expect(within(dialog).getByText('Show these shortcuts')).toBeInTheDocument();
      const chart = within(dialog).getByRole('heading', { name: 'Volume chart' }).parentElement!;
      expect(
        within(chart)
          .getAllByRole('term')
          .map((term) => [
            term.textContent?.trim(),
            [...term.nextElementSibling!.querySelectorAll('kbd')].map((key) => key.textContent),
          ]),
      ).toEqual([
        ['Move between time buckets', ['←', '→']],
        ['Extend the selection', ['⇧ ←', '⇧ →']],
        ['First or last bucket', ['Home', 'End']],
        ['Show the logs in the selection', ['Enter']],
        ['Clear the selection', ['Esc']],
      ]);
    });

    it('focuses the toggle of a row clicked outside its buttons', async () => {
      await renderLogs();
      const user = userEvent.setup();

      await user.click(await screen.findByText('payment declined'));

      expect(rowToggle('payment declined')).toHaveFocus();
      expect(rowToggle('payment declined')).toHaveAttribute('aria-expanded', 'true');
    });

    it('returns focus to Add filter when the builder is dismissed with Escape', async () => {
      await renderLogs();
      const user = userEvent.setup();
      await screen.findByText('payment declined');
      await user.click(screen.getByRole('button', { name: 'Add filter' }));
      expect(screen.getByRole('combobox', { name: 'Filter key' })).toHaveFocus();

      await user.keyboard('{Escape}');

      await waitFor(() => expect(screen.getByRole('button', { name: 'Add filter' })).toHaveFocus());
      expect(screen.queryByRole('combobox', { name: 'Filter key' })).not.toBeInTheDocument();
    });

    it('closes an open suggestion list before the builder on Escape', async () => {
      await renderLogs();
      const user = userEvent.setup();
      await screen.findByText('payment declined');
      await user.click(screen.getByRole('button', { name: 'Add filter' }));
      await user.keyboard('{ArrowDown}');
      await screen.findByRole('listbox', { name: 'Filter key' });

      await user.keyboard('{Escape}');

      await waitFor(() => expect(screen.queryByRole('listbox')).not.toBeInTheDocument());
      expect(screen.getByRole('dialog', { name: 'Add filter' })).toBeInTheDocument();
      expect(screen.getByRole('combobox', { name: 'Filter key' })).toHaveFocus();

      await user.keyboard('{Escape}');

      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(screen.getByRole('button', { name: 'Add filter' })).toHaveFocus();
    });

    it('returns focus to Add filter after adding a filter', async () => {
      await renderLogs();
      const user = userEvent.setup();
      await screen.findByText('payment declined');

      await user.click(screen.getByRole('button', { name: 'Add filter' }));
      await user.type(screen.getByRole('combobox', { name: 'Filter key' }), 'user.id');
      await user.type(screen.getByRole('combobox', { name: 'Filter value' }), '42{Enter}');
      await waitFor(() => expect(screen.getByRole('button', { name: 'Add filter' })).toHaveFocus());
    });

    it('announces a copied record in a live region', async () => {
      await renderLogs();
      const user = userEvent.setup();
      await user.click(await screen.findByText('checkout failed for user'));

      await user.click(screen.getByRole('button', { name: 'Copy JSON' }));

      const announcement = await screen.findByText('Copied the log record as JSON.');
      expect(announcement).toHaveAttribute('role', 'status');
      expect(screen.getByRole('button', { name: 'Copied' })).toBeInTheDocument();
      expect(JSON.parse(await navigator.clipboard.readText())).toEqual(LOG);
      await waitFor(() => expect(screen.getByRole('button', { name: 'Copy JSON' })).toBeVisible(), {
        timeout: 2500,
      });
      expect(announcement.textContent?.trim()).toBe('');
    });

    it('clears the copy announcement even when the record is collapsed first', async () => {
      await renderLogs();
      const user = userEvent.setup();
      await user.click(await screen.findByText('checkout failed for user'));
      await user.click(screen.getByRole('button', { name: 'Copy JSON' }));
      await waitFor(() => expect(announcer()).toHaveTextContent('Copied the log record as JSON.'));

      await user.click(rowToggle('checkout failed for user'));

      await waitFor(() => expect(announcer().textContent?.trim()).toBe(''), { timeout: 2500 });
    });

    it('says so when the browser offers no clipboard', async () => {
      await renderLogs();
      const user = userEvent.setup();
      Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
      await user.click(await screen.findByText('checkout failed for user'));

      await user.click(screen.getByRole('button', { name: 'Copy JSON' }));

      expect(await screen.findByRole('button', { name: 'Couldn’t copy' })).toBeInTheDocument();
    });

    it('says so when the browser refuses the clipboard', async () => {
      await renderLogs();
      const user = userEvent.setup();
      vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('denied'));
      await user.click(await screen.findByText('checkout failed for user'));

      await user.click(screen.getByRole('button', { name: 'Copy JSON' }));

      expect(
        await screen.findByText('Couldn’t copy: the browser blocked clipboard access.'),
      ).toHaveAttribute('role', 'status');
      expect(screen.getByRole('button', { name: 'Couldn’t copy' })).toBeInTheDocument();
    });
  });
});
