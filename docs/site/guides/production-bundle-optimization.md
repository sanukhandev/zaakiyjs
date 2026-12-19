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

These example limits are **application-specific**, decimal bytes. There are no mandatory global limits. The plugin is build-only and does not change emitted application JS/CSS. Omit budgets for discovery, then configure appropriate thresholds. `failOnViolation: false` emits a warning and is intended for exploration, not a passing certification. An initial budget fails if static dependencies cannot be measured. No optimization configuration is required in `zaakiy.config.ts`; the direct typed Vite plugin options API remains supported.

```sh
pnpm build
zaakiy analyze bundle
zaakiy analyze routes --json
zaakiy analyze css
zaakiy validate budgets
```

The previous asset-total analyzer remains available. The new commands read `dist/zaakiy-bundle-report.json` and remeasure reported emitted assets, checking static/async closure totals. Without route descriptors, `analyze routes` describes **static entry graphs**, not a discovered list of runtime URLs. With explicit descriptors it also reports their declared cold-navigation dependency closure. Archive the JSON in CI and consider excluding it from public deployment: it contains relative module identities and sizes. Module attribution uses Rollup's original/rendered character lengths before final minification; per-module compressed sizes are not additive. The recorded gzip and Brotli size is measured on each final asset independently.

## Isolate optional features explicitly

Use existing router lazy declarations for code that can safely load on navigation. For example:

```ts
import type { RouteDefinition } from "@zaakiyjs/router";

const routes: RouteDefinition[] = [
  { id: "reports", path: "/reports", lazy: () => import("./reports-page") },
];
```

The lazy module exports its `adapter` and optional `loader`. Avoid importing it eagerly elsewhere. Keep shared layout code small; put detailed content and expensive optional packages behind the same explicit load boundary. A synchronous registry importing full data will remain in the initial graph even if the page itself is lazy. Generate a lightweight slug/metadata index at build time rather than importing complete article bodies for route matching. Preserve data-loading cancellation, owner disposal, loading/error states and deep-link behavior.

Do not force arbitrary manual chunks: a chunk shared with eager code is still an initial dependency. Dynamic imports invoked immediately on deep links are part of that route's actual initial transfer even though an entry-only report classifies them as asynchronous. Measure navigation and network requests in all supported browsers before claiming real route payloads.

## Declare measured route scenarios

A route descriptor names the emitted HTML entry and root-relative source paths of the dynamic module boundaries that the route needs. Include each dynamically imported ancestor for nested routes. The configuration does not rewrite the application or prefetch lazy modules.

```ts
import type { ZaakiyConfig } from "@zaakiyjs/vite-plugin";

export default {
  brand: {},
  optimization: {
    enabled: true,
    report: {
      console: true,
      routes: [
        { name: "home", entry: "index.html", lazyModules: [] },
        { name: "reports", entry: "index.html", lazyModules: ["src/reports-page.tsx"] },
      ],
      budgets: { initialJSGzip: 50_000, maxChunkJSGzip: 35_000 },
    },
  },
} satisfies ZaakiyConfig;
```

In Vite, import that configuration and register the compiler and optional build diagnostics:

```ts
import { defineConfig } from "vite";
import { zaakiyPlugin, zaakiyProductionOptimization } from "@zaakiyjs/vite-plugin";
import config from "./zaakiy.config";

export default defineConfig({
  plugins: [
    zaakiyPlugin({ configFile: "zaakiy.config.ts" }),
    ...zaakiyProductionOptimization(config.optimization),
  ],
});
```

The report retains version 1 for existing entry-only callers; declared scenarios and chunk budgets select version 2, with the route's full initial closure, incremental assets, shared route assets and observed duplicate package installation counts. Limits are checked on entries and declared routes. Missing, eager or unreachable lazy roots fail instead of silently underestimating payload. External requests, runtime conditionals, navigation during an existing session and server data remain separately measured.

## CSS and rendering

Vite can split imported CSS associated with async chunks. The Zaakiy utility stylesheet is currently globally linked by the compiler plugin; the report counts its default generated path per entry. With a custom `cssFileName`, pass the same value in `globalCssFiles`. Keep application-authored styles near their features, preserve cascade order, and safelist dynamic utilities as required. Do not strip dark, RTL, focus or reduced-motion variants based on one viewport.

Server-only modules, rendering data and credentials must remain outside the browser graph. Existing SSR build/Node and client hydration entrypoints have distinct responsibilities; avoid including both in browser code. The report does not establish SSR/hydration performance or certify an application that remounts prerendered markup instead of adopting it. Run the existing SSR and hydration behavior, memory and cross-browser gates separately.

## CI and troubleshooting

The production feature-bundle fixtures build six independent client applications using native DOM and real optional packages. A separate compiler-backed SSR reference build records clean hydration-client bytes. Explicit home/lazy route closure evidence is checked against the independent entry inventory. The additional CI gate checks fixture-specific gzip budgets, static closure and lazy-route isolation; it does not replace the existing compiler, browser, production benchmark or release gates.

- An unexpectedly large entry: inspect largest rendered module lengths and transitive static imports; split route data or unused optional features explicitly.
- Large generated JS: inspect compiler output for repetitive static markup, then optimize only with behavioral, source-map and security tests.
- Low total bytes but large initial graph: inspect shared eager imports and CSS linkage.
- Unmeasured imports: keep reporting limitations visible; never claim a full network budget for external assets or postbuild modifications.

Known exclusions include HTML, images, fonts, manually injected external scripts or preloads, public-directory assets, CSS-only dynamic imports without a JS chunk and independent worker/server builds. Test actual deployed network behavior and accessibility independently. Automatic incremental SPA utility CSS splitting, application import rewriting, critical CSS extraction and runtime hydration scheduling are not supplied by this reporting plugin. Use explicit styles and SSR package contracts; do not assume the diagnostics change application behavior.
