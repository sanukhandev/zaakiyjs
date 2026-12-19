# @zaakiyjs/ssr — rendering and native hydration

**Status: restricted SSR/hydration implementation candidate; not general TSX SSR certification.** This package implements the server response/request infrastructure and the frozen `zaakiy.render/1` protocol. Compiler-produced, data-bound and region-based hydration plans can adopt validated native DOM. Compact marker formats and compiler-selected client entries are available for supported plan subsets. Arbitrary reactive TSX server execution, unrestricted component streaming and distributed ISR are not implemented; there is no alternate JSX interpreter or browser compiler.

## Public entries

- `@zaakiyjs/ssr`: browser-safe schema IDs and TypeScript protocol declarations.
- `@zaakiyjs/ssr/node`: `createNodeServerAdapter`, `MemoryRenderCache`, `createCacheInvalidator`, `verifyTrustedManifest`, head/hydration serializers.
- `@zaakiyjs/ssr/build`: bounded `prerenderStatic`, strict manifest verification.
- `@zaakiyjs/ssr/client`: `inspectHydration` performs read-only browser checks; `hydrateDataPage`, `hydrateRegionPage` and route/state/boundary adapters perform restricted native adoption. `deferRouteHydration` and `deferOwnedBoundaryHydration` schedule explicit progressive activation.
- `@zaakiyjs/ssr/client/flat`: specialized client entry for supported compiler-selected flat plans.

The Node bridge consumes deployment-controlled modules under `TrustedServerBuildManifestV1`. The `sourceDigest` is matched against the pinned registration metadata; verify the **actual compiled module byte contents** in the build pipeline through the byte-attestation APIs below. Never populate the registry from an HTTP request, arbitrary dynamic import path, TSX expression source, or unverified source code. A handcrafted test module proves only infrastructure behavior, not compiler support.

```ts
import { createNodeServerAdapter } from "@zaakiyjs/ssr/node";
const handler = createNodeServerAdapter({
  origin: "https://app.example.test",
  routes: [{ id: "home", path: "/" }],
  policies: [{ version: 1, routeId: "home", mode: "ssr" }],
  manifest: pinnedManifest, // produced by the trusted build, verify actual artifact bytes
  modules: pinnedRegistry // trusted immutable registry, not untrusted dynamic imports
});
const response = await handler.handle(new Request("https://app.example.test/"), {
  signal: new AbortController().signal
});
```

## Implemented/blocked matrix

| Capability | State |
| --- | --- |
| Request-scoped Core ownership and provider lookup | Foundation implemented |
| Public Router matcher, guards, redirects, loader execution | Implemented on the server adapter |
| GET, HEAD, missing/denied statuses, trusted rendering, no-stack HTTP errors | Foundation implemented |
| Bounded public static HTML output and deterministic hashes | Foundation implemented for trusted modules |
| Hybrid TTL-scoped response cache, bounded single-flight, explicit partitioned invalidation | In-memory foundation, not distributed |
| AsyncIterable HTTP body streaming and cancellation/backpressure | Transport streaming and bounded compiler streaming; not unrestricted component streaming |
| CSP-aware head serialization / JSON-LD escaping | Foundation implemented; requires app nonce policy |
| Versioned hydration serialization / read-only marker checks | Implemented; restricted native adoption uses matching plans |
| Reactive TSX server codegen + browser hydration | Restricted data and region compiler targets; arbitrary TSX not supported |
| Multi-node/conditional/keyed hydration + focus recovery | Restricted region plans with checked adoption and optional owned recovery |
| Explicit deferred activation | Manual, idle, visible or interaction prewarm for trusted routes and owned boundaries |
| Deployment-neutral edge streaming | Deferred |

Hydration serialization requires explicit **leaf-level** public paths (for example `["page.title", "products[].sku"]`). A parent path does not authorize every nested field. Serialization does not imply hydration adoption is implemented.

### Security and lifecycle

