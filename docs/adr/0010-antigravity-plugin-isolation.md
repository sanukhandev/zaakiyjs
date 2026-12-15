# ADR: Standalone Antigravity design plugin

Status: Proposed for review.

The npm distribution @zaakiyjs/antigravity lives in plugins/antigravity, outside pnpm workspace discovery and framework lint, typecheck, test, build, release and benchmark inventories. It uses a separate package version and explicit npm release procedure. Existing framework workflows and gates remain unchanged; repository-wide workflows may still run on a plugin PR but do not certify the plugin. The plugin is Node-only, no browser dependencies, no automatic install scripts, no remote services, and its MCP exposes deterministic advisory functions rather than executing arbitrary commands. Existing builder skill is bundled as a pinned snapshot; other skills are original. Native CLI and packed-consumer checks are required separately before first publication.
