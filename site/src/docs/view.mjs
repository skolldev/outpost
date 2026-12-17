/** Flip to true to put the docs on the live site. */
export const LAUNCHED = false;

const VIEWS = ['published', 'upcoming'];

/**
 * Which docs a build contains:
 * - `published`: what readers see, without content marked `next`
 * - `upcoming`: what readers will see after the next release
 * - `null`: none
 *
 * `DOCS` picks one. Without it, a build has the published docs once launched.
 */
export function docsView(env = process.env.DOCS, launched = LAUNCHED) {
  if (!env) return launched ? 'published' : null;
  if (!VIEWS.includes(env)) throw new Error(`DOCS is "${env}". Use ${VIEWS.join(' or ')}.`);
  return env;
}