All requests use a fresh Core owner. Auth identity is supplied only through trusted host `resolvePrincipal`; route guards are never a substitute for backend authorization. Cache defaults to `no-store`, and public sharing requires an explicit policy. Private partitions require validated opaque keys; user-specific content must never enter public cache. Invalidation is an injected authorized service, not an open HTTP endpoint. Set CSP/security headers at the deployment boundary; `serializeHead` requires a nonce for JSON-LD and validates same-origin HTTPS links. Compiled modules must escape untrusted interpolations. No request-time compiler, DOM emulator, `eval`, dynamic remote imports or process-global owner.

`prerenderStatic` is build-only, accepts explicit public paths and typed async discovery; it rejects path traversal and duplicate mappings and deterministically writes `prerender-manifest.json`. It is not a CMS authorization engine; callers must supply already-published, public paths.

### Remaining certification and scope

Run full package/workspace CI, independent npm packing, offline consumer, memory/security/performance and Chromium/Firefox/WebKit checks before release. Expand compiler plans and server/client integration only with versioned contracts and matching artifact verification; never fall back to a browser compiler or execute server code client-side.

No quantified bundle-size/latency/memory improvement is claimed until measured. A passing static fixture must not be used to claim general SSR/hydration.


## Byte-verifiable server artifact build gate (hardening branch)

The Node-only `@zaakiyjs/ssr/build` subpath exports `buildVerifiedManifestV1(artifacts)` and `verifyTrustedArtifactBytes(manifest, bytesByModuleId)`. The first calculates a canonical `zaakiy.render-manifest/1` build ID from sorted route/module IDs and SHA-256 digests of actual compiled module bytes, never a caller's claimed hash. The second compares both the build ID and each module digest with deployment-controlled file contents, and rejects extra, missing or mutated artifacts.

Run both the bytes check and the existing `verifyTrustedManifest` runtime registration check before activating SSR. **This is a build integrity gate, not proof that a host module loader imported the checked bytes**. Deployments must bind an immutable registry to the exact attested artifacts. Restricted compiler server targets and matching client entries implement this integration; it is not general arbitrary TSX support.

The browser-only `@zaakiyjs/ssr/client` `inspectHydration` preflight now requires comment markers of the form `zaakiy-h:<markerId>:<templateDigest>`, validates digests, order, uniqueness, build/route identity and bounded cardinality, and fails closed on legacy ID-only markers. It inspects only; it neither hydrates nodes nor attaches listeners. Do not render these markers without an independently reviewed server compiler and hydration adapter.


### Byte-attested Node adapter

The `@zaakiyjs/ssr/node` subpath also exports `createByteAttestedNodeServerAdapter(options, bytesByModuleId)`. This factory validates the pinned manifest's SHA-256 build identity and each server module's exact artifact bytes *before* creating the request handler. It rejects missing/tampered bytes rather than serving through an unchecked factory. The original `createNodeServerAdapter` remains available for compatibility and does not imply byte attestation. The deployment must still guarantee that its immutable module registry loads the same verified bytes.

## H5 route-scoped public-state hydration

`@zaakiyjs/ssr/client` exposes `hydrateRegionRoute` and `hydrateRegionRouteWithState` for the supported `zaakiy.region-hydration/2` subset. Both require a current `HydrationTransition` with a matching plan/envelope/route identity. The state-aware method verifies a build/route-bound serialized **public** JSON packet, initializes trusted application signals only after the transaction commit gate, and adopts existing native DOM nodes without replacing them.

On navigation supersession or abort, the transaction signal disposes both native hydration subscriptions and the caller's `disposeState` resources exactly once; explicit repeated disposal is idempotent. Stale routes never invoke the state initializer. Host loaders and backend authorization must complete before hydration. This does not provide general arbitrary TSX SSR, automatic Router loader integration, or private-state serialization.


## Opt-in compact scalar hydration and immutable row snapshots (candidate)

