# ZaakiyJS Design Intelligence

One npm package for Google Antigravity with six skills and six local deterministic MCP tools. Requires Node 22+ and the installed, signed-in Antigravity CLI (agy). No browser runtime dependency, credentials, network calls or install lifecycle scripts in this plugin.

After registry publication:

```sh
npx @zaakiyjs/antigravity@0.1.0 install
```

Or `npm install -D @zaakiyjs/antigravity` followed by `npx zaakiy-antigravity install`. The explicit installer invokes the native agy plugin install command for the package directory. No automatic global changes on npm install. Use `npx zaakiy-antigravity validate` for Antigravity validation or `npx zaakiy-antigravity path` to locate the plugin. Uninstall using Antigravity's installed plugins UI/CLI. Restart or reload Antigravity if required. If you installed the earlier development build, reinstall the updated plugin using the same plugin ID `zaakiy-design-intelligence`; if Antigravity retains the old `design-tools` server, uninstall that development plugin through Antigravity first, then reinstall. The new server key is `tools`, so all six namespaced tool names fit the 64-character limit.

## Skills

| Skill | Purpose |
| --- | --- |
| /zaakiyjs-builder | Existing framework-aware builder with pinned reference and inspector |
| /zaakiy-design | Design systems, layout, component states |
| /zaakiy-motion | Native CSS and ZaakiyJS motion |
| /zaakiy-optimize | Evidence-based performance optimization |
| /zaakiy-accessibility | WCAG-oriented review and interactions |
| /zaakiy-review | Visual and implementation review |

MCP provides contrast, generate_design_system, recommend_motion, performance_budget, review_checklist and get_component_catalog. These tools compute or return advisory information only; no shell execution, filesystem scanning, network or source mutation in the MCP server. The agent can use its own authorized project tools to build and test. Compiler execution, automated browser/axe audits and benchmark execution are not MCP features of this release. The catalog is a pinned source snapshot; inspect current declarations. Skills are original ZaakiyJS content inspired by common design and motion principles, not copies of UI/UX Pro Max or Framer Motion skills; no affiliation or third-party runtime is implied.

## Independent release

From this directory run `npm run build`, `npm test`, `npm run pack:check`, and `agy plugin validate --strict .`. Pack using `npm pack` and smoke-test the extracted tarball and installer in a clean environment. For initial npm release, an authorized scope owner must authenticate, verify package name ownership and stage the exact tested tarball with npm 11.15+ (`npm stage publish <tarball> --access public --tag latest`), then approve it with npm's staged publishing UI/2FA. Verify with `npm view @zaakiyjs/antigravity@0.1.0 version`. Configure the package-specific trusted publisher for later releases; do not use framework bulk release automation. This directory intentionally sits outside pnpm runtime workspaces, benchmark inventories and framework lint/build/test certification. Package-specific checks remain required before publishing.

The separate **Antigravity Plugin Release** workflow is manually dispatched in pack mode and uploads the exact tested tarball and SHA256SUMS. It is not a PR or runtime CI gate. Native `agy plugin validate --strict` and a real Antigravity install must still be done before first publication. After the package exists and its own npm trusted publisher is configured for `antigravity-release.yml` / `npm-production` with stage permission, stage mode can submit the tested archive for approval. The initial release still requires an authenticated npm scope owner.

MIT © 2026 Sanu Khan.
