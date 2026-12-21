export const GITHUB_URL = "https://github.com/skolldev/outpost";
export const DOCS_URL = "/docs/";

export const DESCRIPTION =
  "Open-source error tracking, logs, traces and uptime monitoring. Keep your Sentry SDKs and " +
  "run Outpost with one container and PostgreSQL.";

export const LICENSE = "AGPL-3.0";
export const LICENSE_URL = `${GITHUB_URL}/blob/main/LICENSE`;

export const VERIFIED_SDKS = [
  { name: "@sentry/angular", detail: "browser JavaScript" },
  { name: "sentry-spring-boot-4-starter", detail: "JVM" },
] as const;
