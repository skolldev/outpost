# Outpost Versions are SemVer releases promoted from tested main builds

Outpost had no published [[Outpost Version]]. CI pushed every main commit to a private GHCR package. The README named `outpost/outpost`, an image on Docker Hub that doesn't exist under a namespace someone else owns. The jar was always `0.0.1-SNAPSHOT`. Outpost is meant for strangers who self-host it, so we publish public images to `ghcr.io/skolldev/outpost` and version them with SemVer. A maintainer cuts an Outpost Version by merging a release PR. The image CI already built and tested from that merge commit is then tagged with the version. It is never rebuilt from a git tag.

## Decisions that shape the model

- **GHCR only, public.** The image carries `org.opencontainers.image.source`, so the package is linked to the repository. CI pushes with the workflow's own token and needs no stored secret.
- **SemVer, starting at 0.1.0.** Before 1.0, any `added`, `changed`, `deprecated` or `removed` changelog entry means a minor bump. Only `fixed` and `security` entries means a patch bump. The changelog tool works the bump out, and the maintainer may override it when preparing the release. What counts as a major bump after 1.0 belongs with the operator upgrade guide (#291).
- **The version lives in one place:** `version` in `server/build.gradle`. The release PR writes it, and the Dockerfile and the jar read it. CI writes it into `tui/package.json` before it builds the TUI, so the `0.0.0` there is only a placeholder. Building never depends on git tags. The image build never sees git (`.dockerignore` excludes `.git`), so the Outpost Version reaches it as the `OUTPOST_VERSION` build argument, which CI computes with `server/scripts/outpost-version.sh`.
- **Releases go through a PR.** "Prepare release" (a `workflow_dispatch`, or `pnpm release` locally) works out the version, runs `changelog generate`, sets the version, and opens a `Release X.Y.Z` PR. Merging it runs main's normal CI. A commit is a **release build** if and only if it changes the version line in `build.gradle` compared with its parent. Once `ui`, `server` and `push-image` pass on a release build, `release` does three things:
  - it adds the release tags to that commit's `:<sha>` image;
  - it pushes the `vX.Y.Z` git tag;
  - it creates a GitHub Release from that version's changelog section.
- **The [[Outpost TUI]] is staged on npm, and a maintainer approves it.** Once `release` and `tui` pass, `release-tui` runs `npm stage publish` with the package `tui-package` installed and started, under the same Outpost Version. Nobody can install it until a maintainer runs `npm stage approve`, which asks for two-factor authentication.
  - npm trusts this repository's `ci.yml` (trusted publishing), so no npm token exists. The trusted publisher may only stage, because any branch of this repository can change `ci.yml`. Renaming `ci.yml` breaks the job until npmjs.com names the new file.
  - `release` does not wait for `tui`, which needs a macOS runner. GitHub had none for the 0.5.0 release build, and that held back the server too.
  - `release-tui` refuses to stage a version once a newer one is released, because npm would give the older package the `latest` tag.
  - Running the job again skips a version npm has already published. It cannot see one that is staged but not approved: approve or reject that one first (`npm stage list @skolldev/outpost`).
- **0.0.0 means nothing is released yet.** It is never a release build, so `build.gradle` can hold it until the first release PR changes the line to 0.1.0.
- **Builds that aren't releases say so.** Main builds report `X.Y.Z+<shortsha>`, and local builds report `X.Y.Z+dev`. This uses SemVer build metadata rather than a pre-release suffix. The code is newer than X.Y.Z, and a pre-release would sort before it.
- **Image tags.**
  - Every main build: `:<sha>`.
  - `:edge`: the newest green main commit. This is what `latest` meant before this ADR.
  - Every Outpost Version: `:X.Y.Z`, which never moves, and `:X.Y`, which moves to the newest patch.
  - `:latest`: the newest Outpost Version.
  - `:X` major tags start at 1.0. In 0.x a major tag would cover breaking changes.
- **Architectures: linux/amd64 and linux/arm64.** The Node and Gradle stages run once on the build machine's own platform, because the jar doesn't depend on the CPU. Only the distroless runtime stage is built per architecture.
- **Attestations, no signatures.** buildx attaches provenance and SBOM attestations, and these are not signed.
- **The changelog is grouped by Outpost Version,** not by date. ADR-0037 is rewritten in the change that implements this. 0.1.0 discards the pending entries, which describe changes relative to a version nobody ran, and gets one hand-written section instead.
- **Upgrade and support policy.**
  - Any Outpost Version upgrades directly to any newer one, so skipping versions is fine.
  - Downgrades are unsupported, because Flyway migrations only go forward. Operators back up Postgres first.
  - Only the latest Outpost Version receives fixes. There are no backport branches.
  - Steps an operator must take go in the upgrade guide (#291), not in "What's new". "What's new" is for Outpost Users, and they only see it after the upgrade.
- **Outpost shows its Outpost Version in the user menu and never checks for updates.** A check would be outbound traffic the operator didn't agree to.
- **`docker-compose.yml` is the install file.** It pulls `:latest` and has no `build:`. Contributors add `compose.build.yml` to build from source. The quickstart uses `:latest`, and the docs tell production installs to pin `:X.Y`.

## Considered options

- **Rebuilding from a pushed git tag.** This is the common pattern. Rejected because it ships bytes CI never tested, and the generated changelog would still need a commit of its own. The `main` ruleset doesn't let a workflow push that commit directly.
- **Deriving the version from git tags** (`git describe`, or "this version is not tagged yet"). When CI builds the release commit, it has no tag yet. A tag lookup also races: a commit merged just after the release commit could be mistaken for the release build. A changed version line depends on the commit alone.
- **CalVer.** Matches the dated changelog, but tells an operator nothing about how risky an upgrade is.
- **Docker Hub.** Easier to discover, but `outpost/outpost` is taken, anonymous pulls are rate-limited, and pushing needs a stored secret.
- **Every green main commit is a release.** Version numbers would change constantly. The pending changelog entries would have no moment to be gathered into a release, and nobody would decide when a set of changes is ready.
- **cosign keyless signing, or signed GitHub artifact attestations.** Both take about an hour and need no keys. Deferred until someone asks to verify images. Signed attestations (`actions/attest-build-provenance`) are the cheaper next step.

## Consequences

- **A release build is decided before it is tested.** If a release commit fails CI only because of a flaky test, re-running its checks publishes it. If it is genuinely broken, no later commit can publish it, because the fix doesn't change the version line. The fix goes to main, and the next release PR takes the next version and folds the unshipped version's changelog section into its own. Version numbers never pass through CI unpublished and then get reused.
- **An Outpost Version can be out without its TUI.** If `tui` failed for want of a runner, re-running the failed jobs stages the TUI. If the TUI is genuinely broken, that version never gets one, and the fix ships with the next version.
- **`ui`, `server` and `push-image` must be green on main to release.** A release PR merged onto a red main produces a red release build, which is recovered as above.
- **Making the package public is a one-time manual step.** GitHub offers it only in the package settings page, with no API for it.
- **Tagging a tested image keeps one digest across all its tags.** If signing is added later, one signature per main build covers `:X.Y.Z`, `:X.Y` and `:latest` as well.
