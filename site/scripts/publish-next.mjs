import { markdownToMdast, mdxToMdast } from 'satteri';
import { sinceVersion } from '../src/docs/version-blocks.mjs';

function* blocks(node) {
  if (node.type === 'containerDirective' && node.attributes?.version === 'next') {
    yield node;
    if (node.name === 'until') return;
  }
  for (const child of node.children ?? []) yield* blocks(child);
}

const isBlank = (line) => /^[>\s]*$/.test(line);

/** Removes the lines of a block that starts after `prefix`: an indent, a quote or a list marker. */
function withoutBlock(lines, { start, end }, prefix) {
  const before = lines.slice(0, start.line - 1);
  const after = lines.slice(end.line);
  while (after.length > 0 && isBlank(after[0])) after.shift();

  if (after.length === 0) {
    while (before.length > 0 && isBlank(before.at(-1))) before.pop();
    return [...before, ''];
  }
  if (/([-*+]|\d+[.)])\s+$/.test(prefix)) {
    const sameItem = isBlank(after[0].slice(0, prefix.length));
    if (sameItem) after[0] = prefix + after[0].slice(prefix.length);
  } else if (before.length > 0 && !isBlank(before.at(-1))) {
    before.push(prefix.trimEnd());
  }
  return [...before, ...after];
}

/**
 * Publishes what a page marks as `next`: `since` gets the version, and `until`
 * goes with everything in it. The site's own parser finds the blocks, so an
 * example inside a code block is left alone.
 */
export function publishNext(source, version, { mdx = false } = {}) {
  const tree = (mdx ? mdxToMdast : markdownToMdast)(source, { features: { directive: true } });
  const since = sinceVersion(version);
  let lines = source.split('\n');

  // Last block first, so that the line numbers of the others stay right.
  for (const { name, position } of [...blocks(tree)].reverse()) {
    if (name === 'until') {
      const lineStart = source.lastIndexOf('\n', position.start.offset - 1) + 1;
      lines = withoutBlock(lines, position, source.slice(lineStart, position.start.offset));
    } else {
      const opening = position.start.line - 1;
      lines[opening] = lines[opening].replace(/version\s*=\s*(["']?)next\1/, `version="${since}"`);
    }
  }

  // Quoted, because YAML reads 0.10 as the number 0.1.
  return lines
    .join('\n')
    .replace(/^---\n[\s\S]*?\n---\n/, (frontmatter) =>
      frontmatter.replace(/^(since:[ \t]*)(["']?)next\2(?=[ \t]*(#.*)?$)/m, `$1"${since}"`),
    );
}

const MINOR = /(ghcr\.io\/skolldev\/outpost:|follows (?=\d+\.\d+\.x))(\d+)\.(\d+)(?!\d|\.\d)/g;

/** Moves the minor version that examples pin. A newer one stays. */
export function pinExamples(text, version) {
  const [major, minor] = version.split('.').map(Number);
  return text.replace(MINOR, (pinned, prefix, oldMajor, oldMinor) =>
    (major - oldMajor || minor - oldMinor) > 0 ? `${prefix}${major}.${minor}` : pinned,
  );
}
