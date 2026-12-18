# ZaakiyJS portfolio — pinned baseline and bundle attribution

**Measured:** 2026-12-18 | **App:** `2904afc957cbab93e94d79bf5ad8e4d124dd201b` | **Framework:** `ef3d46357114d3f038a2e46165a31313d2ad283b`

## Reproduction and source provenance

- Existing tracked nine `file:.zaakiy-packages/*.tgz` artifacts (all beta.0) installed using the existing frozen lockfile; no dependency or source changes.
- SHA-256 comparison of all 268 distribution files (JS, declarations and maps) in the installed nine packages with the pinned framework revision built locally was exact: zero missing, extra or different files. The only package manifest differences were normal workspace dependency specifiers rewritten by packing. This is an exact artifact equivalence for the framework versions relevant to this app, not a claim about other packages or public npm release.
- Linux, Node 24.24.0, Vite 6.4.5, pnpm 10.20.0 for frozen installation/typecheck/test. The unpinned environment pnpm 11.25.0 rejected the lock because that major no longer reads `package.json#pnpm.overrides`; the nested package scripts in the successful baseline production build used a corepack-resolved pnpm 12.29.0 shim. Vite and resolved dependencies remained locked. The report records this tooling detail rather than claiming complete execution with pnpm 10.
- `typecheck`, 13/13 unit tests, full production build including server retrieval build and postbuild prerender, and `validate:seo` all passed. SEO validator checked 122 unique sitemap URLs and 42 mandatory legacy/P0 routes. This is not a Lighthouse or browser certification.
- The initial and total emitted client JS/CSS are identical. All 122 generated HTML pages reference the same single JS chunk and two stylesheets, with zero dynamic imports/static inter-chunk dependencies.
- No production portfolio repository writes, deployment, publish, or tracking changes.

## Asset sizes (exact bytes, compression per complete emitted asset)

| Asset | Raw emitted (minified) | gzip | Brotli |
|---|---:|---:|---:|
| assets/index-C8gRALiR.js | 620,690 | 164,326 | 122,493 |
| assets/index-CsnTNXZh.css | 31,778 | 6,570 | 5,699 |
| assets/zaakiy-styles.css | 1,604 | 603 | 519 |
| CSS total | 33,382 | 7,173 | 6,218 |
| **JS+CSS total / initial each route** | **654,072** | **171,499** | **128,711** |

Node zlib defaults; sums per HTTP asset, excluding HTML, images, fonts, server API build, SEO registry and maps. Current pinned JS grew by 50 bytes relative to the user-provided 620.64 kB figure; the supplied baseline is otherwise replicated. No async feature chunk exists to exclude.

## Module-level attribution methodology

A read-only separate Vite production build with `write:false`, `sourcemap:'hidden'` and a post-order `generateBundle` observer produced the exact baseline JS SHA-256 `eb71484644c603c9e025dc733d13c38732bdc93a10cc1809729b49922687fa71`. Rollup module `originalLength` and `renderedLength` are pre-minification character counts, not transfer bytes. The minified byte estimate assigns intervals between generated source-map segments to the corresponding source; gaps/newline bytes totaling 24,110 remain unattributed. 596,580/620,690 JS bytes (96.12%) were source-mapped, not all generated code can be assigned precisely. Per-module gzip/Brotli are independent compression estimates over the assigned generated intervals; they are **not additive** because complete chunks share dictionary/context.

| Source grouping | Mapped minified JS estimate | Share of full minified JS |
|---|---:|---:|
| Application static data/JSON | 268,591 | 43.27% |
| Application TSX-generated code | 269,193 | 43.37% |
| Application other TS/JS | 30,931 | 4.98% |
| ZaakiyJS runtime | 27,865 | 4.49% |
| Unmapped/generated gaps | 24,110 | 3.88% |

No third-party dependency appears in the mapped code. Rollup confirms the only retained package modules are ZaakiyJS DOM/compiler runtime helper, signals, core owner, motion and SEO—not the Node-only compiler, build plugin, AI, SSR or Google SDK. Note app TSX output contains compiler-generated operations; not all these bytes are reducible by compiler changes, so do not equate the entire 43.37% TSX share with overhead.

