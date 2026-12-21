import { DESCRIPTION, GITHUB_URL, LICENSE_URL } from './consts';

const site = import.meta.env.SITE;
const url = (path: string) => new URL(path, site).href;

const WEBSITE = { '@id': url('/#website') };
const APPLICATION = { '@id': url('/#software') };

export const landingPage = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'WebSite',
      ...WEBSITE,
      name: 'Outpost',
      url: url('/'),
      description: DESCRIPTION,
      inLanguage: 'en',
      about: APPLICATION,
    },
    {
      '@type': 'SoftwareApplication',
      ...APPLICATION,
      name: 'Outpost',
      url: url('/'),
      description: DESCRIPTION,
      applicationCategory: 'DeveloperApplication',
      applicationSubCategory: 'Error tracking',
      operatingSystem: 'Docker, Kubernetes',
      softwareRequirements: 'PostgreSQL',
      softwareHelp: url('/docs/'),
      featureList: [
        'Error tracking with Sentry SDKs',
        'Log search and live logs',
        'Distributed tracing',
        'OpenTelemetry logs and traces over OTLP/HTTP',
        'Performance monitoring',
        'Releases and source maps',
        'Uptime monitoring',
        'Webhook and Microsoft Teams notifications',
        'Read-only MCP endpoint for coding agents',
        'Terminal interface',
      ],
      image: url('/og-image.png'),
      license: LICENSE_URL,
      isAccessibleForFree: true,
      offers: { '@type': 'Offer', price: 0, priceCurrency: 'USD' },
      sameAs: GITHUB_URL,
    },
    {
      '@type': 'SoftwareSourceCode',
      '@id': url('/#source'),
      name: 'Outpost',
      description: DESCRIPTION,
      codeRepository: GITHUB_URL,
      license: LICENSE_URL,
      programmingLanguage: ['Java', 'TypeScript'],
      targetProduct: APPLICATION,
    },
  ],
};

interface ArticlePage {
  path: string;
  title: string;
  description: string;
  published?: string;
}

/** A page outside the docs: an article when it has a date, otherwise a plain page. */
export const articlePage = ({ path, title, description, published }: ArticlePage) => ({
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': published ? 'TechArticle' : 'WebPage',
      ...(published ? { headline: title, datePublished: published } : { name: title }),
      description,
      url: url(path),
      image: url('/og-image.png'),
      inLanguage: 'en',
      isPartOf: { '@type': 'WebSite', ...WEBSITE, name: 'Outpost', url: url('/') },
      about: { '@type': 'SoftwareApplication', ...APPLICATION, name: 'Outpost', url: url('/') },
    },
  ],
});

interface DocsPage {
  path: string;
  title: string;
  description?: string;
}

/** Sidebar sections have no page of their own, so they are not in the breadcrumbs. */
export function docsPage({ path, title, description }: DocsPage) {
  const isHome = path === '/docs/';
  const trail = [
    { name: 'Outpost', path: '/' },
    { name: 'Docs', path: '/docs/' },
    ...(isHome ? [] : [{ name: title, path }]),
  ];
  const breadcrumbs = {
    '@type': 'BreadcrumbList',
    itemListElement: trail.map((item, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: item.name,
      item: url(item.path),
    })),
  };
  const article = {
    '@type': 'TechArticle',
    headline: title,
    description,
    url: url(path),
    image: url('/og-image.png'),
    inLanguage: 'en',
    isPartOf: { '@type': 'WebSite', ...WEBSITE, name: 'Outpost', url: url('/') },
    about: { '@type': 'SoftwareApplication', ...APPLICATION, name: 'Outpost', url: url('/') },
  };
  return { '@context': 'https://schema.org', '@graph': isHome ? [breadcrumbs] : [breadcrumbs, article] };
}
