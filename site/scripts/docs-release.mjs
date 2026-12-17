import { markdownToMdast, mdxToMdast } from 'satteri';

/** 0.6.0 is "0.6". A patch release is named in full, because 0.6.0 lacks what it adds. */
const label = (version) => version.replace(/\.0$/, '');

function* blocks(node) {
  if (node.type === 'containerDirective' && node.attributes?.version === 'next') {
    yield node;
    if (node.name === 'until') return;
  }
  for (const child of node.children ?? []) yield* blocks(child);
}

function join(before, after) {
  const head = before.trimEnd();
  const tail = after.replace(/^\s*\n/, '');
  if (head === '') return tail;
  return tail.trim() === '' ? `${head}\n` : `${head}\n\n${tail}`;
}

/**
 * Publishes what a page marks as `next`: `since` gets the version, and `until`
 * goes with everything in it. The site's own parser finds the blocks, so an
 * example inside a code block is left alone.
 */
export function publishNext(source, version, { mdx = false } = {}) {
  const tree = (mdx ? mdxToMdast : markdownToMdast)(source, { features: { directive: true } });
  let page = source;

  for (const block of [...blocks(tree)].reverse()) {
    const { start, end } = block.position;
    const before = page.slice(0, start.offset);
    page =
      block.name === 'until'
        ? join(before, page.slice(end.offset))
        : before + page.slice(start.offset).replace(/version\s*=\s*(["']?)next\1/, `version="${label(version)}"`);
  }

  // Quoted, because YAML reads 0.10 as the number 0.1.
  const frontmatter = /^---\n[\s\S]*?\n---\n/;
  return page.replace(frontmatter, (yaml) =>
    yaml.replace(/^(since:[ \t]*)(["']?)next\2(?=[ \t]*(#.*)?$)/m, `$1"${label(version)}"`),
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