### Largest module estimates

| Module | Raw source bytes | Mapped minified est. | Isolated gzip est. | Isolated Brotli est. |
|---|---:|---:|---:|---:|
| `src/data/seo-pages.ts` | 107,412 | 93,730 | 24,961 | 20,737 |
| `src/data/case-studies.ts` | 84,956 | 76,440 | 23,827 | 19,840 |
| `src/components/FigmaIllustrations.tsx` | 24,425 | 53,643 | 8,713 | 6,379 |
| `src/pages/HomePage.tsx` | 19,861 | 30,083 | 7,451 | 5,770 |
| `src/data/legacy-projects.ts` | 29,423 | 25,318 | 7,564 | 6,137 |
| `src/components/Footer.tsx` | 3,995 | 24,849 | 8,054 | 6,595 |
| `src/pages/AuthorityPage.tsx` | 15,052 | 24,232 | 5,901 | 4,663 |
| `src/pages/CaseStudyPage.tsx` | 12,066 | 19,309 | 5,007 | 3,964 |
| `src/components/AskSanuWidget.tsx` | 14,227 | 17,466 | 5,183 | 4,208 |
| `src/pages/ToolsPage.tsx` | 14,094 | 15,822 | 4,516 | 3,737 |
| `src/data/archive.ts` | 18,755 | 15,516 | 5,404 | 4,466 |
| `src/data/i18n.ts` | 17,413 | 14,874 | 5,780 | 4,565 |
| `src/data/blog-posts.ts` | 17,085 | 13,799 | 5,512 | 4,599 |
| `src/seo/registry.ts` | 24,341 | 13,150 | 4,377 | 3,601 |
| `src/pages/BlogPage.tsx` | 11,944 | 12,478 | 4,010 | 3,387 |
| `src/components/ContactSection.tsx` | 8,783 | 11,676 | 3,329 | 2,755 |
| `src/data/experience.ts` | 12,107 | 10,741 | 4,094 | 3,202 |
| `src/data/tools.ts` | 15,813 | 10,601 | 4,214 | 3,568 |
| `src/components/Icons.tsx` | 5,574 | 10,580 | 1,947 | 1,625 |
| `src/App.tsx` | 9,169 | 10,080 | 1,331 | 1,083 |
| `src/pages/AboutPage.tsx` | 6,609 | 9,878 | 2,938 | 2,441 |
| `src/pages/WorkPage.tsx` | 8,624 | 9,712 | 2,886 | 2,469 |
| `src/pages/BlogArticlePage.tsx` | 6,933 | 9,707 | 2,984 | 2,500 |
| `src/utils/markdown.ts` | 14,915 | 7,956 | 2,622 | 2,288 |
| `src/components/Navbar.tsx` | 5,930 | 7,164 | 2,183 | 1,854 |
| `@zaakiyjs/dom/dist/regions.js` | 29,510 | 5,447 | 2,250 | 2,019 |
| `@zaakiyjs/signals/dist/index.js` | 13,862 | 5,207 | 1,817 | 1,658 |
| `@zaakiyjs/dom/dist/compiler.js` | 13,507 | 4,683 | 1,791 | 1,547 |
| `src/data/skills.ts` | 5,320 | 4,484 | 1,971 | 1,527 |
| `@zaakiyjs/core/dist/owner.js` | 12,007 | 4,101 | 1,390 | 1,220 |

Complete per-module observations: `portfolio-attribution.json` (Rollup module metrics; minified mapped intervals & isolated compression estimates). `portfolio-attribution.mjs` reproduces instrumented report without modifying the tracked config/source. `portfolio-artifact-comparison.json` contains file-level comparison summary. The generated CSS file is only 1,604 bytes; `src/styles/theme.css` (41,030 raw source bytes) produces 31,778 minified CSS bytes, so almost all current CSS is application-owned global CSS.

## Audit findings and remediation ordering

