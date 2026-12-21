import { defineRouteMiddleware } from '@astrojs/starlight/route-data';
import { searchTitle } from './search-title.mjs';

/** Gives a page with a `seoTitle` that title in search results and link previews. Its heading stays `title`. */
export const onRequest = defineRouteMiddleware((context) => {
  const { entry, head } = context.locals.starlightRoute;
  const { seoTitle } = entry.data;
  if (!seoTitle) return;
  for (const element of head) {
    if (element.tag === 'title') element.content = searchTitle(seoTitle);
    if (element.attrs?.property === 'og:title') element.attrs.content = seoTitle;
  }
});
