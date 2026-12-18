// @ts-check
import { satteri } from "@astrojs/markdown-satteri";
import starlight from "@astrojs/starlight";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "astro/config";
import { markdownPages } from "./src/docs/markdown-pages.mjs";
import { versionBlocks } from "./src/docs/version-blocks.mjs";
import { docsView } from "./src/docs/view.mjs";

const view = docsView();

const section = (label, directory) => ({
  label,
  items: [{ autogenerate: { directory: `docs/${directory}` } }],
});

const quickStart = (name) => ({ slug: `docs/quick-starts/${name}` });

const docs = starlight({
  title: "Outpost Docs",
  disable404Route: true,
  pagination: false,
  favicon: "/favicon.ico",
  customCss: ["./src/styles/docs.css"],
  components: {
    Head: "./src/docs/Head.astro",
    EditLink: "./src/docs/EditLink.astro",
    PageTitle: "./src/docs/PageTitle.astro",
    Search: "./src/docs/Search.astro",
    SiteTitle: "./src/docs/SiteTitle.astro",
    ThemeSelect: "./src/docs/ThemeSelect.astro",
  },
  editLink: {
    baseUrl: "https://github.com/skolldev/outpost/edit/main/site/",
  },
  social: [
    {
      icon: "github",
      label: "GitHub",
      href: "https://github.com/skolldev/outpost",
    },
  ],
  head: [
    {
      tag: "meta",
      attrs: {
        property: "og:image",
        content: "https://getoutpost.dev/og-image.png",
      },
    },
  ],
  sidebar: [
    {
      label: "Getting started",
      items: [
        { slug: "docs/learn/what-outpost-is" },
        quickStart("run-outpost"),
        quickStart("connect-your-app"),
        { slug: "docs/guides/using/move-from-sentry" },
      ],
    },
    {
      label: "Integrations",
      items: [
        { ...quickStart("sentry-sdk"), label: "Sentry SDK setup" },
        quickStart("opentelemetry"),
        {
          label: "Frontend",
          collapsed: true,
          items: [
            { label: "Angular", link: "/docs/quick-starts/sentry-sdk/#angular" },
            quickStart("react"),
            quickStart("nextjs"),
            quickStart("vue"),
          ],
        },
        {
          label: "Backend",
          collapsed: true,
          items: [
            { label: "Spring Boot", link: "/docs/quick-starts/sentry-sdk/#spring-boot" },
            quickStart("go"),
            quickStart("nodejs"),
            quickStart("python"),
          ],
        },
        {
          label: "Developer tools",
          collapsed: true,
          items: [quickStart("coding-agent"), quickStart("outpost-tui")],
        },
      ],
    },
    section("Features", "features"),
    { ...section("Concepts", "learn"), collapsed: true },
    {
      label: "Guides",
      collapsed: true,
      items: [
        section("Running Outpost", "guides/running"),
        section("Using Outpost", "guides/using"),
      ],
    },
    { ...section("Reference", "reference"), collapsed: true },
  ],
});

export default defineConfig({
  site: "https://getoutpost.dev",
  // Astro 7 defaults to "jsx", which drops the space between text and an inline
  // element that starts on the next line.
  compressHTML: true,
  // Rendered pages are cached, and the cache does not know which view they are.
  cacheDir: `./node_modules/.astro/${view ?? "site"}`,
  markdown: {
    processor: satteri({ mdastPlugins: view ? [versionBlocks(view)] : [] }),
  },
  integrations: view
    ? [
        docs,
        markdownPages({
          summary:
            "Outpost is self-hosted error tracking and observability. It receives telemetry from " +
            "Sentry SDKs and OpenTelemetry exporters, and runs as one container next to one " +
            "PostgreSQL database.",
        }),
      ]
    : [],
  vite: {
    plugins: [tailwindcss()],
  },
});