1. **Critical application route architecture**: `src/App.tsx:1–20` eagerly imports every page and globally mounts AskSanuWidget; `src/router/routes.ts:1–5` imports entire articles, case studies, legacy projects, tools and authority data solely to validate route slugs. A lazy route component alone will not shed those data dependencies. Build lightweight route slug indexes separately, then explicit per-route imports and async owner/cancellation contracts. Preserve URL fallbacks, RTL locale, navigation/disposal, and SEO. App uses bespoke navigation, not `@zaakiyjs/router`; a router package improvement will not automatically affect this consumer.
2. **Separate shared metadata from full content**: `src/seo/head.ts:3` imports the same registry used for server-side sitemap/HTML generation; `src/seo/registry.ts:1–8` eagerly imports all full content datasets. Split build-time metadata/content and runtime route metadata (or route-specific loaders). Home imports full case-study and article arrays for summaries; create summary manifests instead of importing all article bodies. Measure initial vs total; preserve deep links and no-JS HTML.
3. **Measure generated DOM expansions before compiler rewrites**: FigmaIllustrations source is 24,425 bytes but Rollup renders 148,719 characters before minification and 53,643 mapped minified bytes. Home, Footer and AuthorityPage similarly expand. Review safe static DOM/SVG template specialization and helper consolidation with compiler golden, execution, CSP, SVG/namespace, ownership and semantic correctness fixtures; compare unchanged app after optimized framework. No claim of achievable savings from expansion alone.
4. **CSS**: split application theme where route-specific styles are clearly identified and preserve cascade/RTL/dark/reduced-motion. Existing plugin generates a single global stylesheet at `generateBundle`, and unconditionally links it at `transformIndexHtml`; Vite `cssCodeSplit:true` cannot automatically make that global sheet route-specific. Portfolio's `zaakiy.config.ts` declares a personal brand, but Vite invokes `zaakiyPlugin()` without passing that config; emitted CSS starts with default brand tokens, so validate why config is not connected separately, without proposing an unverified UI change.
5. **SSR/hydration**: `postbuild-seo.mjs` creates semantic fallback HTML from the SEO registry; `src/main.tsx:12` clears it and mounts app. This is not actual SSR hydration, so SSR package optimization will not change initial browser hydration unless application integration changes. The separate server retrieval and SEO registry bundles are excluded from client transfer cost; do not misreport them as browser savings.
6. **Attribution gates**: first enforce emitted asset and static entry-closure budgets using supported Vite/Rollup graph, including separately linked Zaakiy CSS. Record module pre-minification lengths honestly; optional source-map attribution estimates should not alter emitted code or become misleading additive compressed metrics. Keep server vs client/total vs initial/dynamic counts separately.

The target of ≤150kB minified initial JS requires ~75.8% compression-free initial-size reduction, not attainable by removing the measured 4.49% mapped framework runtime alone. Compiler generation efficiency and application graph/data changes must be compared separately. No optimized results are claimed by this baseline.

## Scratch-only route-loading sensitivity experiment (baseline framework)

The anonymous local fixture is an archived copy at the pinned portfolio commit; the original checkout and GitHub repository remain unchanged. The patch `portfolio-lazy-fixture.patch` explicitly defers About, Work, Case Study, Blog index/article, Tools, Authority/Hub and Contact route modules via dynamic import, retains Home eager, keeps all content and SEO data, and introduces per-navigation abort rejection of stale resolution with loading and failure UI. The public route map and server prerender generator are unmodified.

| Scenario | Initial JS bytes | Initial JS gzip | Initial JS Brotli | Combined initial gzip |
|---|---:|---:|---:|---:|
| Baseline all routes | 620,690 | 164,326 | 122,493 | 171,499 |
| Explicit lazy: Home | 480,052 | 130,189 | 100,129 | 137,362 |
| Explicit lazy: AboutPage | 492,105 | 133,523 | 102,807 | 140,696 |
| Explicit lazy: WorkPage | 509,228 | 139,191 | 107,557 | 146,364 |
| Explicit lazy: CaseStudyPage | 500,967 | 135,411 | 104,159 | 142,584 |
| Explicit lazy: BlogPage | 497,280 | 135,740 | 104,741 | 142,913 |
| Explicit lazy: BlogArticlePage | 500,539 | 136,854 | 105,843 | 144,027 |
| Explicit lazy: ToolsPage | 497,104 | 135,162 | 104,186 | 142,335 |
| Explicit lazy: AuthorityPage | 507,795 | 136,864 | 105,368 | 144,037 |
| Explicit lazy: ContactPage | 482,570 | 131,162 | 100,947 | 138,335 |

