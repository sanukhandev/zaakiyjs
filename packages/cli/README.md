# @zaakiyjs/cli

First-party ZaakiyJS project starter and typed SOLID/MVVM generators. Source implementations are integrated into the framework workspace; independent npm publication and full production certification remain gated. Generated Counter browser acceptance exists, but that does not establish unrestricted TSX or public npm readiness.

## Commands

    npx @zaakiyjs/cli@latest start --project my-app
    zaakiy start --project my-app --template minimal
    zaakiy start --project my-app --template standard
    zaakiy start --project my-app --template enterprise
    zaakiy start --project my-app --dry-run
    zaakiy g component MyButton
    zaakiy generate feature products --architecture mvvm
    zaakiy g viewmodel Cart --dry-run
    zaakiy g page SalesReports
    zaakiy g layout Dashboard
    zaakiy g store Cart
    zaakiy g signal Counter
    zaakiy g customsignal Counter
    zaakiy g computed Counter
    zaakiy g effect Counter
    zaakiy g route Orders
    zaakiy g guard AccountAccess
    zaakiy g middleware AccountAccess --target route
    zaakiy g loader Orders
    zaakiy g resource Products
    zaakiy g task SaveProduct
    zaakiy g interceptor Trace
    zaakiy g proxy Gateway
    zaakiy g service Inventory --force
    zaakiy dev
    zaakiy build
    zaakiy test
    zaakiy doctor
    zaakiy doctor --json
    zaakiy analyze bundle
    zaakiy analyze bundle --json
    zaakiy analyze routes --json
    zaakiy analyze css --json
    zaakiy validate budgets
    zaakiy seo audit seo.json --json
    zaakiy seo sitemap pages.json --path public --dry-run
    zaakiy seo sitemap pages.json --path public --json

The executable is named **zaakiy**. Project creation uses **start --project**, not create.

- **Minimal:** strict TSX Counter, typed branding, native mount and the Vite plugin. Creation is refused until supported runtime/plugin exports exist and non-workspace versions have left M0 placeholder version 0.0.0.
- **Standard:** Minimal plus organized shared/feature directories; no unimplemented runtime imports.
- **Enterprise:** Standard plus application provider/branding and MVVM documentation structure; no router, forms, async resources or proxy APIs.

Project creation never installs dependencies or runs template scripts. Run your package manager's install command explicitly before dev/build/typecheck. Supported tools: Node 20.19+, npm 10+, pnpm 10+, Yarn 4+. Use --workspace only with --package-manager pnpm and an included target path (for example, --path packages in a workspace whose pnpm-workspace.yaml includes packages/*).

generate/g supports component, view, viewmodel, model, feature, service, provider, context, page, layout, store, resource, task, interceptor, proxy, signal, customsignal (or custom-signal), computed effect, route, guard, middleware and loader. Router generators use public `@zaakiyjs/router` contracts. `middleware --target route` creates a client navigation guard, not server authorization; other middleware targets fail explicitly. Route registration, backend authorization and loader gateway implementations remain the application's responsibility. Reactive generators use the public Signals API; generated effects register through Core's owner-scoped `ownEffect` so cleanup occurs on owner disposal. The page/layout generators emit one native TSX root each with strict props. Layout includes a named native outlet element to wire manually through an application Router adapter; they do not promise automatic route registration or unrestricted JSX children. Store is owner-scoped. Resource/Task use AbortSignal and do not silently retry mutations. Interceptor uses public typed HTTP request hooks. Proxy is server-only and requires an explicit authenticator and authenticated routes. Feature generation uses Model repository interfaces, an owner-scoped signal-based ViewModel with native AbortController cancellation and stale-result protection, a typed TSX View, a service gateway and an owner adapter. The context and provider generators use the real @zaakiyjs/core scoped context API. Stateless components do not need ViewModels.

SEO audit: `zaakiy seo audit seo.json --json` accepts a versioned `SeoAuditInputV1` JSON envelope (`resolution` plus `visibility`) and runs the existing `@zaakiyjs/seo.auditSeoV1` implementation without executing code or modifying files. It returns exit code 1 when error diagnostics exist. Inputs are bounded at 256 KiB and reject symlinks/traversal. Static sitemap generation is available through `zaakiy seo sitemap pages.json [--path public] [--dry-run] [--force] [--json]`. It uses the existing `@zaakiyjs/seo.generateSitemaps` implementation, excludes nonpublic/nonindexable records, enforces trusted HTTPS canonical origins, and emits sorted XML plus an index when needed. A valid JSON feed is: 

