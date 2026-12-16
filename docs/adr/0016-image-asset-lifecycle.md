# ADR 0016 — Image asset lifecycle

Status: Proposed; acceptance requires review and passing CI.

- Default strategy: bounded offline build-time encoding of trusted local sources. Preserve the existing browser descriptor ABI and manual Node optimizer.
- Source images live outside Vite publicDir (recommended src/assets/images). An optional, versioned Node cache uses source SHA-256, pinned codec identity, width, format and quality; entries contain an integrity digest. Cache directories are trusted build state, not a security boundary against a malicious writer. Cache corruption fails closed. No automatic deletion of user directories.
- An opt-in build-only Vite adapter in the Node image entry emits current content-addressed variants via Vite/Rollup asset hooks and exposes a virtual manifest. The normal Vite clean output lifecycle removes stale deployable assets; persistent cache pruning is separate. Root-relative Vite bases only. Source and cache directories must be separate and outside publicDir.
- No new runtime dependency, no network access, no change to existing image schemas. Existing manual public output configuration remains supported.
- Follow-up: dev server support and HMR, cache size/pruning policy, compiler-backed Image API, SSR integration. Optional runtime endpoint requires an explicit separate threat model (allowlisted sources and dimensions, resource/concurrency limits, tenant partitioning, rate limits, SSRF prevention). External loader requires explicit URL/provider policy and browser CSP integration. Neither is implemented here.
- Release: additive image API, change(image) minor intent under the PR-driven release policy; do not mutate staged beta artifacts or versions.

## Extension slices

- Dev mode uses a bounded in-memory catalog and reloads when declared files change, with a full page reload rather than preserving component state.
- Cache pruning is limited to cache-owned regular files; default limits are 512 MiB and 8192 entries. No user asset deletion.
- Native Image component uses existing compiler-owned component insertion and an erased Core ViewNode type; no new IR or browser codec.
- External loader URLs are explicitly allowlisted HTTPS origins, validated at descriptor generation and rendering. Browser delivery only; no SSR network fetch.
- Optional server handler serves a fixed public local catalog by ID/width/format, never arbitrary user URLs. Limit concurrent encodings, rate of cache misses and cached bytes, deduplicate in-flight work, verify output digests, and require immutable sources per process. No private tenant use or remote uploads. Hosting must impose request and process limits independently.
- Benchmark measures warm cached encoding separately from cold encoding. Browser LCP/CLS certification remains an independent gate.
