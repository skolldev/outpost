---
title: Upload source maps
description: Upload a browser app's source maps from CI with sentry-cli, so that its stack traces show your source.
sidebar:
  order: 1
---

Outpost needs your source maps to turn minified stack frames back into your source, as
[Symbolication](/docs/learn/issues/#symbolication) explains. Upload them for each Release, before you
deploy it.

You need a Project whose SDK sets `release`, as in the
[Sentry SDK quick start](/docs/quick-starts/sentry-sdk/), and a build that writes source maps.

These steps were run against Outpost 0.5 with `@sentry/cli` 4.8.

## Create an API Token

1. Open **Settings → API tokens** and choose **New token**.
2. Name it, and choose **Installation** as the **Owner** so that it outlives your account. Only an Admin
   can. A Member chooses **Personal**.
3. Check the [`artifacts:write`](/docs/reference/scopes/#artifactswrite) Scope, and nothing else.
4. Choose **Create token**, and store the token as a secret in your CI, such as `SENTRY_AUTH_TOKEN`.

## Upload in CI

Install the CLI in your project:

```bash
npm install --save-dev @sentry/cli
```

After the build, and before the deploy, upload the output directory with the same Release name that the
SDK sends:

```bash
export SENTRY_URL=https://outpost.example.com
export SENTRY_ORG=outpost
export SENTRY_PROJECT=shop-frontend
npx sentry sourcemap upload dist --release shop@1.4.0
```

- `SENTRY_URL` is [`OUTPOST_PUBLIC_URL`](/docs/reference/configuration/#outpost_public_url).
- `SENTRY_ORG` can be anything. Outpost ignores it.
- `SENTRY_PROJECT` is the [Project Slug](/docs/learn/projects-environments-releases/#project-slug).
- `SENTRY_AUTH_TOKEN` is the token you created.

The command first adds a [Debug ID](/docs/learn/issues/#debug-ids) to each file in `dist`, so deploy
those files and not an earlier copy.

Pipelines that run `sentry-cli sourcemaps inject` and then `sentry-cli sourcemaps upload` work too.

## Check it

Open **Releases**, select the Project, and choose the Release. It lists each uploaded file with its
Debug ID.

Errors of that Release now show your source files, lines and function names. Events stored before the
upload are symbolicated again, but stay in the Issues they were grouped into.

[Sentry compatibility](/docs/reference/sentry-compatibility/#sentry-cli-uploads) lists the requests
Outpost accepts, and [Limits](/docs/reference/limits/#source-maps) the upload sizes.
