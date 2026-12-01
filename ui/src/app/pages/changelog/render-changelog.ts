import { Marked } from 'marked';

const markdown = new Marked({ async: false, gfm: true });

const RELEASE_HEADING = /^## (\d{4}-\d{2}-\d{2})[ \t]*$/gm;

const DATE_FORMAT = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

export function renderChangelog(source: string): string {
  if (!/^## /m.test(source)) return '';

  const body = source.replace(/^# .*$/gm, '').replace(RELEASE_HEADING, (heading, date: string) => {
    const parsed = new Date(`${date}T00:00:00Z`);
    return Number.isNaN(parsed.getTime()) ? heading : `## ${DATE_FORMAT.format(parsed)}`;
  });

  return markdown.parse(body, { async: false });
}
