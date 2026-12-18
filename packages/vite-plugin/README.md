# @zaakiyjs/vite-plugin

Build-time Vite bridge for the ZaakiyJS native-DOM compiler and atomic-style engine.

**Status: implemented for the documented TSX subset; production certification remains open.** Compiler, Styles and direct-DOM integration now run through Vite and have generated-app/browser acceptance tests. General TSX SSR, state-preserving HMR, automatic Polyfill Zone transforms and independent release certification are not complete. Missing or unsupported executable exports fail loudly, with no React JSX or Tailwind fallback.

## Usage

```ts
// vite.config.ts — opt-in source and emitted-JS compatibility analysis
import { defineConfig } from "vite";
import { zaakiyPlugin } from "@zaakiyjs/vite-plugin";

export default defineConfig({
  plugins: [
    zaakiyPlugin({
      configFile: "zaakiy.config.ts",
      compatibility: { mode: "strict", targets: { profile: "modern-2024" } }
    })
  ],
  build: { sourcemap: true }
});
```

A static TSX component imports `virtual:zaakiy-styles.css` automatically from the generated JS. In development the virtual module serves the current aggregate stylesheet. In HTML production builds a deterministic `assets/zaakiy-styles.css` (or configured `cssFileName`) is emitted, linked into HTML, and enumerated in `zaakiy-assets.json` (schema version 1). The manifest never embeds absolute build-host source paths: source file IDs are project-relative and omitted for virtual/external modules. Non-HTML/library consumers must add the emitted CSS file to their distribution manually. A configured brand or safelist can generate CSS even when no TSX files are transformed, once the styles engine is available.

The public `zaakiyPlugin()` factory is exported from the package root. A compatibility `./plugin` subpath remains available. `foundationStatus.implemented` refers to this executable Vite adapter, **not** proof that upstream compiler, styles and DOM integration is complete.

## Public configuration

- `configFile`: optional path to a trusted `StyleConfig` default export. The default is an empty `brand` rather than executing arbitrary project config during a build. Configuration is loaded by Vite in Node, never embedded into client JS. On change, development fully reloads.
- `include` / `exclude`: standard Vite/Rollup filter patterns; only `.tsx` and `.mtsx` files are eligible by default. Ordinary JS/TS is delegated to Vite.
- `browserTargets`: forwarded to the native TSX compiler and included in the compilation cache key.
- `cssFileName`: optional safe CSS asset path under `assets/`, default `assets/zaakiy-styles.css`. Directory traversal and URL-like values are rejected.
- `cssVirtualId`: frozen to `virtual:zaakiy-styles.css`; other values fail rather than creating incompatible public imports.

No mandatory Tailwind, React Fast Refresh, or browser-side compiler is included. Unsupported SSR transform (explicitly rejected, never delegated to another JSX compiler), arbitrary custom CSS output names and per-entry CSS splitting are not yet supported.

## Integration contract and blocking prerequisites

The compiler's *result* and the styles *result* are frozen in M0, but the executable export functions and token transport are not. Until the coordinating integration ADR freezes them, this adapter requires:

- `@zaakiyjs/compiler.compile(request: CompileRequest): CompileResult | Promise<CompileResult>` returning one JS asset per transformed TSX module, IR version 1, a valid source map when requested, and diagnostics with original TSX spans.
- `@zaakiyjs/styles.compileStyles(request: StyleCompilerRequest): StyleCompilerResult | Promise<StyleCompilerResult>` performing utility CSS validation/deduplication without Tailwind.
- A compiler manifest `styleTokens` key containing either `string[]` (as emitted by the current compiler implementation branch) or `ExtractedStyleToken[]` (as described by the M0 styles contract). String tokens are resolved against the original source using the real `@zaakiyjs/styles.extractStyleTokens` public extractor. Only offsets verified against the exact source are accepted; an unresolvable token fails with an actionable `ZV2011`/`ZV2013` diagnostic instead of fabricating offset 0. The preferred long-term compiler contract remains directly emitted `ExtractedStyleToken[]` spans.
- Executable `@zaakiyjs/dom/compiler` runtime ABI with compatible owner cleanup, exported by the independent DOM package.

No alternative implementation is substituted when a dependency is absent or reports invalid output. Style errors and dynamic CSS classes fail; other style warnings are surfaced without rejecting valid builds. The entire PR remains **draft** until the real packages are merged and jointly tested.

## Caching, errors, HMR, security