```json
{
  "schema": "zaakiy.sitemap-input/1",
  "siteURL": "https://example.com",
  "entries": [
    {"loc": "/", "visibility": "public", "lastmod": "2026-11-18"},
    {"loc": "/draft", "visibility": "draft"}
  ]
}
```

Only static, local feeds are accepted; external crawling, CMS pagination, deployment invalidation and automatic route discovery are outside this CLI command. Inputs are at most 256 KiB / 10,000 records, output is transactional and idempotent, and existing divergent files require `--force`. Migration remains deferred.

Bundle analysis reads the generated `dist/zaakiy-assets.json` without executing output. `zaakiy analyze bundle [--json]` reports per-asset SHA-256 and raw/gzip/Brotli sizes for emitted JS and CSS; analysis is bounded and refuses path traversal or symlinks. It measures compiled asset bytes only, not runtime speed, network transfer, browser performance or third-party dependencies outside the manifest.

Opt in to production graph diagnostics by registering the separate, build-time `zaakiyBundleReport` plugin after the compiler:

```ts
import { defineConfig } from "vite";
import { zaakiyPlugin, zaakiyBundleReport } from "@zaakiyjs/vite-plugin";

export default defineConfig({
  plugins: [
    zaakiyPlugin(),
    zaakiyBundleReport({
      budgets: { initialJSGzip: 50_000, initialCSSGzip: 5_000 }
    })
  ]
});
```

Run a production build, then use:

- `zaakiy analyze routes [--json]` — static client entry import graph plus explicit route-loading scenarios when configured in Vite; initial and asynchronously reachable JS/CSS, declared route closure and incremental route assets, shared route assets, total emitted sizes, module attribution using Rollup's pre-minification lengths, duplicate package installation diagnostics and unmeasured imports. No automatic runtime route inference.
- `zaakiy analyze css [--json]` — emitted stylesheet sizes, each entry's initial/async CSS totals and each declared route's initial/additional CSS.
- `zaakiy validate budgets [--json]` — recalculates configured entry/route, per-JS-chunk and total byte limits in the generated report against the graph and measured sizes, exits nonzero when exceeded, when initial limits cannot be certified due to unmeasured static imports, or when no limits are configured. The Vite build is still the primary enforcement gate; for diagnostics only, `failOnViolation: false` emits reports even when a limit fails.

These commands read `dist/zaakiy-bundle-report.json` (versions 1 and 2), check entry and declared route dependency closures, verify declared lazy-module/chunk identity metadata and reachability, remeasure emitted bytes, and reject unsafe paths, duplicate assets, symlinks, stale sizes, unknown schema or oversized reports. They re-evaluate budget violations and shared route files rather than trusting claimed totals. Use the same Node/zlib environment as the build for reproducible compression. Limits are integer bytes, opt-in, and app-specific. JSON and each asset are capped at 20 MiB, aggregate scanned asset bytes at 100 MiB, and report lists at 5,000 items. They do not execute output or discover arbitrary runtime routes, verify source hashes, measure CDN/public assets or network transfer, independently prove the graph metadata, or replace browser measurements. Custom Vite output directories are not supported by these CLI analyzers; use the report in that directory directly. The report may explicitly declare global CSS not represented by import edges. See the Vite plugin documentation for typed `ZaakiyConfig`, explicit route descriptors, and scope and exclusions.

--dry-run shows the file plan, --force explicitly enables replacement, and --path selects a project-relative output directory. Path traversal, symlinks and Windows device names are rejected. Repeating a generator with unchanged content is a no-op; divergent files require --force. Files are staged before creation, failures trigger rollback, and unrecoverable backup restoration preserves recovery artifacts.

dev/build/test delegate to real project scripts, forward subprocess exit codes and handle termination signals. doctor inspects required files, strict TSX configuration, framework package declarations/exports and the Vite plugin configuration. It does not substitute for a production build.

analyze architecture|signals|styles|network, migrate and ai remain unavailable until their owning contracts are implemented. They fail without creating files.

## Release gates

Before marking the PR ready, install packed packages in a clean fixture; verify generated typecheck, Vite production build, native DOM interaction, security tests, CLI executable, npm pack and provenance. The M0-only baseline cannot satisfy these gates. The branch includes a scoped pnpm lockfile update for CLI Node typings. Current CI passes lint/typecheck/build/test and validates pnpm-packed CLI invocation, but a clean compiled Counter production build remains blocked on the other foundation packages.
