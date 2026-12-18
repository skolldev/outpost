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

const docs = starlight({
  title: "Outpost Docs",
  disable404Route: true,
  favicon: "/favicon.ico",
  customCss: ["./src/styles/docs.css"],
  components: {
    Head: "./src/docs/Head.astro",
    EditLink: "./src/docs/EditLink.astro",
    PageTitle: "./src/docs/PageTitle.astro",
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
    section("Quick starts", "quick-starts"),
    section("Learn", "learn"),
    {
      label: "Guides",
      items: [
        section("Running Outpost", "guides/running"),
        section("Using Outpost", "guides/using"),
      ],
    },
    section("Reference", "reference"),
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