Vite handles graph and chunk building. This plugin caches transformed files by exact source content, configuration, browser targets, Vite dependency revision and transformed dependency-content hash; importing-module edits and brand updates invalidate relevant caches. It deliberately uses a **full document reload** for TSX/import-graph/brand edits because no component-instance-compatible hot-update/owner-disposal protocol has been frozen. It does not claim state-preserving HMR.

Compiler errors are fatal with original file/line/column; warnings are emitted to Vite. CSS source-map comments reference the generated map relative to the chosen CSS filename, including custom nested `assets/` paths. Invalid style metadata, stylesheet diagnostics, malformed source maps, and missing implementations are errors. Output is inspected for `@zaakiyjs/{ai,proxy,compiler,styles,vite-plugin}` imports, including bundle module identities. This is a defense-in-depth check, not a general data-flow or secret scanner. Never import secret-bearing config into browser application code.

## Opt-in source-scoped strict compatibility gate

`zaakiyPlugin({ compatibility: { mode: "strict", targets: {profile: "modern-2024"} } })` analyzes **TSX source files and final emitted JS chunks (including bundled runtime/dependency code)** during a production Vite build, rejects unsupported detected features, and emits a deterministic `compat-manifest.json` referenced by `zaakiy-assets.json`. This is syntactic source/output analysis only. It does **not** prove dynamic property names, shadowed global identifiers, runtime-generated code, Styles CSS features, externalized scripts/dependencies, or independent browser conformance for every requested target. The emitted manifest explicitly records these limits.

Any selected downlevel syntax transform or scoped shim aborts the build with `ZV4004` rather than claiming it was applied. Source-analysis errors fail with `ZV4003`; invalid/conflicting target configuration fails with `ZV4001`. Existing `browserTargets` is still forwarded to the compiler and retains its previous unsupported-target diagnostic; configure **one** mechanism, never both. No compatibility runtime or TypeScript parser enters the browser bundle through this plugin.

This capability is intentionally narrower than the final Polyfill Zone target. Full compiler/Vite graph lowering, source-map-preserving transforms, approved ponyfill wiring and browser-target certification are separate gates.

### Opt-in approved syntax transforms

The strict compatibility configuration can opt in to `syntaxTransforms: "approved-es2019"`. In this mode Rollup's `renderChunk` hook applies the approved TypeScript 5.9.3 ES2019 pass to emitted JavaScript **only when its pinned compatibility analysis requires it**. The returned v3 source map is composed by Rollup with the existing TSX compiler map. The final emitted JS is rescanned, so incompatible syntax or unapplied shims fail the build. The manifest still records planned source features and their transform strategy; a safe final bundle is required, not assumed.

```ts
zaakiyPlugin({
  compatibility: {
    mode: "strict",
    targets: {browsers: ["safari >=13.1"]},
    syntaxTransforms: "approved-es2019"
  }
})
```

This does not add unapproved global polyfills, CSS feature rewrites, or general browser API emulation. The default strict mode continues to reject a needed transform if the opt-in is absent. Actual browser conformance and source-map spot checks remain release gates.

## Compatibility mode selection (off / auto / strict)

The Vite integration now exposes the existing `@zaakiyjs/compat` policy modes:

- **off:** explicitly turns off build-time compatibility analysis/rewrites. A disabled, versioned `compat-manifest.json` is emitted to avoid falsely claiming browser support. General compiler and browser-graph security checks remain active. `syntaxTransforms` is rejected in this mode.
- **auto:** selects only the pinned, approved TypeScript ES2019 syntax lowering when demanded by declared browser targets, chains a version-3 source map, and rechecks emitted JavaScript. Unsupported web APIs or required unapproved shims **fail the build**, rather than shipping an incompatible asset.
- **strict:** retains the existing conservative behavior. A needed syntax transform requires explicit `syntaxTransforms: "approved-es2019"`; all unresolved requirements fail.

```ts
zaakiyPlugin({
  compatibility: {
    mode: "auto",
    targets: {browsers: ["safari >=13.1"]}
  }
})
```

The automatic transform covers only the currently approved JavaScript syntax subset. CSS receives detection and fail-closed target checks, **not rewriting**. This does **not** install global polyfills or certify dynamic APIs, external scripts, undetected CSS constructs or the real-browser target matrix. Read and retain the manifest limitations; publish only after independent browser verification.

### Emitted CSS feature evidence

In `auto` and `strict`, Vite also inspects **actual emitted CSS assets** and the generated Zaakiy stylesheet using pinned PostCSS 8.5.32. The bounded parser detects active `:has()` selectors, `@container` queries, nested rules and `@nest`, plus `color-mix()` declarations, without mistaking comments or quoted content for executable CSS. Those features feed the existing Compat target planner and appear as deterministic source-offset evidence in `compat-manifest.json`.

