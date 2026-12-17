const VERSION = /^\d+\.\d+(\.[1-9]\d*)?$/;

export const isSince = (value) => value === 'next' || VERSION.test(value);

/** 0.6.0 is "0.6". A patch release is named in full, because 0.6.0 lacks what it adds. */
export const sinceVersion = (outpostVersion) => outpostVersion.replace(/\.0$/, '');

export const sinceLabel = (version) =>
  version === 'next' ? 'In the next version' : `Since ${version}`;

/**
 * Handles `:::since{version="0.6"}` and `:::until{version="next"}`.
 *
 * Hidden blocks are removed before headings are collected, so they leave the
 * table of contents and the search index too.
 */
export function versionBlocks(view) {
  return {
    name: 'outpost-version-blocks',
    containerDirective(node, ctx) {
      if (node.name !== 'since' && node.name !== 'until') return;

      const version = node.attributes?.version;
      const valid = node.name === 'since' ? isSince(version) : version === 'next';
      if (!valid) {
        const expected = node.name === 'since' ? '"next" or a version such as "0.6"' : '"next"';
        throw new Error(
          `:::${node.name} in ${ctx.fileURL?.pathname ?? 'a page'} needs version=${expected}, not "${version}".`,
        );
      }

      const hidden = version === 'next' && (node.name === 'since') !== (view === 'upcoming');
      if (hidden) {
        ctx.removeNode(node);
        return;
      }

      const children = [...node.children];
      if (node.name === 'since') {
        children.unshift({
          type: 'paragraph',
          data: { hName: 'p', hProperties: { class: 'since-label' } },
          children: [{ type: 'text', value: sinceLabel(version) }],
        });
      }
      return {
        type: 'paragraph',
        data: { hName: 'div', hProperties: { class: node.name } },
        children,
      };
    },
  };
}
