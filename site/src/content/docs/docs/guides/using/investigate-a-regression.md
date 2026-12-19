---
title: Investigate a regression
description: Compare errors across releases to check whether a deployment brought back a failure.
sidebar:
  order: 9
---

Suppose customers see an invalid date in their invoice again after you deploy
`billing@2.8.0`. The same problem appeared in `billing@2.6.0` and seemed fixed in
`billing@2.7.0`. Find out which versions actually produced the error.

## Establish the rollout window

Check your deployment history for when the rollout started and finished. In **Releases**,
select the billing project and check the exact version names.

:::until{version="next"}
**First seen** can reflect a [source map upload](/docs/learn/releases-and-symbolication/#releases)
before the rollout.
:::

:::since{version="next"}
**Created** can reflect a [source map upload](/docs/learn/releases-and-symbolication/#releases)
before the rollout. Select the version to see when it was
[first seen](/docs/learn/releases-and-symbolication/#first-seen) in `production`. That is when
Outpost first received telemetry from it there, not when it was deployed.
:::

During a gradual rollout, both versions can serve requests at the same time. An error
after the deploy started could still come from the old version.

:::since{version="next"}
## Compare the two versions

1. In **Releases**, select the billing project and open `billing@2.8.0`. Choose `production` in the
   header.
2. Under **Release Comparison**, check that **Baseline** names `billing@2.7.0`, or choose it.
3. Find the invoice error and note its group. **Returning** fits a failure that came back.
   **Ongoing** means `2.7.0` did not fix it.

[Compare two versions](/docs/features/releases/#compare-two-versions) says what each group means,
and why **Not seen on this Release** does not mean fixed.
:::

## Compare individual events

1. In **Issues**, select the billing project and `production`. Choose a time range
   covering the rollout and select **All** so you also see resolved issues.
2. In **Search title or culprit**, enter `Invalid time value` or the invoice route.
   Open the issue and check the **Release** link for the displayed event. Record the
   version, timestamp and first application frame in **Stacktrace**.
3. Choose **Older** to find an occurrence before the rollout. Check the environment
   beside each timestamp. Compare the release, failing function and input recorded in
   **Breadcrumbs**, if available.

:::since{version="next"}
To list only the issues seen on one version, choose it in the **All releases** menu, or select the
[**Issues** number](/docs/features/releases/#what-to-look-for) beside the version in **Releases**.
With `production` selected, the list holds only issues that had an event on that version in
`production`, and the time range looks at when the issue was last seen on that version. The totals
in each row still cover all versions.
:::

If the release is missing, [set it in the SDK](/docs/features/releases/#get-data-into-outpost)
before reproducing the error. A timestamp alone can’t identify the build.

## Test the suspected change

Try the same invoice with the same date and locale on both builds in a test environment.
If only `2.8.0` fails, check what changed in date parsing since `2.7.0`. If both fail,
look for a change in the invoice data that exposes an older bug.

A changed stack can put the same symptom in [a different issue](/docs/learn/issues/#fingerprints).
Search the route again after deploying the fix, then [verify the fix](/docs/guides/using/investigate-an-error/#verify-the-fix)
before resolving the issue.

## Next

- [Troubleshoot source maps](/docs/guides/using/troubleshoot-source-maps/)
- [Search and filter logs](/docs/guides/using/search-and-filter-logs/)