Unsupported CSS on a declared browser fails with `ZV4003` in both `auto` and `strict`: **no automatic CSS fallback is implemented**. Malformed CSS fails with `ZV4011`; unsafe asset paths and oversized inputs fail with `ZV4010`. Explicit `off` performs no CSS feature scan and claims no browser support. CSS loaded from external URLs or injected at runtime is outside this analysis, and metadata alone is not actual browser certification.

## Verification

```sh
pnpm install --frozen-lockfile
pnpm build  # ensures compiler/styles workspace exports exist before plugin tests
pnpm --filter @zaakiyjs/vite-plugin lint
pnpm --filter @zaakiyjs/vite-plugin typecheck
pnpm --filter @zaakiyjs/vite-plugin test
pnpm ci
```

The root CI Vitest suite and the package-local Vitest suite both run the actual Vite dev server and production build against `tests/fixtures/basic/`. While compiler/styles are types-only, successful TSX compilation and brand-only CSS tests are skipped and **real Vite refusal** tests verify the fail-closed boundary. The fixture suite also checks source-manifest stability across different checkout roots and custom CSS source-map filename generation. After the implementations land, run full Vite+DOM browser integration for: TSX, source maps, invalid JSX, utility CSS deduplication, brand overrides and invalidation, multi-module import graphs, HMR ownership disposal, AI/server dependency absence, and identical production hashes across pinned builds. **These acceptance gates are pending, not passed.**

Release intent: independent minor bump via Changesets after the integration gate, not automatic publication.

## Integrated CI gate

After merging Signals, Core, DOM and Compiler, the Vite bridge requires the real `@zaakiyjs/compiler.compile`, `@zaakiyjs/styles.compileStyles` and static token extraction in required CI. The Vite integration suite no longer skips positive TSX/CSS cases when upstream modules are contract-only. Any missing upstream executable API is a build/test failure; no React JSX or Tailwind fallback is permitted.

## Opt-in IR v2 default component slots

`zaakiyPlugin({ componentSlots: true })` selects compiler IR v2 for typed `<Panel><button>Open</button></Panel>` authoring with a `{props.children}` native slot outlet. This option participates in Vite's transform cache key. Without it, the compiler stays on frozen IR v1 and rejects component JSX children. Named slots and JSX-in-props are not enabled. See [ADR 0013](../../docs/adr/0013-component-slots-ir2.md).

### Named JSX slots

`zaakiyPlugin({ componentSlots: true })` also enables static JSX-valued named props paired with a compiler intrinsic `<Slot name="header" />`. The slot key is validated as a static identifier and each factory is caller-owned. This is not a general runtime JSX object tree, dynamic JSX expression lowering or SSR hydration.

## Opt-in production bundle diagnostics and budgets

Register the separate build-time reporting plugin after `zaakiyPlugin()` and any output-transforming plugins. It does not change chunking, compiler behavior, application initialization or generated browser JavaScript.

```ts
import { defineConfig } from "vite";
import { zaakiyPlugin, zaakiyBundleReport } from "@zaakiyjs/vite-plugin";

export default defineConfig({
  plugins: [
    zaakiyPlugin(),
    zaakiyBundleReport({
      budgets: { initialJSGzip: 50_000, initialCSSGzip: 5_000, totalJSGzip: 200_000 },
      // failOnViolation defaults to true. Set false to report warnings instead.
    })
  ]
});
```

The optional plugin emits `zaakiy-bundle-report.json` (schema version 1, or version 2 with route scenarios/chunk budgets) in the client build output, including when using Vite's `write: false` programmatic build API. It runs after Vite's CSS and import-analysis output hooks. It does not run during dev or SSR/server builds. Store reports as CI artifacts; remove the diagnostic JSON from publicly served deployments if project-relative module names should remain private.

