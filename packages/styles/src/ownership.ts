import { compileStyles } from "./compiler.js";
import type { ExtractedStyleToken, StyleCompilerRequest, StyleCompilerResult, StyleDiagnostic } from "./types.js";

/** A caller-supplied transitive document/module closure, not inferred routes. */
export interface StyleEntryClosure {
  readonly name: string;
  readonly files: readonly string[];
}
export interface StyleOwnershipRequest extends StyleCompilerRequest {
  readonly entries: readonly StyleEntryClosure[];
  /** Files with unresolved dynamic classes. A single unresolved site blocks all pruning. */
  readonly dynamicClassFiles?: readonly string[];
}
export interface StyleEntryOwnership {
  readonly name: string;
  readonly files: readonly string[];
  /** Universally retained and multi-entry tokens from the static inventory. */
  readonly sharedTokens: readonly string[];
  /** Static ownership only; does not imply the token can safely be removed. */
  readonly exclusiveTokens: readonly string[];
  readonly retainedTokens: readonly string[];
  readonly candidateRawBytes: number;
  readonly estimatedReductionBytes: number;
}
export interface StyleOwnershipReport {
  readonly schemaVersion: 1;
  /** Generated utility stylesheet only; excludes authored and compiler-injected CSS. */
  readonly generatedBytes: number;
  readonly globalTokens: readonly string[];
  readonly unassignedTokens: readonly string[];
  readonly unresolvedDynamicFiles: readonly string[];
  /** True even when the candidate's byte estimate is smaller: never split a cascading SPA stylesheet here. */
  readonly candidatesAreStandaloneOnly: true;
  readonly entries: readonly StyleEntryOwnership[];
  readonly diagnostics: readonly StyleDiagnostic[];
}
export interface StandaloneEntryStylesRequest extends StyleOwnershipRequest {
  /**
   * Explicit caller attestation: each closure includes layouts and all lazy
   * descendants used by that independent document; every runtime utility choice
   * is extracted or safelisted. Must not be used to produce incremental SPA CSS.
   */
  readonly runtimeClassCoverage: "complete";
}
export interface StandaloneEntryStylesResult {
  readonly report: StyleOwnershipReport;
  readonly entries: readonly { readonly name: string; readonly styles: StyleCompilerResult }[];
}

const sort = (values: Iterable<string>): string[] => [...new Set(values)].sort();
const bytes = (css: string): number => new TextEncoder().encode(css).length;

function requireNames(values: readonly string[], label: string): void {
  if (!Array.isArray(values)) throw new TypeError(label + " must be an array");
  for (const value of values) {
    if (typeof value !== "string" || value.trim().length === 0 || /[\r\n\0]/u.test(value)) {
      throw new TypeError(label + " must contain non-empty strings without newlines or NUL");
    }
  }
}

function splitTokens(tokens: readonly ExtractedStyleToken[]): ExtractedStyleToken[] {
  return tokens.flatMap(source => [...source.token.matchAll(/\S+/gu)].map(match =>
    ({ ...source, token: match[0], offset: source.offset + match.index })));
}

