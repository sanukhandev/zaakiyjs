# PR-driven independent npm releases

Status: implemented. Registry permissions remain controlled by per-package npm Trusted Publisher settings and the protected `npm-production` environment.

## 1. PR classification (ZaakiyJS-specific)

| PR title | Version intent | Example from stable 1.2.3 |
| --- | --- | --- |
| `feat(scope): description` | minor | 1.3.0 |
| Any package change with `!` or a `BREAKING CHANGE:` footer | major | 2.0.0 |
| `change(scope): description` (legacy ZaakiyJS alias) | minor | 1.3.0 |
| `fix(scope): description` | patch | 1.2.4 |
| `docs:`, `test:`, `chore:`, `ci:`, `build:`, `perf:`, `refactor:` | none for docs/tests/config-only paths; patch when publishable package output files change | unchanged or 1.2.4 |
| `release: prepare ...` | generated metadata only | manifest-defined |

Versioning follows Conventional Commits: `feat` is minor, `fix` is patch, and `!` or a `BREAKING CHANGE:` footer is major. `change` remains a minor alias for existing ZaakiyJS PRs. The PR title is the release unit, so squash merges and merge commits use the reviewed PR title and body; all commits in one merged PR contribute one highest-severity intent per affected package. The actual changed package files determine affected packages. Tests, package README/license/docs and test-only files do not cause releases. New/deleted packages and other workspace dependency protocols need a reviewed extension of this policy. Root-level tooling changes do not automatically publish all packages; identify package effects in the relevant package PR.

`Release Version Policy` runs for every PR, including title/label edits. It validates classification, prevents ordinary PRs from changing versions or the release manifest, and provides a JSON preview. The optional single label `release-channel:alpha`, `release-channel:beta`, `release-channel:gamma`, `release-channel:rc`, or `release-channel:stable` requests a channel; create these labels in GitHub if desired. Conflicting channel labels in merged PRs block preparation. Until the initial bootstrap, previews report bump intent rather than claiming a release version.

## 2. Release train

First release is explicitly selected by the maintainer, default `0.1.0-beta.0`. Alpha is also supported. All subsequent versions are independent; unrelated packages do not receive bumps. Each package tracks its last stable version and active prerelease target. Multiple merged PRs for a package take the highest severity once, not an accumulated bump per PR. A subsequent fix within an active prerelease advances its numeric counter; an intent requiring a larger target increases the core version and resets the counter. For example `0.1.0-beta.0` -> `0.1.0-beta.1` for a fix and -> `1.0.0-beta.0` for a feat.

| Channel | Example | npm dist-tag |
| --- | --- | --- |
| Alpha | 0.1.0-alpha.0 | alpha |
| Beta | 0.1.0-beta.0 | beta |
| Gamma (optional ZaakiyJS late-beta phase) | 0.1.0-gamma.0 | gamma |
| Release candidate | 0.1.0-rc.0 | rc |
| Stable | 0.1.0 | latest |

No automatic stable promotion. Explicit forward promotion retains the target core version and resets the new channel counter. The maintainer may skip optional phases. An active train must be promoted rather than switching backward; new prerelease trains may start after a stable release. Promotion requires no outstanding release-bearing PRs. Stable packages cannot depend on prerelease packages. Internal `workspace:^` ranges are resolved by pnpm packing; dependents receive a patch if the new dependency falls outside the previous packed caret range. Verify compiler-emitted imports, optional integrations and protocol compatibility in UAT; semantic compatibility is not established by a version number alone.

## 3. Generate a release PR (no registry writes)

1. Merge an implementation PR after all required checks pass. `Prepare npm Release PR` runs on every main update, ignores updates with no release-bearing package changes, and creates a generated version PR for eligible changes. It selects the active channel unless merged PRs carry one consistent `release-channel:*` label.
2. For initial bootstrap or explicit prerelease promotion, open Actions -> **Prepare npm Release PR** -> Run workflow on main and select bootstrap/promote plus the desired channel.
3. The workflow reads exact first-parent main history since the prior release source SHA and identifies the unique merged PR associated with each commit via GitHub API. Direct pushes, ambiguous association, incompatible classifications, and conflicting channel labels fail closed. Use merge or squash commits, not rebase merges for release-bearing PRs. The workflow never consumes unmerged branch changes.
4. It automatically computes versions, dependency closure, dependency-first order, independent changelogs and repository metadata, writes `.release/manifest.json`, and uploads the candidate patch. It opens a separate generated release PR; it never writes directly to main. A release PR must be regenerated if main moves.
5. Review the generated PR, confirm normal CI and the Release Version Policy check have actually run and passed, then merge. PRs created with the Actions token may require an owner to trigger normal PR checks depending on repository permissions. Do not bypass this requirement.

The manifest stores source SHA, selected versions, stable baselines, channel, merged PR evidence and dependency-first order. The first beta PR is not generated as part of the pipeline implementation PR. Do not merge another version plan before reconciling the previous planned release; unpublished required dependency versions block staging. A version already published must never be reused with changed bytes.

## 4. Secure npm publishing

Configure repository environment **npm-production** to allow deployments from main. The `NPM_PUBLISH_ENABLED` Actions variable is the final repository-wide enable switch and must remain false or unset until all package mappings are configured. Configure each registered package's npm Trusted Publisher for repository `sanukhandev/zaakiyjs`, workflow `npm-publish.yml`, environment `npm-production`, and direct publish permission. The workflow uses npm 12.2.3 with GitHub OIDC and public scoped access; no npm token is stored or passed. The 24 packages are registered, but trusted publisher mappings must be configured individually.