The home route drops **140,638 raw JS bytes (22.66%)** and **34,137 gzip bytes (20.77%)**. Direct requests to non-home routes include the dynamically triggered route module and static closure; their JS sizes are 482,570–509,228 raw and 131,162–139,191 gzip. CSS stays 33,382 raw/7,173 gzip/6,218 Brotli in every route. The experiment creates eight route feature chunks plus two shared async dependency chunks; total JS **increases** to 624,792 raw, 171,367 gzip and 133,662 Brotli, including deferred features. Total JS+CSS is 658,174 raw/178,540 gzip/139,880 Brotli. These are chunk graph estimates verified by emitted byte lengths, not measured network traces.

Typecheck, 13/13 unit tests, full build/122 prerenders and SEO validation pass. The existing tests do not exercise navigation races or runtime UI. System Chromium wrapper cannot launch because its executable is missing; no Playwright-installed engines exist, so browser and Lighthouse results are not verified. This is a useful attribution experiment, not a certified deployable portfolio change.

## Final framework-candidate comparison

Draft PRs #115 (cascade-safe adjacent generated-media wrapper compaction) and #116 (compiler helper import specialization plus direct static primitive emission) were applied as a local overlay of their built distributions against the original nine-artifact consumer. The post-correction compiler artifact SHA-256 for `dist/generate.js` was `39ffaacbc9a04d32c01f9478534749bc1e3cfd1a8b43a0afff5c5b8042599c82` (PR #116 commit `3fda9e8cb218931f54e63d0f55d587dbc9940d4d`). This is a candidate build, not a release-certified version.

| Variant | Initial JS raw | JS gzip | JS Brotli | CSS raw | CSS gzip | Combined initial gzip | Combined total gzip |
|---|---:|---:|---:|---:|---:|---:|---:|
| Pinned beta, unchanged app | 620690 | 164326 | 122493 | 33382 | 7173 | 171499 | 171499 |
| Candidate, unchanged app | 600174 | 161132 | 120041 | 33382 | 7173 | 168305 | 168305 |
| Candidate, scratch lazy Home | 465216 | 128102 | 98487 | 33382 | 7173 | 135275 | 175929 |
| User target | 150000 | 50000 | — | 15000 | 5000 | 55000 | — |

The unchanged app saves 20,516 raw JS bytes (3.31%) and 3,194 gzip bytes (1.94%). The combined lazy experiment saves 155,474 raw JS bytes (25.05%) and 36,224 gzip bytes (22.04%) relative to baseline. The CSS stays identical. Candidate lazy total JS is 604,619 raw/168,756 gzip/131,685 Brotli; deferral is not elimination. Non-home route closure metrics are in the associated JSON. All three variants passed app typecheck, 13 unit tests, build and SEO checks. A real browser and Lighthouse were unavailable, so navigation, leak, hydration and runtime browser certification are still required. The final local framework suite reported 224 passes and one failure from an unusable Chromium installation; no gate was disabled.

The generated style compaction test on 101 utility tokens reduces 20,758 raw bytes to 17,855, gzip 1,870 to 1,823, Brotli 1,539 to 1,426; it did not affect portfolio CSS.

### Reproduce the measurement

1. Check out the pinned framework and app revisions above in separate disposable worktrees. Install with the existing frozen lockfiles, using the pnpm major required by the framework. Build framework packages and the unchanged app; run its typecheck, unit tests, SEO validation.
2. From any working directory, run `node /path/to/portfolio-attribution.mjs /path/to/portfolio /path/to/report.json`. The script resolves Vite and the source-map codec from the pinned app (the codec path is specific to its pnpm lock).
3. Run `node /path/to/portfolio-variant-metrics.mjs /path/to/report.json` to compute the initial/route-closure and total byte sums. The scenario labels are tailored to this portfolio. Compare JS SHA-256 with actual built assets.
4. Build PRs #115 and #116 together in an isolated framework checkout. Copy the built compiler and styles distributions into disposable copies of the installed app's matching beta packages, or pack equivalent local artifacts and use a temporary lockfile. Re-run the app checks and measurement without changing tracked app sources.
5. In a *separate* disposable app checkout, apply `portfolio-lazy-fixture.patch` (strip the leading directory from its paths, e.g. `patch -p1`), and repeat with the same candidate framework. No portfolio repository push or deployment.

