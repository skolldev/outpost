import ts from 'typescript';

import { isToolDirective } from './directive.ts';

export interface Comment {
  start: number;
  end: number;
  startLine: number;
  endLine: number;
  text: string;
}

export const SUPPORTED = /\.(?:[cm]?[jt]s|html|css)$/;

export function scan(fileName: string, source: string): Comment[] {
  const ranges = fileName.endsWith('.html')
    ? matchAll(source, /<!--[\s\S]*?-->/g)
    : fileName.endsWith('.css')
      ? matchAll(source, /\/\*[\s\S]*?\*\//g)
      : scriptComments(fileName, source);
  return ranges
    .filter(([start, end]) => !isToolDirective(source.slice(start, end)))
    .map(([start, end]) => ({
      start,
      end,
      startLine: lineAt(source, start),
      endLine: lineAt(source, end),
      text: source.slice(start, end),
    }));
}

export function strip(source: string, comments: readonly Comment[]): string {
  let out = source;
  for (const { start, end } of [...comments].sort((a, b) => b.start - a.start)) {
    const lineStart = out.lastIndexOf('\n', start - 1) + 1;
    const newline = out.indexOf('\n', end);
    const lineEnd = newline === -1 ? out.length : newline;
    const before = out.slice(lineStart, start);
    const after = out.slice(end, lineEnd);
    if (!before.trim() && !after.trim()) {
      out = out.slice(0, lineStart) + out.slice(newline === -1 ? lineEnd : lineEnd + 1);
      out = collapseBlankLine(out, lineStart);
    } else if (!after.trim()) {
      out = out.slice(0, lineStart) + before.trimEnd() + out.slice(lineEnd);
    } else {
      const gap = /(?:^|[\s([{])$/.test(before) ? /^[ \t]*/.exec(after)![0].length : 0;
      out = out.slice(0, start) + out.slice(end + gap);
    }
  }
  return out;
}

function collapseBlankLine(source: string, lineStart: number): string {
  const previousIsBlank = lineStart === 0 || /\n[ \t]*\n$/.test(source.slice(0, lineStart));
  const next = /^[ \t]*\n/.exec(source.slice(lineStart));
  return previousIsBlank && next
    ? source.slice(0, lineStart) + source.slice(lineStart + next[0].length)
    : source;
}

function scriptComments(fileName: string, source: string): [number, number][] {
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true);
  const found: [number, number][] = [];
  const visit = (node: ts.Node) => {
    const children = node.getChildren(file);
    if (children.length === 0) {
      found.push(...triviaComments(source, node.getFullStart(), node.getStart(file)));
    }
    for (const child of children) visit(child);
  };
  visit(file);
  return found;
}

function triviaComments(source: string, from: number, to: number): [number, number][] {
  const found: [number, number][] = [];
  let i = from;
  while (i < to) {
    if (source.startsWith('//', i)) {
      const newline = source.indexOf('\n', i);
      const end = newline === -1 || newline > to ? to : newline;
      found.push([i, source[end - 1] === '\r' ? end - 1 : end]);
      i = end;
    } else if (source.startsWith('/*', i)) {
      const end = source.indexOf('*/', i + 2) + 2;
      found.push([i, end]);
      i = end;
    } else {
      i++;
    }
  }
  return found;
}

function matchAll(source: string, pattern: RegExp): [number, number][] {
  return [...source.matchAll(pattern)].map((m) => [m.index, m.index + m[0].length]);
}

function lineAt(source: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset; i++) if (source.charCodeAt(i) === 10) line++;
  return line;
}
