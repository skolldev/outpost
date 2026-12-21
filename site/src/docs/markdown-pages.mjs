import { markdownPath } from './markdown-path.mjs';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { select, selectAll } from 'hast-util-select';
import rehypeParse from 'rehype-parse';
import rehypeRemark from 'rehype-remark';
import remarkGfm from 'remark-gfm';
import remarkStringify from 'remark-stringify';
import { unified } from 'unified';

const parser = unified().use(rehypeParse);
const toMarkdown = unified()
  .use(rehypeRemark, {
    handlers: {
      pre: (_state, node) => ({
        type: 'code',
        lang: node.properties.dataLanguage ?? null,
        meta: node.properties.dataTitle ? `title="${node.properties.dataTitle}"` : null,
        value: node.properties.dataCode,
      }),
    },
  })
  .use(remarkGfm)
  .use(remarkStringify, { bullet: '-' });

const text = (node) =>
  node.type === 'text' ? node.value : (node.children ?? []).map(text).join('');

const element = (tagName, children, properties = {}) => ({
  type: 'element',
  tagName,
  properties,
  children,
});

/** Replaces each match of `selector` under `root` with what `change` returns (nothing removes it). */
function replaceAll(root, selector, change) {
  const matches = new Set(selectAll(selector, root));
  const visit = (node) => {
    if (!node.children) return;
    node.children = node.children.flatMap((child) => {
      if (!matches.has(child)) return [child];
      const replacement = change(child);
      return replacement ? [replacement] : [];
    });
    node.children.forEach(visit);
  };
  visit(root);
}

/**
 * A built docs page as Markdown: its title, description and content as readers see
 * them, with links made absolute so the text works out of context.
 */
export function pageToMarkdown(html, site) {
  const page = parser.parse(html);
  const title = text(select('h1#_top', page)).trim();
  const description = select('meta[name="description"]', page)?.properties.content;
  const content = select('.sl-markdown-content', page);

  replaceAll(content, '.installer, .sl-anchor-link, a[id]:not([href]):empty, [data-copy-markdown], [data-screenshot=dark], link, script, style', () => undefined);
  replaceAll(content, '.expressive-code', (frame) => {
    const pre = select('pre', frame);
    return element('pre', [], {
      dataLanguage: pre.properties.dataLanguage,
      dataTitle: select('figcaption .title', frame) && text(select('figcaption .title', frame)),
      dataCode: select('button[data-code]', frame).properties.dataCode.replaceAll('\u007f', '\n'),
    });
  });
  replaceAll(content, 'aside.starlight-aside', (aside) =>
    element('blockquote', [
      element('p', [element('strong', [{ type: 'text', value: text(select('.starlight-aside__title', aside)).trim() }])]),
      ...select('.starlight-aside__content', aside).children,
    ]),
  );
  replaceAll(content, '.since-label', (label) => element('p', [element('strong', label.children)]));
  for (const node of selectAll('a[href], img[src]', content)) {
    const key = node.tagName === 'a' ? 'href' : 'src';
    if (node.properties[key].startsWith('/')) node.properties[key] = new URL(node.properties[key], site).href;
  }

  const body = toMarkdown.stringify(toMarkdown.runSync({ type: 'root', children: content.children })).trim();
  const head = [`# ${title}`, description && `> ${description}`].filter(Boolean);
  return { title, description, markdown: [...head, body].join('\n\n') + '\n' };
}

/** The sections of the docs sidebar, in order, each with the paths of its pages. */
export function sidebarSections(html) {
  const sidebar = select('nav.sidebar ul.top-level', parser.parse(html));
  const sections = [];
  const visit = (list, labels) => {
    for (const item of list.children.filter((child) => child.tagName === 'li')) {
      const group = item.children.find((child) => child.tagName === 'details');
      if (!group) continue;
      const label = [...labels, text(select('.group-label', group)).trim()];
      const pages = selectAll(':scope > ul > li > a', group)
        .map((link) => link.properties.href)
        .filter((href) => !href.includes('#'));
      if (pages.length > 0) sections.push({ label: label.join(': '), pages });
      for (const nested of group.children.filter((child) => child.tagName === 'ul')) visit(nested, label);
    }
  };
  visit(sidebar, []);
  return sections;
}

/** The pages in reading order: the docs home, then the sidebar. */
const inOrder = (sections) => ['/docs/', ...sections.flatMap(({ pages }) => pages)];

/** `llms.txt`: what Outpost is, what to read to evaluate it, and a link to each page's Markdown in sidebar order. */
export function llmsTxt({ summary, details, evaluate, sections, pages, site }) {
  const remaining = new Set(pages.keys());
  for (const path of inOrder(sections)) {
    if (!pages.has(path)) throw new Error(`Unknown docs page in sidebar: ${path}`);
    if (!remaining.delete(path)) throw new Error(`Duplicate docs page in sidebar: ${path}`);
  }
  if (remaining.size) throw new Error(`Missing docs pages in sidebar: ${[...remaining].join(', ')}`);

  const link = ({ title, url, description }) => `- [${title}](${url})${description ? `: ${description}` : ''}`;
  const line = (path) => {
    if (!pages.has(path)) throw new Error(`Unknown docs page: ${path}`);
    return link({ ...pages.get(path), url: new URL(markdownPath(path), site).href });
  };
  return [
    '# Outpost',
    `> ${summary}`,
    ...details,
    `The docs pages below link to the Markdown of the pages at ${new URL('/docs/', site).href}. ` +
      `${new URL('/llms-full.txt', site).href} has all of them in one file.`,
    ['## Evaluate Outpost', evaluate.map((page) => (typeof page === 'string' ? line(page) : link(page))).join('\n')].join('\n\n'),
    ['## Overview', line('/docs/')].join('\n\n'),
    ...sections.map(({ label, pages }) => [`## ${label}`, pages.map(line).join('\n')].join('\n\n')),
  ].join('\n\n') + '\n';
}

/** `llms-full.txt`: every page's Markdown, in reading order. */
export const llmsFullTxt = (sections, pages) =>
  inOrder(sections).map((path) => pages.get(path).markdown).join('\n');

/**
 * Writes a Markdown copy of each docs page next to it, and `llms.txt` and
 * `llms-full.txt` at the root. It works on the built pages, so hidden `next`
 * blocks stay hidden.
 */
export function markdownPages(intro) {
  let site;
  return {
    name: 'outpost-markdown-pages',
    hooks: {
      'astro:config:done': ({ config }) => {
        site = config.site;
      },
      'astro:build:done': ({ dir }) => {
        const root = fileURLToPath(dir);
        const pages = new Map();
        for (const entry of readdirSync(join(root, 'docs'), { recursive: true, withFileTypes: true })) {
          if (entry.name !== 'index.html') continue;
          const path = '/' + relative(root, entry.parentPath).split(sep).join('/') + '/';
          const page = pageToMarkdown(readFileSync(join(entry.parentPath, entry.name), 'utf8'), site);
          writeFileSync(join(root, markdownPath(path)), page.markdown);
          pages.set(path, page);
        }

        const sections = sidebarSections(readFileSync(join(root, 'docs/index.html'), 'utf8'));
        writeFileSync(join(root, 'llms.txt'), llmsTxt({ ...intro, sections, pages, site }));
        writeFileSync(join(root, 'llms-full.txt'), llmsFullTxt(sections, pages));
      },
    },
  };
}