function plan(request: StyleOwnershipRequest): StandaloneEntryStylesResult {
  if (!Array.isArray(request.entries)) throw new TypeError("Style entries must be an array");
  const names = new Set<string>();
  const byFile = new Map<string, Set<string>>();
  const entries = request.entries.map(entry => {
    requireNames([entry.name], "Style entry names");
    requireNames(entry.files, "Style entry files");
    if (names.has(entry.name)) throw new TypeError("Duplicate style entry name: " + entry.name);
    names.add(entry.name);
    const files = sort(entry.files);
    for (const file of files) {
      const uses = byFile.get(file) ?? new Set<string>();
      uses.add(entry.name);
      byFile.set(file, uses);
    }
    return { name: entry.name, files };
  }).sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  requireNames(request.dynamicClassFiles ?? [], "Unresolved dynamic class files");

  const whole = compileStyles(request);
  const generatedBytes = bytes(whole.css);
  const emittedTokens = sort(Object.keys(whole.tokenIds));
  const emitted = new Set(emittedTokens);
  const sources = splitTokens(request.tokens);
  const perToken = new Map<string, Set<string>>();
  const global = new Set<string>();
  const unassigned = new Set<string>();

  // Preserve the safelist even when the same token is also extracted from one
  // entry. Keyframes have a global name and can be referenced by authored CSS;
  // retaining every triggering token preserves their availability.
  for (const item of request.config.safelist ?? []) {
    for (const token of item.match(/\S+/gu) ?? []) if (emitted.has(token)) global.add(token);
  }
  for (const token of emittedTokens) if (token.endsWith("animate-fade-in")) global.add(token);

  for (const item of sources) {
    if (!emitted.has(item.token)) continue; // Unknown utility diagnostics remain in the full result.
    const users = byFile.get(item.file);
    if (!users) {
      unassigned.add(item.token);
      global.add(item.token);
      continue;
    }
    const tokenUsers = perToken.get(item.token) ?? new Set<string>();
    for (const entry of users) tokenUsers.add(entry);
    perToken.set(item.token, tokenUsers);
  }
  const unresolvedDynamicFiles = sort([
    ...(request.dynamicClassFiles ?? []),
    ...whole.diagnostics.filter(diagnostic => diagnostic.code === "ZSTY_DYNAMIC_CLASS")
      .map(diagnostic => diagnostic.file ?? "<unknown>")
  ]);
  const blocked = unresolvedDynamicFiles.length > 0 ||
    whole.diagnostics.some(diagnostic => diagnostic.severity === "error");
  const diagnostics: StyleDiagnostic[] = [...whole.diagnostics];
  if (unresolvedDynamicFiles.length > 0) {
    diagnostics.push({
      code: "ZSTY_ENTRY_DYNAMIC_FALLBACK",
      severity: "warning",
      message: "Unresolved dynamic classes prevent standalone stylesheet pruning; full generated CSS retained."
    });
  }

  const reports: StyleEntryOwnership[] = [];
  const outputs: StandaloneEntryStylesResult["entries"][number][] = [];
  for (const entry of entries) {
    const sharedTokens = emittedTokens.filter(token =>
      global.has(token) || ((perToken.get(token)?.has(entry.name) ?? false) &&
        (perToken.get(token)?.size ?? 0) > 1));
    const exclusiveTokens = emittedTokens.filter(token =>
      !global.has(token) && perToken.get(token)?.size === 1 && perToken.get(token)?.has(entry.name));
    const retainedTokens = blocked ? emittedTokens : sort([...sharedTokens, ...exclusiveTokens]);
    const retained = new Set(retainedTokens);
    const styles = retainedTokens.length === emittedTokens.length || blocked
      ? whole
      : compileStyles({
        config: request.config,
        minify: request.minify,
        tokens: sources.filter(item => retained.has(item.token))
      });
    const candidateRawBytes = bytes(styles.css);
    reports.push({
      ...entry, sharedTokens, exclusiveTokens, retainedTokens, candidateRawBytes,
      estimatedReductionBytes: generatedBytes - candidateRawBytes
    });
    outputs.push({ name: entry.name, styles });
  }
  return {
    report: {
      schemaVersion: 1, generatedBytes, globalTokens: sort(global), unassignedTokens: sort(unassigned),
      unresolvedDynamicFiles, candidatesAreStandaloneOnly: true, entries: reports, diagnostics
    },
    entries: outputs
  };
}

/**
 * Diagnostic-only standalone-document stylesheet size/ownership analysis.
 * Never removes or moves any CSS in the currently emitted build. File IDs use
 * exact equality; callers must normalize paths and supply the full closure.
 */
export function analyzeStyleOwnership(request: StyleOwnershipRequest): StyleOwnershipReport {
  return plan(request).report;
}

/**
 * Produce independent, brand-complete stylesheets for explicit standalone
 * document entries with complete class coverage. Each result preserves the
 * compiler's global ordering within the retained set. Never layer these
 * stylesheets incrementally in one document; CSS cascade order could change.
 */
export function compileStandaloneEntryStyles(request: StandaloneEntryStylesRequest): StandaloneEntryStylesResult {
  if (request.runtimeClassCoverage !== "complete") {
    throw new TypeError("Standalone entry styles require explicit complete runtime class coverage");
  }
  return plan(request);
}