The compiler's large-list tier accepts `hydrationMarkerFormat: "compact-v2"`.
The default large-list format remains `compact-v1`; standard plans are unchanged.
For an eligible native `li`, `span`, `p`, `div`, `button`, or heading with exactly
one item-derived scalar child, compact-v2 uses the already validated element
as the text boundary and omits the two redundant text comments. All keyed,
component, conditional and root identity checks remain. Other text slots
retain the compact-v1 comments. Build the server and client from the same
trusted plan; the format participates in the template digest. Existing
clients cannot adopt a new format without the matching runtime.

The independent client option `itemDataMode: "snapshot"` is for immutable
plain row snapshots only. It avoids one effect per item-derived text slot.
Do not use it for reactive proxies, accessor properties, in-place item
mutation or descriptor traps that read signals. Supply a new keyed item
object and publish the updated collection through the reactive read binding.
The default continues tracking item reads and supports the prior behavior.
The snapshot contract is explicit because JavaScript cannot reliably prove
a supplied object is not a Proxy. Both modes still validate scalar values,
retain keyed node identity, and own conditional/list subscriptions and events.

```ts
const compiled = compileRegionServer({
  fileName: "Page.tsx", routeId: "products", source,
  hydrationScale: "large", hydrationMarkerFormat: "compact-v2"
});
// Use the matching verified compiler plan, manifest and envelope.
const handle = hydrateRegionPage(container, plan, envelope, manifest, "products", {
  itemDataMode: "snapshot",
  read: path => readPublicPageState(path)
});
```

These are candidate APIs, not a claim of general SSR support or completed
performance certification. Diagnostic phase profiling is built only in a
disposable CI checkout, never included in the normal production package.


## Compact-v3 native scalar lists (candidate)

Set `hydrationScale: "large", hydrationMarkerFormat: "compact-v3"` in the
region compiler and `itemDataMode: "snapshot"` in the client. The compiler
selects flat rows only for a single native scalar root with a direct item
field, safe static attributes, no events and no nested resource scopes.
Each eligible row has a reserved `data-zk` attribute and no per-row comments;
the list boundaries remain. The runtime validates the entire native structure
before attachment and uses a single list-owned effect with lightweight row
records. Empty scalar rows do not allocate a Text until a nonempty update.
Rows that need their own resources keep the previous range-based path.
Compact-v3 does not support caller-supplied explicit element-ID event lists;
compiler-declared events on other elements continue to work. Use the older
formats for external row events or reactive proxy item data. Deploy matching
compiler, server and client artifacts. See the compact-v3 ADR. This is a
restricted additive optimization, not a general hydration API replacement.


### Compiler-selected browser entry (final optimization candidate)

`compileRegionServer` additionally returns `clientHydration` (a generated JS
asset) and `clientCapability` (`"flat-v3"` or `"generic"`). Bundle the
asset with the application, and call its `hydrateCompiledRegion(container,
envelope, manifest, bindings)` export with the matching build artifacts.
For compact-v3, pass the explicit `itemDataMode: "snapshot"` contract.
The generated module imports only the selected entry. The flat entry supports
safe static native elements, props scalar text, compiled events outside
rows, static conditional branches and resource-free flat lists. Complex or
legacy templates select the generic entry. Unsupported plans passed directly
to the specialized entry are rejected; there is no runtime fallback that
silently hides mismatches. Existing `hydrateRegionPage` callers remain valid.
Do not construct generated code from network data or execute it dynamically.
Both paths share strict scalar, marker and row checks. The final layout and
snapshot check runs after reading the reactive collection, without a bypass
flag. Production bundles must exclude the generic attachment module when
the compiler selects the specialized entry.

## Explicit progressive hydration (candidate)

Interactive SSR regions can be activated without attaching listeners, reading
client bindings, or initializing public state before the scheduled trigger.
There are two additive, browser-only scheduling entrypoints:

- `deferRouteHydration({ container, routeId, transaction, trigger, attach, onError? })`
  executes a trusted synchronous hydration function inside the current
  `HydrationTransition.commit()` and passes its abort signal. A generic region
  adapter or a compiler-selected `hydrateCompiledRegion` entry can be used;
  the scheduler does not replace the latter with the generic binder.
