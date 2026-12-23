# Independent npm Deployment and Release Runbook

> **Design rule:** one repository, **individually versioned** npm modules, package-specific deployment. The 24 source packages have packed-consumer evidence. The PR-driven release workflow is described in [the automation runbook](pr-driven-release.md); npm trusted-publisher associations must be verified package by package.

## 1. Versioning strategy

Every `@zaakiyjs/*` package owns its own SemVer version, changelog and published artifact. Do not align versions simply because packages share a repository.

Example: `@zaakiyjs/signals@0.3.1` can publish independently while `@zaakiyjs/styles@0.2.4` stays unchanged. Conversely, changing a compiler/runtime protocol may require coordinating several releases even though their version numbers remain independent.

Use the [PR-driven independent release policy](pr-driven-release.md). Each PR is classified from its title and actual package paths; each generated release plan records version intent, dependency-induced updates and a source SHA. During 0.x releases, document breaking API conventions explicitly.

## 2. Package contract

Before first publication, verify namespace ownership and metadata. Each package needs:

- Unique `name`, independent `version`, correct `exports`, `types`, `files`, accurate `sideEffects` and supported environments.
- `publishConfig.access: public` for public scoped modules, README, license, changelog and stable public API documentation.
- Built JavaScript/types/source maps, test fixtures, packaging checks and clean-room consumer installation.
- Platform-sensitive export boundaries: no `@zaakiyjs/proxy`, `@zaakiyjs/ai` or compiler Node code in browser bundles.

Unpublished apps, examples and fixture packages remain `private: true`.

## 3. Release change flow

1. **Code PR:** validate Conventional Commit title/body, package changes and proposed independent bump; run unit/golden/browser/security and dependent compatibility tests.
2. **Release PR:** generate exact versions, changelogs and dependency-aware manifest from merged PR history using Prepare npm Release PR. Review and merge the release PR.
3. **Certify and stage:** the main release workflow waits for exact-SHA CI, rebuilds and packs changed packages in dependency order, tests packed consumers, then stages immutable tarballs with OIDC after the protected environment review.
4. **Approve npm staging:** with the repository's stage-only publishing configuration, a maintainer approves each staged package in npm with 2FA. Actual per-package permissions still require owner verification. This is the remaining manual public-release action.
5. **Verify and release:** run Verify Published npm Release to check exact npm versions, dist tags and artifact integrity. It then creates package-prefixed tags and GitHub Releases on the certified source commit.
6. **Announce:** install from the registry and run consumer UAT before announcing the release.

Never run `npm publish -ws` blindly. A docs-only commit or unrelated module change must not release all packages.

## 4. PR-driven version automation

The independent-mode Changesets configuration remains a policy marker. The PR-driven planner uses locked node-semver and explicit release channels as the single version writer. See [PR-driven independent releases](pr-driven-release.md) for the custom feat/change/fix taxonomy, prerelease counter/promotion rules, generated release PR and staging workflows. Do not run two version writers.

## 5. Credentials and provenance

Prefer **npm Trusted Publishing (OIDC)** via GitHub-hosted Actions when available for the account/package. Each npm package requires its own trusted-publisher mapping to the correct repository and workflow. Do not rely on an application-wide token; never put a token in source or run publishing on untrusted pull requests.

Release jobs need environment review/branch protections, least-privilege tokens, dependency audit, action pinning and provenance. Require manual approval for first publication of each new package. Don't call a package released until the registry confirms it.

## 6. Failure and rollback

If publishing fails midway, do not automatically re-run a bulk publish. Inspect which versions actually exist, then resume only missing modules in dependency order. Never reuse an npm version number for changed bytes. For broken releases, prefer deprecation of affected version plus corrected patch release; unpublish only according to npm policy and with explicit authorization. Fix dist tags deliberately and run downstream consumers again.

If a package change introduces a breaking protocol incompatibility, pause dependent publication until an approved version matrix or migration exists.

## 7. Release readiness checklist

- Package published scope/ownership confirmed; independent changelog and change classification approved.
- Source commit and exact pack bytes identified; no leaked secrets or server-only assets.
- Typecheck/lint/behavior/browser/accessibility/security gates passed where applicable.
- Exports/types/side-effects validated using the packed package.
- Dependency ranges compatible with existing published versions.
- Registry distribution and dist-tags verified after publish.
- No other packages were unintentionally published.

## 8. Current registry and trust boundary

The 24 source packages are registered on npm; `@zaakiyjs/core` currently has `0.0.0-stage` and `0.1.0-beta.0`, with `beta` pointing at `0.1.0-beta.0`. A local `npm whoami` returned 401, so this checkout cannot verify npm account membership or per-package trusted-publisher permissions. Repository `npm-production` environment settings have a required reviewer. Follow the package-by-package setup in [the automation runbook](pr-driven-release.md); do not infer npm direct-publish permission from GitHub OIDC configuration.

## Verified pre-release gates (P1 hardening)

The independent [packed consumer and browser audit](../../tests/release/README.md) covers tarball exports, actual outside-workspace installation, TypeScript import/typecheck, same-runner deterministic build hashes, CSP, automated axe WCAG checks and a bounded Chromium GC regression. The verification script's strict `--enforce-release` mode rejects release blockers; normal PR CI allows placeholder staging versions while recording them as explicit blockers. Package manifests currently use `0.1.0-beta.0`; do not reuse that version. Verify npm scope control, trusted publishing association and release approval separately before enabling automatic staging.

## R0/R1 — License approval record (2026-11-26)

The owner explicitly approved the MIT license, confirmed the necessary licensing rights, and authorized Copyright (c) 2026 Sanu Khan for ZaakiyJS. The approved text is in [LICENSE](../../LICENSE); all 24 package directories carry identical copies and each manifest declares `license: MIT` and author Sanu Khan (`https://sanukhan.dev`). Third-party dependencies retain their own licenses. This is the owner's authorization, not independent legal verification of copyright title or third-party license compliance. Verify the license text and metadata inside actual tarballs using the release-hardening gate. This change has no runtime, API, dependency, version, or release-tag impact; no changeset bump is needed for the unpublished placeholder packages. **No npm publication was authorized.**
