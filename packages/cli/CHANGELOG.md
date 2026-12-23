# @zaakiyjs/cli 0.1.0-beta.1

- Dependency: @zaakiyjs/core
- Dependency: @zaakiyjs/dom
- Dependency: @zaakiyjs/signals
- Dependency: @zaakiyjs/styles
- Dependency: @zaakiyjs/vite-plugin
- Merged PR change
- Source: cba47c4dab27082c548ce4e16c61c4b3d845bbbc

# @zaakiyjs/cli 0.1.0-beta.0

- Initial public prerelease
- Source: 45b950be3dfa6803d2ff58044c2bcd534955921c

# @zaakiyjs/cli changelog

## Unreleased — security patch intent

- Security: pin generated starter applications to Vite 6.4.6 (GHSA-p4f5-76q4-ffq7); regenerate verified template digest.

## Unreleased (draft)

- Added opt-in production report consumption for `analyze routes`, `analyze css` and `validate budgets`, retaining legacy `analyze bundle` output. Static entry graph, not runtime navigation or network metrics.
- Support report schema 2 with validated declared route closures, incremental route CSS/JS and per-chunk budget violations; preserve schema 1 consumption.

- Added the zaakiy executable, start --project, minimal/standard/enterprise starter layouts.
- Added safe SOLID/MVVM generators, native cancellation/owner cleanup, ESM-aware project doctor and script delegates.
- Added transactional no-op generators and pnpm-packed executable smoke coverage.
- Publication and generated-application production verification remain gated on other foundation packages.

## 0.0.0 — M0 baseline (unreleased)

- Contract-only package scaffold.
