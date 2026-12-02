import { CHANGE_TYPE_LABELS, CHANGE_TYPES, CHANGELOG_PATH, type ChangeType } from './config.ts';
import { CliError } from './errors.ts';

export interface ChangelogItem {
  type: ChangeType;
  summary: string;
}

interface Subsection {
  heading: string;
  lines: string[];
}

const TITLE = '# Changelog';

export interface VersionSection {
  version: string;
  date: string;
}

const SECTION_VERSION = /^## (\d+\.\d+\.\d+)(?:\s|$)/;

export function latestVersion(changelog: string): string | undefined {
  for (const line of changelog.replace(/\r\n/g, '\n').split('\n')) {
    if (/^## /.test(line)) return SECTION_VERSION.exec(line)?.[1];
  }
  return undefined;
}

export function releaseNotes(changelog: string, version: string): string {
  const lines = changelog.replace(/\r\n/g, '\n').split('\n');
  const start = lines.findIndex((line) => SECTION_VERSION.exec(line)?.[1] === version);
  if (start === -1) throw new CliError(`${CHANGELOG_PATH} has no section for ${version}.`);
  const end = lines.findIndex((line, index) => index > start && /^## /.test(line));
  return finish(trimBlank(lines.slice(start + 1, end === -1 ? undefined : end)));
}

export function mergeIntoChangelog(
  existing: string,
  target: VersionSection,
  items: readonly ChangelogItem[],
  unpublished?: string,
): string {
  let lines = existing.replace(/\r\n/g, '\n').split('\n');
  if (existing.trim() === '') lines = [TITLE];
  if (!lines.some((line) => /^# /.test(line))) lines = [TITLE, '', ...lines];
  if (items.length === 0) return finish(lines);

  const titleIndex = lines.findIndex((line) => /^# /.test(line));
  const sectionStarts = lines.flatMap((line, index) =>
    index > titleIndex && /^## /.test(line) ? [index] : [],
  );
  const heading = `## ${target.version} — ${target.date}`;
  const sectionIndex = sectionStarts.find((index) => {
    const version = SECTION_VERSION.exec(lines[index] ?? '')?.[1];
    return version !== undefined && (version === target.version || version === unpublished);
  });

  if (sectionIndex === undefined) {
    const insertAt = sectionStarts[0] ?? lines.length;
    const section = [heading, '', ...renderSubsections(mergeSubsections([], items)), ''];
    return finish([...lines.slice(0, insertAt), '', ...section, ...lines.slice(insertAt)]);
  }

  const sectionEnd = sectionStarts.find((index) => index > sectionIndex) ?? lines.length;
  const { preamble, subsections } = parseSection(lines.slice(sectionIndex + 1, sectionEnd));
  const section = [
    heading,
    '',
    ...preamble,
    '',
    ...renderSubsections(mergeSubsections(subsections, items)),
  ];
  return finish([...lines.slice(0, sectionIndex), ...section, '', ...lines.slice(sectionEnd)]);
}

function parseSection(body: string[]): { preamble: string[]; subsections: Subsection[] } {
  const preamble: string[] = [];
  const subsections: Subsection[] = [];
  for (const line of body) {
    const current = subsections.at(-1);
    if (/^### /.test(line)) subsections.push({ heading: line.slice(4).trim(), lines: [] });
    else if (current) current.lines.push(line);
    else preamble.push(line);
  }
  return { preamble: trimBlank(preamble), subsections };
}

function mergeSubsections(existing: Subsection[], items: readonly ChangelogItem[]): Subsection[] {
  const subsections = existing.map((subsection) => ({
    ...subsection,
    lines: trimBlank(subsection.lines),
  }));

  for (const type of CHANGE_TYPES) {
    const bullets = items
      .filter((item) => item.type === type)
      .map((item) => `- ${item.summary.trim()}`);
    if (bullets.length === 0) continue;

    const label = CHANGE_TYPE_LABELS[type];
    const match = subsections.find(
      (subsection) => subsection.heading.toLowerCase() === label.toLowerCase(),
    );
    if (match) {
      match.lines.push(...bullets);
      continue;
    }

    const order = CHANGE_TYPES.indexOf(type);
    const before = subsections.findIndex((subsection) => labelOrder(subsection.heading) > order);
    subsections.splice(before === -1 ? subsections.length : before, 0, {
      heading: label,
      lines: bullets,
    });
  }
  return subsections;
}

function labelOrder(heading: string): number {
  return CHANGE_TYPES.findIndex(
    (type) => CHANGE_TYPE_LABELS[type].toLowerCase() === heading.toLowerCase(),
  );
}

function renderSubsections(subsections: Subsection[]): string[] {
  return subsections.flatMap((subsection) => [
    `### ${subsection.heading}`,
    '',
    ...subsection.lines,
    '',
  ]);
}

function trimBlank(lines: string[]): string[] {
  const result = [...lines];
  while (result[0]?.trim() === '') result.shift();
  while (result.at(-1)?.trim() === '') result.pop();
  return result;
}

function finish(lines: string[]): string {
  return `${lines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()}\n`;
}