- `deferOwnedBoundaryHydration(boundaryOptions, scheduling)` schedules the
  existing `hydrateOwnedBoundary` contract for one separately verified
  island. The caller must validate its manifest/route and use the trusted
  blueprint in `matches`. Independent islands must have distinct boundaries;
  static content outside such scheduled boundaries remains unclaimed.

```ts
import { createHydrationTransitionCoordinator, deferRouteHydration } from "@zaakiyjs/ssr/client";
// Import from the corresponding trusted compiler-generated artifact.
import { hydrateCompiledRegion } from "./generated/products.client.js";

const transitions = createHydrationTransitionCoordinator();
const transaction = transitions.start("products");
const handle = deferRouteHydration({
  container,
  routeId: "products",
  transaction,
  trigger: { kind: "visible", target: container, rootMargin: "150px" },
  attach: signal => hydrateCompiledRegion(container, envelope, manifest, {
    read: path => readPublicPageState(path),
    signal,
    itemDataMode: "snapshot" // only for immutable plain row data
  }),
  onError: reportHydrationFailure
});
// Superseding or aborting the transaction cancels pending work or disposes
// an activated handle. The caller may also call handle.dispose() explicitly.
```

| Trigger | Activation contract |
| --- | --- |
| `{ kind: "manual" }` | Only `hydrateNow()`; no scheduled resources. |
| `{ kind: "idle", timeoutMs: 2000 }` | Native idle callback, bounded timeout; if unavailable, a cancellable timeout (not guaranteed idle time). |
| `{ kind: "visible", target, rootMargin? }` | IntersectionObserver for the explicit same-document element; unavailable observer falls back to a next-task activation. |
| `{ kind: "interaction", target }` | Synchronous prewarm on pointerover, pointerdown, focusin or keydown. Does not suppress, synthesize, queue or replay events. |

Automatic triggers require an `onError` callback. `hydrateNow()` rethrows
a failed activation and returns the same adopted handle on repeated successful
calls. `state` distinguishes pending, hydrating, hydrated, failed and disposed.
There is no automatic retry after a mismatch. Each trigger unregisters when
activation starts or is canceled. A disposed parent owner or an aborted/stale
route cannot later activate, and cleanup also releases an activated handle
that synchronously supersedes its own route.

Use the existing trusted manifest, envelope, plan and DOM adoption checks **at
activation time**, not as a stale snapshot when scheduling. For state
initialization, call `hydrateRegionRouteWithState` inside the attachment callback;
it validates the public packet and owns the initializer cleanup. Do not serialize
private content or pass trusted artifacts from a network-supplied string.
The synchronous callback must return a disposable hydration handle; asynchronous
module/data loading belongs to an explicit host loader before attachment.

This is intentional CPU/listener deferral, not automatic code splitting: a
statically imported hydration entry still ships in its bundle. App-authored
dynamic imports and compiler-selected entries remain the mechanism for reducing
initial transfer bytes. Interaction activation is suitable for noncritical
prewarming only: use eager hydration or native HTML fallbacks for controls that
must work on the first interaction. No event-replay, arbitrary automatic
island discovery, or general SSR rewriting is implied.

### Bundle and browser verification

The deferred-flat production fixture in `test/browser/build-fixture.mjs`
asserts that the specialized flat binder and route scheduler are present but
the generic region, state adapter, and owned boundary binder are absent.
In the measured candidate, this bundle was 45,833 bytes minified / 12,909 gzip /
11,386 Brotli. Deferral adds optional code: an equivalent eager flat export
measurement remained byte-identical before and after adding the scheduler.
These are standalone production library exports, not end-user route transfer
sizes or proof of reduced hydration latency. The existing browser workflow
exercises both real pointer prewarming and visible activation with matching
SSR markup, then checks cancellation and listener cleanup independently from
its original eager hydration timing fixture.
