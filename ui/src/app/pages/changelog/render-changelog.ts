import { Marked } from 'marked';

const markdown = new Marked({ async: false, gfm: true });

const VERSION_HEADING = /^## (\d+\.\d+\.\d+) — (\d{4}-\d{2}-\d{2})[ \t]*$/gm;

const DATE_FORMAT = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

export function renderChangelog(source: string): string {
  if (!/^## /m.test(source)) return '';

  const body = source
    .replace(/^# .*$/gm, '')
    .replace(VERSION_HEADING, (heading, version: string, date: string) => {
      const parsed = new Date(`${date}T00:00:00Z`);
      return Number.isNaN(parsed.getTime())
        ? heading
        : `## ${version} — ${DATE_FORMAT.format(parsed)}`;
    });

  return markdown.parse(body, { async: false });
}
