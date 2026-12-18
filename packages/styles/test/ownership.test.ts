import { describe, expect, it } from "vitest";
import postcss from "postcss";
import {
  analyzeStyleOwnership, compileStandaloneEntryStyles, compileStyles,
  extractStyleTokens, type StyleOwnershipRequest
} from "../src/index.js";

const tokens = [
  { token: "flex p-4", file: "layout.tsx", offset: 0 },
  { token: "sm:p-4 dark:bg-primary disabled:opacity-50", file: "home.tsx", offset: 0 },
  { token: "md:grid-cols-2 focus-visible:outline select-none", file: "work.tsx", offset: 0 },
  { token: "lg:p-4 animate-fade-in", file: "lazy.tsx", offset: 0 },
  { token: "dark:bg-primary transition", file: "untracked.tsx", offset: 0 }
];
const config = {
  brand: { appearance: { dark: { colors: { primary: "#111" } } } },
  safelist: ["hidden", "md:grid-cols-2"],
  targets: { safari: 14 }
};
const input: StyleOwnershipRequest = {
  tokens, config, minify: true,
  entries: [
    { name: "work", files: ["layout.tsx", "work.tsx", "lazy.tsx"] },
    { name: "home", files: ["home.tsx", "layout.tsx"] }
  ]
};

describe("standalone document utility ownership", () => {
  it("attributes static utility ownership deterministically and globally retains unassigned, shared safelisted and animation tokens", () => {
    const result = analyzeStyleOwnership(input);
    expect(result.schemaVersion).toBe(1);
    expect(result.candidatesAreStandaloneOnly).toBe(true);
    expect(result.globalTokens).toEqual(["animate-fade-in", "dark:bg-primary", "hidden", "md:grid-cols-2", "transition"]);
    expect(result.unassignedTokens).toEqual(["dark:bg-primary", "transition"]);
    expect(result.unresolvedDynamicFiles).toEqual([]);
    expect(result.entries.map(entry => entry.name)).toEqual(["home", "work"]);
    const home = result.entries[0]!;
    expect(home.exclusiveTokens).toEqual(["disabled:opacity-50", "sm:p-4"]);
    expect(home.sharedTokens).toEqual(["animate-fade-in", "dark:bg-primary", "flex", "hidden", "md:grid-cols-2", "p-4", "transition"]);
    expect(home.retainedTokens).not.toContain("focus-visible:outline");
    expect(home.retainedTokens).not.toContain("lg:p-4");
    expect(result.entries[1]!.retainedTokens).toContain("lg:p-4");
    expect(home.candidateRawBytes).toBeLessThan(result.generatedBytes);
    expect(home.estimatedReductionBytes).toBe(result.generatedBytes - home.candidateRawBytes);
    const reversed = analyzeStyleOwnership({
      ...input, entries: [...input.entries].reverse().map(entry => ({ ...entry, files: [...entry.files].reverse() })),
      tokens: [...tokens].reverse()
    });
    expect(reversed).toEqual(result);
  });

  it("emits brand-complete, valid, independently compiled CSS and preserves ordering within retained rules", () => {
    const output = compileStandaloneEntryStyles({ ...input, runtimeClassCoverage: "complete" });
    const full = compileStyles(input);
    const home = output.entries[0]!.styles;
    const work = output.entries[1]!.styles;
    expect(home.css).toContain("--z-color-primary");
    expect(home.css).toContain("disabled:opacity-50".replace(":", "\\:"));
    expect(home.css).not.toContain("focus-visible");
    expect(work.css).toContain("focus-visible\\:outline:focus"); // legacy fallback preserved
    expect(work.css).toContain("-webkit-user-select:none;user-select:none");
    expect(work.css).toContain("@keyframes z-fade-in");
    expect(home.css).toContain("@keyframes z-fade-in");
    expect(home.css).toContain("@media (prefers-reduced-motion:reduce)");
    expect(work.css).not.toContain(".sm\\:p-4{");
    expect(home.css).toContain(".hidden{display:none}");
    expect(work.css).toContain(".hidden{display:none}");
    const summarize = (css: string): string[] => {
      const rows: string[] = [];
      postcss.parse(css).walkRules(rule => { rows.push(rule.selector + "{" + rule.nodes.map(n => n.toString()).join(";") + "}"); });
      return rows;
    };
    for (const styles of [home, work]) {
      const ordered = summarize(styles.css);
      expect(summarize(full.css).filter(rule => ordered.includes(rule))).toEqual(ordered);
      expect(styles.metrics?.generatedBytes).toBe(new TextEncoder().encode(styles.css).length);
    }
    expect(output.report.entries[0]!.candidateRawBytes).toBe(home.metrics?.generatedBytes);
    expect(home.tokenIds["flex"]).toBe(work.tokenIds["flex"]);
  });

  it("never prunes the generated stylesheet when runtime class sites remain unresolved", () => {
    const extracted = extractStyleTokens("<div class={choice} />", "dynamic.tsx");
    expect(extracted.diagnostics[0]?.code).toBe("ZSTY_DYNAMIC_CLASS");
    for (const dynamic of [
      { ...input, dynamicClassFiles: extracted.diagnostics.map(d => d.file ?? "<unknown>") },
      { ...input, tokens: [...input.tokens, { token: "bg-[dynamic]", file: "dynamic.tsx", offset: 0 }] }
    ]) {
      const output = compileStandaloneEntryStyles({ ...dynamic, runtimeClassCoverage: "complete" });
      expect(output.report.unresolvedDynamicFiles).toEqual(["dynamic.tsx"]);
      expect(output.report.diagnostics.map(d => d.code)).toContain("ZSTY_ENTRY_DYNAMIC_FALLBACK");
      for (const { styles } of output.entries) expect(styles.css).toEqual(compileStyles(dynamic).css);
      expect(output.report.entries.every(entry => entry.estimatedReductionBytes === 0)).toBe(true);
    }
  });

  it("declines ownership for untracked files, requires explicit document coverage, and rejects duplicate names", () => {
    const unknown = analyzeStyleOwnership({ ...input, entries: [{ name: "untracked", files: [] }] });
    expect(unknown.entries[0]?.estimatedReductionBytes).toBe(0);
    expect(unknown.unassignedTokens).toContain("focus-visible:outline");
    expect(() => compileStandaloneEntryStyles({ ...input, runtimeClassCoverage: undefined } as never))
      .toThrow(/explicit complete runtime class coverage/u);
    expect(() => analyzeStyleOwnership({ ...input, entries: [input.entries[0]!, input.entries[0]!] }))
      .toThrow(/duplicate style entry name/iu);
    expect(() => analyzeStyleOwnership({ ...input, entries: [{ name: "invalid", files: [""] }] }))
      .toThrow(/non-empty strings/u);
  });

  it("keeps invalid configuration errors and does not invent a stylesheet", () => {
    const invalid = compileStandaloneEntryStyles({
      ...input, runtimeClassCoverage: "complete", config: { brand: { colors: { primary: "url(https://bad.test)" } } }
    });
    expect(invalid.report.diagnostics.some(d => d.severity === "error")).toBe(true);
    expect(invalid.entries.every(entry => entry.styles.css === "")).toBe(true);
  });
});
