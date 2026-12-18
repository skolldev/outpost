/** `/docs/learn/issues/` is served as Markdown at `/docs/learn/issues.md`. */
export const markdownPath = (path) => `${path.replace(/\/$/, '')}.md`;