- `assets`: actual emitted JS/CSS raw UTF-8 bytes, gzip and Brotli estimates using Node zlib defaults, static/dynamic chunk imports and Vite CSS metadata. JS chunks also include Rollup `originalLength` and `renderedLength` **in UTF-16 code units**, before final chunk minification. Module lengths describe relative contribution; they are not individually compressed or additive final minified byte counts. Virtual/external module IDs are redacted, query fragments removed and disk paths made portable.
- `entries`: each emitted client entry's initial static transitive graph (deduplicated JS/CSS files), and the union of asynchronously reachable assets excluding the initial files. Every entry includes the default global `assets/zaakiy-styles.css` if emitted. With Vite `cssCodeSplit: false`, all emitted CSS is counted upfront. For a custom Zaakiy CSS filename or other locally emitted global CSS linked outside the Vite import graph, set `globalCssFiles: ["assets/custom.css"]`. External and unmeasured static/full graph imports are identified separately.
- `totals`: deduplicated totals for **all** emitted JS chunks and CSS assets, including asynchronously loaded chunks. Independent per-file compression estimates do not represent network transfer, cache hits, request headers or HTTP server settings.
- `budgets` and `violations`: optional application-specific initial-entry (`initialJS`, `initialJSGzip`, `initialCSS`, `initialCSSGzip`) and total-output (`totalJS`, `totalJSGzip`, `totalCSS`, `totalCSSGzip`) maxima, expressed in non-negative integer bytes. Invalid configuration fails with `ZV5001`. Exceeded limits fail with `ZV5002` unless `failOnViolation: false` requests warnings plus the report. No budget is enabled by default. Initial budgets require at least one emitted client entry chunk and fail closed with `ZV5003` if a static import is unmeasured (in warning mode, that incompleteness is reported instead). Dynamic-only unknown imports do not invalidate measured initial budgets.

### Declared cold-route payloads and typed production settings

For SPA applications, explicitly describe each cold-route loading scenario in the project-root configuration. It must name an HTML entry and each dynamic module the application awaits for that navigation, including any nested parent boundaries. An eager route uses an empty `lazyModules` array.

`zaakiy.config.ts`:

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
        { name: "orders", entry: "index.html", lazyModules: ["src/pages/Orders.tsx"] },
        { name: "order-details", entry: "index.html",
          lazyModules: ["src/pages/Orders.tsx", "src/pages/OrderDetails.tsx"] },
      ],
      budgets: { initialJSGzip: 50_000, initialCSSGzip: 5_000, maxChunkJS: 150_000 },
    }
  }
} satisfies ZaakiyConfig;
```

`vite.config.ts`:

```ts
import { defineConfig } from "vite";
import { zaakiyPlugin, zaakiyProductionOptimization } from "@zaakiyjs/vite-plugin";
import config from "./zaakiy.config";

export default defineConfig({
  plugins: [
    zaakiyPlugin({ configFile: "zaakiy.config.ts" }),
    ...zaakiyProductionOptimization(config.optimization)
  ]
});
```

The factory is intentionally explicit: absent optimization or `enabled: false` adds no plugins; `report: false` switches off diagnostics and its budgets. The existing StyleConfig-compatible brand fields are unchanged. Unsupported/misspelled report settings are rejected, including in a disabled configuration. `console: true` prints a short emitted-byte summary. Do not register both this factory and a standalone report plugin in the same build.

Version 2 adds deterministic `routes` records, each containing `initial` (entry closure plus declared route roots and their static JS/CSS closure), `added` (route-only additions over that entry), and any unmeasured static imports. Duplicate dependencies and shared files are not counted twice within a route. `sharedRouteAssets` records emitted files shared by two or more declared scenarios. Each lazy source must resolve to one distinct emitted dynamic facade and be reachable through the entry or another declared boundary. Unknown, statically bundled, disconnected, ambiguous and omitted-parent boundaries fail with `ZV5004`, including when limits are warning-only. No modules are automatically deferred.

In addition to the base entry graph, initial budgets apply to every declared route. External static imports in a declared route fail initial-budget checks with `ZV5003`. `maxChunkJS` and `maxChunkJSGzip` bound each emitted JS chunk independently (including lazy chunks); total output budgets include all emitted assets. Budget violations identify their scope (entry, route, chunk or total). `duplicatePackages` lists distinct retained `node_modules` installation roots of package names discovered from Rollup metadata without exposing absolute install paths. Multiple installation roots are a suggestion to inspect dependency duplication, not proof of identical package versions, duplicate code or estimated savings.

This is graph-based build evidence, not a browser network trace or automatic runtime-route analyzer: all SPA paths using one eager entry share that entry payload. Explicit route estimates are only as complete as the declared boundaries; runtime-triggered navigation may fetch subsets of the async union or other assets. External/public assets, independently built workers, CSS-only async imports for which Vite emits no chunk, assets injected/preloaded outside the build graph, postbuild mutations and additional independent output formats are not fully attributed. Use real-browser network tests to verify request timing and route costs. Vite's module-linked CSS remains in the static/dynamic import closure; the generated global Zaakiy stylesheet stays global to preserve cascade. The report does not automatically change route architecture, apply unsafe CSS elimination, generate critical CSS, or impose global framework limits.