Run **npm Release Certification and Publishing** on main with the exact current-main certification SHA. It certifies exact-SHA quality gates, audits, strict packs and packed consumers before retaining the tested tarballs as an immutable artifact. Manual dispatch defaults to `dry-run`; direct publishing requires explicit recovery mode and confirmation. The workflow publishes the approved artifacts with OIDC, verifies registry bytes and dist-tags, then creates package tags and GitHub Releases. It never rebuilds archives in the publishing job.

When a generated release PR is merged to main, `npm-publish.yml` certifies the exact merge commit and, when `NPM_PUBLISH_ENABLED=true`, publishes immutable archives in dependency order with `latest`, `alpha`, `beta`, or `rc` tags. The workflow preflights selected versions and internal dependencies before any registry writes, skips an existing version only when its registry integrity exactly matches, and stops on collisions or uncertain outcomes. It verifies all published artifacts and tags before creating GitHub Releases. Do not unpublish or overwrite; reconcile partial batches and rerun only after exact integrity checks.

The publishing transport invokes the npm JavaScript CLI through Node with literal argument arrays and no shell. Linux, macOS and Windows launchers are supported; unknown launchers, subprocess errors, non-E404 registry errors and malformed responses fail closed. Publishing uses npm 12.2.3; dry-run remains registry-write-free. The release test suite covers cross-platform npm CLI resolution, package integrity checks, collision preflight and dependency ordering.

After owner approval, run **Verify Published npm Release** with the release SHA and successful certification workflow run ID. It retrieves the certified artifact and verifies every selected version's registry integrity and tag. Perform fresh registry-only installations (no workspace/file overrides), CLI scaffold, build and application UAT before announcing the release. Verification does not create Git tags; add package-specific tags only after the registry and consumer gates pass.

## 5. Trusted publisher setup, manual dry-run and recovery

Configure Trusted Publishing for all 24 packages: `@zaakiyjs/ads`, `@zaakiyjs/analytics`, `@zaakiyjs/async`, `@zaakiyjs/cli`, `@zaakiyjs/compat`, `@zaakiyjs/compiler`, `@zaakiyjs/consent`, `@zaakiyjs/core`, `@zaakiyjs/dom`, `@zaakiyjs/forms`, `@zaakiyjs/http`, `@zaakiyjs/image`, `@zaakiyjs/motion`, `@zaakiyjs/proxy`, `@zaakiyjs/router`, `@zaakiyjs/seo`, `@zaakiyjs/signals`, `@zaakiyjs/ssr`, `@zaakiyjs/store`, `@zaakiyjs/styles`, `@zaakiyjs/templates`, `@zaakiyjs/ui`, `@zaakiyjs/ui-primitives`, and `@zaakiyjs/vite-plugin`. On each package's npm Publishing access page, add GitHub Actions as trusted publisher, set owner `sanukhandev`, repository `zaakiyjs`, workflow `npm-publish.yml`, environment `npm-production`, and enable direct publishing. Each npm package requires its own mapping. The installed npm CLI supports non-mutating setup checks, for example: `npm exec --yes --package=npm@12.2.3 -- npm trust github @zaakiyjs/core --file npm-publish.yml --repo sanukhandev/zaakiyjs --env npm-production --allow-publish --dry-run --json`. Replace the package name for each package. `npm trust list <package>` verifies its mapping. The trust preflight was run for all 24 package names; no live trusted-publisher configuration was created during implementation.

The GitHub `npm-production` environment must permit deployments only from `main`; it may have no mandatory reviewer once package publisher mappings and release checks are verified. Set `NPM_PUBLISH_ENABLED=true` only after direct Trusted Publisher setup succeeds for every package. GitHub OIDC then publishes under the channel-specific dist-tag without long-lived npm tokens. Never run this write configuration before reviewing package identity and workflow/environment values.

For a no-write check, run Actions -> **npm Release Certification and Publishing** on main, enter the exact current main SHA, and select `dry-run`. Certification reruns repository CI, release policy checks, production dependency audit, strict tarball checks and packed consumer installation, then uploads immutable archives. A generated release PR merge triggers certification automatically; ordinary feature PRs do not publish packages.

For partial failure, do not rerun a bulk publish or reuse a version with different bytes. Inspect the workflow artifact and `npm view <package>@<version> dist.integrity`; compare immutable archive integrity to the registry. A retry skips only exact matches, repairs their intended dist-tag, and resumes missing packages in manifest dependency order. A timeout or interrupted publish is an unknown result and must be reconciled before retry. The workflow verifies versions, bytes and dist-tags and installs each release from the public registry before creating package-prefixed git tags and GitHub Releases. Roll back a bad channel by moving the dist-tag to a known good version, deprecating the bad version if needed, then publishing a corrective higher version. Never unpublish or overwrite.

To release a prerelease, generate a release PR on main with channel `alpha`, `beta`, or `rc`; `gamma` remains supported only because the existing release policy explicitly lists it. Each prerelease stays on its matching npm tag and cannot move `latest`. Promote through the existing explicit forward-promotion workflow to stable before using `latest`.

## 6. Implementation decisions and limits

This policy uses the existing locked node-semver library and repository release ledger as the single version writer. The independent-mode Changesets config remains a policy marker. No runtime package receives this dev dependency. See npm documentation: https://docs.npmjs.com/trusted-publishers/.

## 6. Tests

```sh
pnpm install --frozen-lockfile
node --test scripts/release/version-policy.test.mjs scripts/release/npm-stage.test.mjs scripts/release/release-ci.test.mjs
pnpm run ci
```

PR tests exercise custom title classification, independent bump precedence, 0.x incompatibility, prerelease progression, stable promotion, dependency cycles/ranges and artifact digest, tag and duplicate validation. Existing release-hardening tests remain mandatory. Publication stays disabled; no live registry mutation is a unit test.
