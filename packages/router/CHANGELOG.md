# @zaakiyjs/router 0.1.0-beta.1

- Dependency: @zaakiyjs/core
- Dependency: @zaakiyjs/signals
- Merged PR change
- Source: 681687ff8eb40f254e3c3bb105d8a1a41afe0e78

# Unreleased

- Add explicit cancellation-aware module-only prefetch and an optional owner-scoped native-link intent adapter; preserve navigation guard/loader semantics and native dynamic import caching.
- Retain layout identity on child-to-ancestor navigation; dispose obsolete child scopes and allow data-only descendants without DOM outlets.
- Continue obsolete-route cleanup after a teardown failure and report it without leaving the destination inconsistent.
- Add unit and browser acceptance coverage for prefetch isolation, cancellation, retained layouts and disposal.

# @zaakiyjs/router 0.1.0-beta.0

- Initial public prerelease
- Source: 45b950be3dfa6803d2ff58044c2bcd534955921c

# @zaakiyjs/router

## 0.0.0 — Unreleased

- Introduce typed route registration and pure route matching.
- Add injectable memory/browser history, navigation guards, async loaders, lazy modules, cancellation and route-scoped ownership.
- Add explicit native DOM page adapters and optional scroll/focus/announcement hooks.
- Integration remains prerelease until compiler/DOM consumers, browser matrix and workspace lockfile gates pass.