### Implementation plan and remaining certification

| Phase | Progress | Next dependency / action |
|---|---|---|
| 1 attribution | Baseline, exact asset and estimated module attribution recorded | Extend to browser traces |
| 2 compiler | PR #116: selectively emit helpers and static primitive setters; AST source-range regression fixed and consumer rebuilt | Certify browser and frozen output changes; evaluate repeated static SVG/template specialization separately |
| 3 runtime | Audited retained modules; no runtime ABI change | Profiling and leak/reactive performance before further changes |
| 4 Vite | PR #117: opt-in final bundle report, static/async closures, optional budgets | Expand runtime/SSR-aware route manifests and workers/external coverage |
| 5 styles | PR #115: conservative adjacent media compaction | Route CSS ownership/cascade ordering contract, app CSS partition and dynamic-class coverage |
| 6 router | Existing explicit lazy route support; scratch consumer experiment | Browser cancellation, deep-link/404, focus, RTL and loading/error verification; isolate data/SEO dependencies |
| 7 SSR/hydration | Existing SSR/hydration contracts audited; app does not hydrate real SSR | Measure controlled runtime hydration and integrate app only with separate authorization |
| 8 configuration | Explicit report options and budget controls, not a full global optimization schema | Design compiler/Vite options using versioned contracts; default behavior remains safe |
| 9 CLI | PR #117: analyze routes/css, validate budgets | Module estimates and route report limitations explicitly documented |
| 10 portfolio | Three required comparisons complete | Separate app-specific architectural PR only on authorization; all target limits still unmet |
| 11 certification | Unit/consumer builds; incomplete browser and performance gates | Run existing CI unchanged; resolve dependency vulnerability and review intentional output hash deltas without weakening test coverage |
| 12 CI | PR #117: six feature-bundle fixture gates, optional feature absence, async closure and report artifacts | Verify full CI, network-triggered lazy load and browser evidence; preserve existing thresholds |

Suggested order: clear dependency advisory and compiler certification first; land independent CSS/report work only when gates pass; advance static template compiler specialization and app-independent runtime profiling; design route CSS/metadata splitting and optional framework configuration; rerun full browser, SSR/hydration, memory, reproducibility, security, benchmark and Lighthouse suites. The portfolio target remains a combined framework/application goal; these draft changes do not meet it. Do not merge failing PRs, publish npm packages, or write to production portfolio.

