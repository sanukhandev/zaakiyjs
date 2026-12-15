---
name: zaakiy-design
description: Design and implement high-quality responsive interfaces, design systems, landing pages, dashboards and native ZaakiyJS UI.
license: MIT
---

# Design intelligence

Inspect requirements, current brand tokens, target audiences, content hierarchy and actual installed components before implementation. Preserve the product identity; do not impose a generic AI aesthetic. Use the design-system MCP tool for an initial semantic token set; verify actual CSS syntax and component props against installed declarations. Read references/patterns.md for patterns.

Choose one coherent visual direction; articulate hierarchy, primary action, navigation, typography scale, semantic colors, spacing and responsive layout. Prefer native semantic HTML and existing @zaakiyjs/ui and @zaakiyjs/styles APIs. Use CSS grid/flex, fluid widths and content-driven breakpoints. Build loading, empty, error, success, disabled and focus states. Use genuine content and stable component keys. Do not require React, Tailwind or external fonts. Validate contrast with the contrast tool and check screenshots at narrow, tablet and desktop viewports; test zoom, keyboard and long text. Use zaakiy-motion and zaakiy-accessibility when relevant. Never claim a visual review from an unrendered screenshot or a passing checklist alone.
