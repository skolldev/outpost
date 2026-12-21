export const ORIGIN = 'https://getoutpost.dev';

/** Not indexable: Cloudflare serves it with a 404 status. */
const NOT_FOUND = '/404/';

export function readSeo(root) {
  const meta = (selector, attribute = 'content') =>
    root.querySelector(selector)?.getAttribute(attribute)?.trim() ?? '';
  return {
    title: root.querySelector('head title')?.text.trim() ?? '',
    description: meta('head meta[name="description"]'),
    canonical: meta('head link[rel="canonical"]', 'href'),
    robots: meta('head meta[name="robots"]'),
    h1s: root.querySelectorAll('h1').length,
    images: root.querySelectorAll('img').map((image) => ({
      src: image.getAttribute('src'),
      complete: ['alt', 'width', 'height'].every((name) => image.hasAttribute(name)),
    })),
    structuredData: root
      .querySelectorAll('script[type="application/ld+json"]')
      .map((script) => script.rawText),
  };
}

const requiredTypes = (path) => {
  if (path === '/') return ['WebSite', 'SoftwareApplication', 'SoftwareSourceCode'];
  if (path === '/docs/') return ['BreadcrumbList'];
  if (path.startsWith('/blog/')) return ['TechArticle'];
  return path.startsWith('/docs/') ? ['BreadcrumbList', 'TechArticle'] : [];
};

function structuredDataProblems(path, scripts) {
  const types = new Set();
  for (const script of scripts) {
    let data;
    try {
      data = JSON.parse(script);
    } catch {
      return ['has structured data that is not valid JSON'];
    }
    if (data['@context'] !== 'https://schema.org') return ['has structured data without the schema.org context'];
    for (const item of data['@graph'] ?? [data]) types.add(item['@type']);
  }
  return requiredTypes(path)
    .filter((type) => !types.has(type))
    .map((type) => `has no ${type} structured data`);
}

function pageProblems(path, seo) {
  return [
    !seo.title && 'has no title',
    !seo.description && 'has no meta description',
    seo.canonical !== ORIGIN + path && `has the canonical URL "${seo.canonical}"`,
    /noindex|none/i.test(seo.robots) && 'is kept out of search by its robots meta tag',
    seo.h1s !== 1 && `has ${seo.h1s} h1 headings instead of one`,
    ...seo.images
      .filter((image) => !image.complete)
      .map((image) => `has an image without alt, width or height: ${image.src}`),
    ...structuredDataProblems(path, seo.structuredData),
  ]
    .filter(Boolean)
    .map((problem) => `${path} ${problem}`);
}

function duplicates(pages, field) {
  const paths = Map.groupBy(pages, ([, { seo }]) => seo[field]);
  return [...paths]
    .filter(([value, sharing]) => value && sharing.length > 1)
    .map(([value, sharing]) => `${sharing.map(([path]) => path).join(' and ')} share the ${field} "${value}"`);
}

/** What keeps a page of the built site from being found, or described well, by a search engine. */
export function seoProblems(site) {
  const pages = [...site.pages].filter(([path]) => path !== NOT_FOUND);
  const urls = new Set(pages.map(([path]) => ORIGIN + path));
  const inSitemap = new Set(site.sitemap);
  return [
    ...pages.flatMap(([path, { seo }]) => pageProblems(path, seo)),
    ...duplicates(pages, 'title'),
    ...duplicates(pages, 'description'),
    ...[...urls].filter((url) => !inSitemap.has(url)).map((url) => `${url} is missing from the sitemap`),
    ...site.sitemap.filter((url) => !urls.has(url)).map((url) => `the sitemap lists ${url}, which is not a page`),
    ...(site.robots.split('\n').includes(`Sitemap: ${ORIGIN}/sitemap-index.xml`)
      ? []
      : ['robots.txt does not declare the sitemap']),
  ];
}
