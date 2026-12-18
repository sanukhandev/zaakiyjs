---
title: "Production bundle optimization"
description: "Measure initial client dependencies, asynchronous chunks, CSS and enforce explicit per-application budgets"
sidebar_position: 4
---

# Production bundle optimization

Measure before changing code. A build may emit 600 kB of JavaScript but load substantially less at the first entry; likewise a single eager SPA entry can force every route's code and full content into the first download. Total emitted size, static entry closure, asynchronous closure and actual network transfer are different metrics.

## Enable opt-in diagnostics

Register the report plugin after the compiler and other output plugins:

```ts
import { defineConfig } from "vite";
import { zaakiyPlugin, zaakiyBundleReport } from "@zaakiyjs/vite-plugin";

export default defineConfig({
  plugins: [
    zaakiyPlugin(),
    zaakiyBundleReport({
      budgets: {
        initialJS: 150_000,
        initialJSGzip: 50_000,
        initialCSS: 15_000,
        initialCSSGzip: 5_000,
      },
    }),
  ],
});
```

These example limits are **application-specific**, decimal bytes. There are no mandatory global limits. The plugin is build-only and does not change emitted application JS/CSS. Omit budgets for discovery, then configure appropriate thresholds. `failOnViolation: false` emits a warning and is intended for exploration, not a passing certification. An initial budget fails if static dependencies cannot be measured. No optimization configuration is required in `zaakiy.config.ts`; this is a typed Vite plugin options API.

```sh
pnpm build
zaakiy analyze bundle
zaakiy analyze routes --json
zaakiy analyze css
zaakiy validate budgets
```

The previous asset-total analyzer remains available. The new commands read `dist/zaakiy-bundle-report.json` and remeasure reported emitted assets, checking static/async closure totals. `analyze routes` describes **static entry graphs**, not a discovered list of runtime URLs. Archive the JSON in CI and consider excluding it from public deployment: it contains relative module identities and sizes. Module attribution uses Rollup's original/rendered character lengths before final minification; per-module compressed sizes are not additive. The recorded gzip and Brotli size is measured on each final asset independently.

## Isolate optional features explicitly

Use existing router lazy declarations for code that can safely load on navigation. For example:

```ts
import type { RouteDefinition } from "@zaakiyjs/router";

const routes: RouteDefinition[] = [
  { id: "reports", path: "/reports", lazy: () => import("./reports-page") },
];
```

The lazy module exports its `adapter` and optional `loader`. Avoid importing it eagerly elsewhere. Keep shared layout code small; put detailed content and expensive optional packages behind the same explicit load boundary. A synchronous registry importing full data will remain in the initial graph even if the page itself is lazy. Generate a lightweight slug/metadata index at build time rather than importing complete article bodies for route matching. Preserve data-loading cancellation, owner disposal, loading/error states and deep-link behavior.

Do not force arbitrary manual chunks: a chunk shared with eager code is still an initial dependency. Dynamic imports invoked immediately on deep links are part of that route's actual initial transfer even though the static entry report classifies them as asynchronous. Measure navigation and network requests in all supported browsers before claiming real route payloads.

## CSS and rendering

Vite can split imported CSS associated with async chunks. The Zaakiy utility stylesheet is currently globally linked by the compiler plugin; the report counts its default generated path per entry. With a custom `cssFileName`, pass the same value in `globalCssFiles`. Keep application-authored styles near their features, preserve cascade order, and safelist dynamic utilities as required. Do not strip dark, RTL, focus or reduced-motion variants based on one viewport.

Server-only modules, rendering data and credentials must remain outside the browser graph. Existing SSR build/Node and client hydration entrypoints have distinct responsibilities; avoid including both in browser code. The report does not establish SSR/hydration performance or certify an application that remounts prerendered markup instead of adopting it. Run the existing SSR and hydration behavior, memory and cross-browser gates separately.

## CI and troubleshooting

The production feature-bundle fixtures build six independent applications using native DOM and real optional packages. The additional CI gate checks fixture-specific gzip budgets, static closure and lazy-route isolation; it does not replace the existing compiler, browser, production benchmark or release gates.

- An unexpectedly large entry: inspect largest rendered module lengths and transitive static imports; split route data or unused optional features explicitly.
- Large generated JS: inspect compiler output for repetitive static markup, then optimize only with behavioral, source-map and security tests.
- Low total bytes but large initial graph: inspect shared eager imports and CSS linkage.
- Unmeasured imports: keep reporting limitations visible; never claim a full network budget for external assets or postbuild modifications.

Known exclusions include HTML, images, fonts, manually injected external scripts or preloads, public-directory assets, CSS-only dynamic imports without a JS chunk and independent worker/server builds. Test actual deployed network behavior and accessibility independently. Route-level utility CSS splitting, automatic application import rewriting, critical CSS extraction, and progressive hydration strategies require separate semantic contracts and are not supplied by this reporting plugin.
