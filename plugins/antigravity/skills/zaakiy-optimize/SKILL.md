---
name: zaakiy-optimize
description: Optimize generated ZaakiyJS applications for runtime performance, CSS size, startup, memory and compiler output.
license: MIT
---

# Performance intelligence

Establish baseline before changing code: same production mode, fixture, browser and device. Measure compressed JS/CSS, LCP, INP, CLS, startup, DOM mutations and memory as appropriate. Record runs, sample sizes, p50/p95 and limitations. Inspect actual compiler diagnostics, build output and public APIs. Prefer static hoisting, scoped signal dependencies, stable keyed regions, CSS extraction, image sizes, lazy feature boundaries and removal of redundant work. Never change semantics or weaken tests for speed. Avoid browser AI, runtime JSX interpreters, unnecessary reactive effects and global patches. Use performance_budget MCP for explicit reported measurements; it compares inputs to targets, it does not measure a browser. Confirm with real build and browser tests. Preserve accessibility, security and reproducibility; report before/after evidence, not just estimates.
