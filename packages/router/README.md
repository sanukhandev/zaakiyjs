# @zaakiyjs/router

Client-side routing on ZaakiyJS Core owners and Signals. Independent of React, Vue, Angular, Zone.js, and a virtual DOM. **Prerelease (not yet published): merge eligibility is determined by the CI checks on the PR's latest head, including dedicated real-browser Router acceptance.**

## Core API

```ts
import { createOwner, createContext, provide } from "@zaakiyjs/core";
import {
  createRouter, createBrowserHistory, defineRoute,
  createBrowserRestoration
} from "@zaakiyjs/router";

const repo = createContext<{ find(id: string, signal: AbortSignal): Promise<string> }>("ProductRepository");
const product = defineRoute({
  id: "product",
  path: "products/:id",
  loader: ({ params, signal, services }) =>
    services.require(repo).find(params.id, signal)
});
const routes = [
  {
    id: "root", path: "/",
    children: [
      { id: "home", path: "" },
      product,
      { id: "notfound", path: "*" }
    ]
  }
];
const owner = createOwner();
provide(owner, repo, { find: async id => id });
const router = createRouter({
  owner,
  routes,
  history: createBrowserHistory(),
  onNavigate: createBrowserRestoration(window, { scroll: "auto" })
});
await router.start();
await router.navigate({ route: product, params: { id: "123" } });
```

`defineRoute()` infers required parameters from colon segments. The leaf's `params` are typed for locally declared path segments; nested parent parameters are available at runtime through the combined route match context. Use a type-level wrapper for full-tree parameter contracts if your route needs stronger inherited parameter typing. Route target references must be registered in the router.

### Page adapters and MVVM

A `PageAdapter` is a framework-neutral coordinator. Its optional `setup` runs *synchronously* with the route's Core owner; it can provide repositories and register `onCleanup`. Its `render` returns a **native DOM Node**, produced by an already compiled ZaakiyJS view factory, and optionally an `outlet` element contained in the node. Nested layouts preserve their owner and native DOM identity while child routes change.

```ts
import { runWithOwner, onCleanup } from "@zaakiyjs/core";
import type { PageAdapter } from "@zaakiyjs/router";

const adapter: PageAdapter<{ id: string }> = {
  setup({ params, services, owner }) {
    const repo = services.require(productRepositoryToken);
    const vm = createProductViewModel(repo, params.id);
    onCleanup(() => vm.dispose());
    return vm;
  },
  render(vm, ctx) {
    // The view function here must already be compiled to native DOM,
    // not an uncompiled JSX component or an invented runtime helper.
    return { node: renderCompiledProductView(vm, ctx.owner) };
  }
};
// register adapter on a route, then before router.start():
router.attachOutlet(document.getElementById("page")!);
```

For stronger Model and loader-data typing, use the public `definePageAdapter<Params, Model, Data>(...)` factory at the application boundary. The identifiers `productRepositoryToken`, `createProductViewModel`, and `renderCompiledProductView` in this conceptual example are **application-defined**, not Router exports. Rendering adapters must return one native root node; `DocumentFragment` and automatic multi-root route mounting are not yet supported. When a page has a rendered nested child, it must return an `outlet`.

## Behavior contract

- Routes compile to a deterministic, pure path table. Literal segments outrank `:params`, terminal `*` is the fallback, and unsupported optional/splat grammar throws. Duplicate IDs and ambiguous route patterns fail at registration. Empty-path index children may share their parent layout's URL.
- `base` confines routing to an app path. Navigation accepts safe relative or same-app absolute path strings, or registered typed targets. External/protocol-relative, script-scheme, malformed, and out-of-base destinations throw. Client guards are **not server authorization**.
- `start()` is idempotent and registers one `popstate`/`hashchange` subscription. `navigate(url, { history: "push" | "replace" | "none", force?: boolean })`, `back()`, `forward()`, `cancel()`, and `dispose()` manage routing explicitly. `force` reinitializes a destination; identical URLs otherwise do not remount.
- Every navigation has a native AbortController; newer navigation aborts the prior transaction. Guard/loader context signals combine transaction and route-owner cancellation. Async work must respect `signal`; any settled result is discarded if superseded, even if the underlying request ignored cancellation. Cancellation does not roll back completed server actions.
- Guards run in parent-to-child order and return allow/deny/redirect. Redirects are resolved before history or UI commit and have a bounded loop policy. Denied transitions do not commit, and a failed popstate traversal replaces the URL with the last committed URL. This is a conservative fallback, not a native history-index rollback.
- Async loaders and lazy imports run before page setup. Lazy imports are deduplicated by route identity; failures release the cache for later retry. Module imports cannot be aborted once initiated, but cancelled navigations never execute their page setup or publish their results.
- An unmatched path without a catch-all route raises `RouteNotFoundError`; lazy-import and loader failures surface `RouteModuleLoadError` and `RouteLoaderError` with the route ID and original cause.
- The route-state signals are `router.signals.{url,matches,params,search,hash,status,pending,error}`. `matches` exposes scoped owners and loaded data. UI subscriptions are granular; application providers are preserved.
- `attachOutlet(host)` is browser-specific; the matcher, route definitions, memory history, and `createRouter` itself access no `window`/`document` globals during module import. Route owners unmount child-first and resource cleanup runs before native DOM node removal.
- `createBrowserRestoration(window, { scroll, focus, announce })` runs after successful commits: auto top for forward navigation, native preserve on history traversal, decoded hash anchors, and optional caller-provided focus/accessible announcement hooks. No forced focus changes. It does not enable smooth scrolling, respecting reduced-motion preferences.

## Lazy modules, route-local CSS and prefetch

Use an **explicit** dynamic import on each route. A lazy module may export an
adapter and/or loader; put route-specific data imports and authored CSS imports
inside that module when they are not needed by the initial page:

```ts
const report = defineRoute({
  id: "report",
  path: "/reports/:id",
  lazy: () => import("./ReportPage")
});

// Explicit, optional module warming (not data fetching):
await router.prefetch({ route: report, params: { id: "2026" } });
```

Route imports are deduplicated across navigation and prefetch by route identity.
Nested matches warm parent-to-child. The module's top-level code evaluates on
import, so only opt in for modules safe to load speculatively. Prefetch never
runs route guards, loaders or adapter setup; guards still run at real
navigation. It does not bypass server authorization or fetch protected route
data. Configure application bundling using Vite's normal dynamic import / CSS
code-splitting features; an imported authored stylesheet is part of its
module's Vite loading graph. Global framework-generated utility CSS and shared
chunks are not automatically split per route. The router does not rewrite
application import graphs or promise to unload Vite CSS.

For opt-in link intent, bind an ordinary same-origin anchor from an owner scope:

```ts
import { bindRoutePrefetch } from "@zaakiyjs/router";

// Inside a page or layout setup/render with a native anchor:
const unbind = bindRoutePrefetch(router, anchor, {
  trigger: "intent",       // "hover", "focus", "intent" (default), or "off"
  delayMs: 80,             // default; avoids incidental pointer movement
  owner,                   // defaults to current lexical owner
  onError: error => console.warn("Optional route prefetch failed", error)
});
// Link listeners and pending timers are disposed with the owner/router.
// unbind() is also available for earlier removal.
```

The link adapter never intercepts click, resolves the current anchor href at
the trigger, ignores external/download/new-window anchors and cancels a
scheduled prefetch when intent is withdrawn. It is an optional separately
tree-shakable function. Already-started native imports cannot be cancelled;
`router.prefetch(target, { signal })` cancels only that caller's wait.
Disposing the router settles pending waits and removes registered intent
listeners. Failed imports are removed from the Router cache for retry (browser
module evaluation failures may still be cached by the browser).

Loading and error presentation can be rendered in a persistent application
layout using `router.signals.status`, `router.signals.pending` and
`router.signals.error`. The old page stays mounted until the replacement is
fully prepared; a failed loader/import does not remove it or publish a stale
destination. Render accessible status text or retry controls in the layout,
without exposing raw error details to users. There is deliberately no implicit
global Suspense boundary. Navigating to a retained ancestor disposes removed
children before detaching their nodes while retaining the parent layout and
its state. Data-only descendants need no outlet. A cleanup failure after the
commit point is reported via `signals.error` and `signals.status = "error"`;
the new coherent destination is still committed and other obsolete scopes are
cleaned up. Explicit cancellation is no longer meaningful once irreversible
teardown starts.

## Integration constraints and release gates

The public DOM package's `mount(factory, container)` creates a separate application owner. Router instead uses the **public Core owner lifecycle and public DOM/compiler ABI** through an explicit route page adapter; it does not invent a separate TSX renderer or attach a second app owner. The maintained `test/browser/App.tsx` and dynamically imported `test/browser/LazyPage.tsx` are compiled through the real CLI/Vite pipeline, mounted in nested native DOM outlets, and exercised by `.github/workflows/router-browser-matrix.yml` in **Chromium, Firefox and WebKit**. This is a dedicated merge acceptance check, not a claim that Router is published or SSR-ready. A page adapter currently returns one native root node; direct multi-root route pages and general-purpose SSR/hydration are outside this initial release.

The host server/CDN must serve the application's entry document for deep links and browser refreshes (SPA fallback), while preserving real asset files and HTTP status/SEO routes. Router alone cannot provide server-side 404 or SSR/SEO metadata responses.

## Review acceptance matrix

The dedicated [Router Browser Acceptance workflow](../../.github/workflows/router-browser-matrix.yml) scaffolds a real CLI consumer, registers `@zaakiyjs/router`, compiles [the TSX fixture](./test/browser/App.tsx) and its dynamically imported page through the production Vite plugin, then runs [browser scenarios](./test/browser/acceptance.py) against the production preview in Chromium, Firefox and WebKit. The matrix covers typed link generation, route ranking, native History/popstate, guards/redirects, retained layout and hash focus identity, async loader supersession, lazy page owner cleanup, focus-triggered module prefetch network isolation, safe text interpolation, deep-link reload, and total disposal. It is a merge gate, **not** an alternative test-only renderer.

Reviewers should additionally verify the root Quality, generated CLI app and existing M1/Compat browser checks on the **same latest PR commit**. A passing foundational browser matrix alone does not substitute for Router-specific acceptance. Changes to server-side SPA fallback, SSR and publication are not part of this client-only PR.

## Development

```sh
pnpm --filter @zaakiyjs/router lint
pnpm --filter @zaakiyjs/router typecheck
pnpm --filter @zaakiyjs/router build
pnpm --filter @zaakiyjs/router test
pnpm --filter @zaakiyjs/router pack:check
```

The Router PR includes a reconciled frozen workspace lockfile and a narrow `scripts/ci/verify-workspaces.mjs` Router registration; existing foundation and other independent package checks remain mandatory. The package has **no compiler, network-client, AI, or external framework runtime dependency**. The compiler only runs at application build time. In addition to the package's Vitest unit/integration tests and ESM/npm-pack checks, the dedicated Router browser workflow verifies typed navigation, real TSX lowering, nested layout reuse, browser history, guards, redirects, lazy modules, abort races, injection resistance, and owner/listener cleanup. Always consult the latest workflow result before marking the PR ready.

The host server/CDN must implement SPA deep-link fallback for deployed apps. Actual HTTP 404/500 semantics, SSR/hydration, custom page transitions, and externally published npm installation are separate product/release work.
