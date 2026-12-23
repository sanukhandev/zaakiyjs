# @zaakiyjs/ssr 0.1.0-beta.1

- Dependency: @zaakiyjs/core
- Dependency: @zaakiyjs/dom
- Dependency: @zaakiyjs/router
- Merged PR change
- Source: cba47c4dab27082c548ce4e16c61c4b3d845bbbc

# @zaakiyjs/ssr 0.1.0-beta.0

- Initial public prerelease
- Source: 45b950be3dfa6803d2ff58044c2bcd534955921c

# @zaakiyjs/ssr changelog

## Unreleased

- Introduce frozen P3 v1 server request/response contracts and trusted manifest registration.
- Implement per-request Core owner, Router matching, bounded SSG, scoped in-memory cache and authenticated invalidation bridge.
- Implement safe hydration data serialization and browser-side read-only marker validation.
- Add opt-in, route-transaction/owner-scoped `deferRouteHydration` and `deferOwnedBoundaryHydration` with manual, idle, visible and interaction prewarming, fail-closed activation and deterministic cancellation.
- Release owned-boundary adoption reservations and signal listeners on direct parent disposal; roll back a recovery aborted during mount.
- General-purpose compiler server execution and unrestricted component streaming remain out of scope.