The security audit surfaced the pre-existing Vite 6.4.5 advisory [GHSA-p4f5-76q4-ffq7](https://github.com/advisories/GHSA-p4f5-76q4-ffq7); this must be resolved and independently re-certified before release.

## Phase 2 — completed implementation slices and refreshed evidence (2026-12-18)

The follow-up implementation extends the prior candidate, with separate reviewable branches. All measurements below are local candidate evidence, not release certification.

| Workstream | PR | Implemented and locally tested |
|---|---|---|
| CSS | #115 | Standalone entry CSS ownership and conservative complete-runtime-class-coverage extraction; no automatic SPA cascade reordering |
| Compiler | #116 | Repeated static DOM/SVG leaf factories, safe bounded primitive folding; actual browser evidence and exact reviewed B8 compiler hash pairs |
| Vite/CLI | #117 | Explicit route dependency closure, typed opt-in production configuration, shared route assets, duplicate installation roots, chunk budgets, validated schema v2 |
| Security | #119 | Vite 6.4.6 upgrade, stale native dependency index correction; all 15 workflow runs passed at the reviewed head |
| Router | #120 | Explicit module-only, intent-triggered prefetch, correct ancestor layout retention, stale and failed navigation cleanup |
| Runtime | #121 | Lazy cold signal allocation, non-allocating inherited context lookup, owner binding cleanup fix |
| SSR | #122 | Opt-in manual, idle, visibility, interaction prewarm, current-route/owner cancellation and safe owned-boundary adoption; CSP-compliant native acceptance polling |

### Updated consumer measurements

| Variant | JS raw bytes | JS gzip | JS Brotli | CSS raw | CSS gzip | Combined initial gzip |
|---|---:|---:|---:|---:|---:|---:|
| Original pinned beta | 620690 | 164326 | 122493 | 33382 | 7173 | 171499 |
| Phase 2 framework only | 598520 | 160976 | 120169 | 33382 | 7173 | 168149 |
| Phase 2 framework + scratch lazy home | 463564 | 127961 | 98447 | 33382 | 7173 | 135134 |

Compared to original, unchanged-app JavaScript saves 22,170 raw bytes (3.57%) and 3,350 gzip bytes (2.04%). The combined experiment saves 157,126 raw JS bytes (25.32%) and 36,365 combined gzip bytes (21.20%). Total lazy emitted JS is 602,967 raw / 168,604 gzip / 131,630 Brotli; total combined gzip is 175,777 B. CSS is unchanged because it is app-owned. This is deferral, not total-byte elimination. Both consumer scenarios passed typecheck, 13 application tests, full build and 122 prerendered-route SEO validation; no production portfolio changes. The target 150 kB initial JS and 55 kB combined gzip remains unmet.

Reproduce the earlier procedure with the final compiler, styles, core, dom and signals distribution overlays; exact JS artifact SHA-256 values are in `phase2-artifact-sha256.json`. The consumer retains the pinned Vite 6.4.5 lock for comparison rather than claiming its application has received the separate security upgrade. Local source-map estimates and route metrics are included alongside earlier baselines.

### Measured targeted fixtures

- Compiler: 30 repeated SVG paths 891→590 B gzip; pinned portfolio FigmaIllustrations isolated output 7454→7319 B gzip. Fixture-specific, not additive application savings.
- Runtime: alternating local Node retained-heap measurements: 250k cold signals −70.37%; 150k inherited context scopes −56.93%. Runtime code changes slightly increase independent minified gzip output; not a network benchmark.
- Standalone CSS: 97-token generated fixture 1800 B gzip combined vs 1546 B for catalog and 1332 B for product. Separate document stylesheets only, not incremental SPA output.
- Original six feature-bundle gzip gates passed unchanged: static 3019 B, reactive 4945 B, forms 10232 B, store 5615 B, motion 3768 B, router 9862 B shell + 242 B lazy module. Explicit router route report equals independent emitted closure; the shell 10000 B and total 10300 B limits remain enforced.
- Existing H4 compiler-backed clean hydration reference emitted 33336 raw / 11584 gzip / 10339 Brotli client bytes, with compact-v3 flat capability and 100/1000/10000 row prerender cases. This H4 script uses gzip level 9; other bundle measurements use zlib defaults. New optional deferred-flat SSR fixture exceeds 12 KiB gzip and is not the eager reference.
- Local package checks: compiler 119 tests, runtime 229, router 38, styles 30, Vite 55, CLI 38 passed plus one existing opt-in skip, SSR 116 with final targeted ownership/scheduling rerun 24 tests; suites overlap and should not be summed as unique tests. Site validation: 35 pages, 103 fenced examples.

### Certification and scope

The repository's existing gates remain in force. The B8 compiler comparison now requires exact pinned reviewed fixture/old/new hash pairs for intentional codegen deltas and continues checking deterministic outputs, CSS/HTML/manifest and native behavioral evidence. Arbitrary hash changes fail. Security correction had 15/15 workflow passes; independent branches based on old main still have the old dependency. Final integration testing is required before merging; native browser CSP and release intent corrections were made in subsequent commits.

Not implemented as unsafe automatic transformations: global utility CSS splitting inside one SPA without a cascade contract, arbitrary critical CSS pruning, automatic dynamic import rewriting, speculative route data loading, generic SSR of arbitrary TSX, event replay, automatic island discovery, or opaque whole-network/Lighthouse guarantees. These require explicit application or protocol design, not flags that silently change behavior. The portfolio content/SEO graph remains the primary outstanding size driver; separate authorization is required to change its production repository. No publication or merge is authorized by this report.
