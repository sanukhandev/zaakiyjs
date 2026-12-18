import { gzipSync, brotliCompressSync } from "node:zlib";
import type { Plugin, Rollup } from "vite";
import { portableSourceFile } from "./asset-paths.js";

export interface ByteTotals {
  readonly rawBytes: number;
  readonly gzipBytes: number;
  readonly brotliBytes: number;
}

/** All configured limits are non-negative safe integer bytes, not kB strings. */
export interface BundleBudgets {
  readonly initialJS?: number;
  readonly initialJSGzip?: number;
  readonly initialCSS?: number;
  readonly initialCSSGzip?: number;
  readonly totalJS?: number;
  readonly totalJSGzip?: number;
  readonly totalCSS?: number;
  readonly totalCSSGzip?: number;
}

export interface ZaakiyBundleReportOptions {
  readonly budgets?: BundleBudgets;
  /** Fail the build on exceeded budgets (default: true). */
  readonly failOnViolation?: boolean;
  /** Additional local stylesheet assets linked globally outside the Vite import graph. */
  readonly globalCssFiles?: readonly string[];
}

export interface BundleModuleAttribution {
  /** Project-relative source path, package path, or redacted module identifier. */
  readonly id: string;
  /** Rollup original module string length (UTF-16 code units). */
  readonly originalLength: number;
  /** Rollup rendered module string length before final chunk minification. */
  readonly renderedLength: number;
}

export interface BundleAsset extends ByteTotals {
  readonly fileName: string;
  readonly kind: "js" | "css";
  readonly modules?: readonly BundleModuleAttribution[];
  readonly imports?: readonly string[];
  readonly dynamicImports?: readonly string[];
  readonly css?: readonly string[];
}

export interface BundlePayload {
  readonly files: readonly string[];
  readonly js: ByteTotals;
  readonly css: ByteTotals;
}

export interface BundleEntry {
  readonly fileName: string;
  readonly sourceFile?: string;
  readonly initial: BundlePayload;
  /** Union of dynamically reachable assets, excluding the initial payload. */
  readonly async: BundlePayload;
  /** External or otherwise unmeasured dependencies in the initial static graph. */
  readonly unmeasuredStaticImports: readonly string[];
  /** External or otherwise unmeasured imports in the full reachable graph. */
  readonly unmeasuredImports: readonly string[];
}

export interface BundleViolation {
  readonly scope: "entry" | "total";
  readonly entry?: string;
  readonly budget: keyof BundleBudgets;
  readonly limitBytes: number;
  readonly actualBytes: number;
}

export interface ZaakiyBundleReport {
  readonly schemaVersion: 1;
  readonly assets: readonly BundleAsset[];
  readonly entries: readonly BundleEntry[];
  readonly totals: { readonly js: ByteTotals; readonly css: ByteTotals };
  readonly budgets: BundleBudgets;
  readonly violations: readonly BundleViolation[];
  readonly limitations: readonly string[];
}

const REPORT_FILE = "zaakiy-bundle-report.json";
const GLOBAL_ZAAKIY_CSS = "assets/zaakiy-styles.css";
const budgetKeys = ["initialJS", "initialJSGzip", "initialCSS", "initialCSSGzip", "totalJS", "totalJSGzip", "totalCSS", "totalCSSGzip"] as const;
const sorted = (values: Iterable<string>): string[] => [...new Set(values)].sort();
const zero = () => ({ rawBytes: 0, gzipBytes: 0, brotliBytes: 0 });

function safeCssFileName(fileName: string): boolean {
  return /^(?:[A-Za-z0-9_.-]+\/)*[A-Za-z0-9_.-]+\.css$/.test(fileName) &&
    !fileName.split("/").some(part => part === "." || part === "..");
}

function validateOptions(options: ZaakiyBundleReportOptions): BundleBudgets {
  if (options.failOnViolation !== undefined && typeof options.failOnViolation !== "boolean") {
    throw new Error("ZV5001: failOnViolation must be a boolean.");
  }
  if (options.globalCssFiles !== undefined && (!Array.isArray(options.globalCssFiles) ||
      options.globalCssFiles.some(file => typeof file !== "string" || !safeCssFileName(file)))) {
    throw new Error("ZV5001: globalCssFiles must contain relative CSS asset paths without traversal.");
  }
  if (options.budgets === undefined) return {};
  if (!options.budgets || typeof options.budgets !== "object" || Array.isArray(options.budgets)) {
    throw new Error("ZV5001: budgets must be an object.");
  }
  for (const [key, value] of Object.entries(options.budgets)) {
    if (!(budgetKeys as readonly string[]).includes(key) || typeof value !== "number" ||
        !Number.isSafeInteger(value) || value < 0) {
      throw new Error("ZV5001: Bundle budgets must be known non-negative integer byte limits, got " + key + ".");
    }
  }
  // Fixed serialization order and snapshot; consumers cannot mutate the active configuration.
  const result: Partial<Record<keyof BundleBudgets, number>> = {};
  for (const key of budgetKeys) {
    const value = options.budgets[key];
    if (value !== undefined) result[key] = value;
  }
  return result;
}

function measure(source: string | Uint8Array): ByteTotals {
  const bytes = typeof source === "string" ? new TextEncoder().encode(source) : source;
  return { rawBytes: bytes.byteLength, gzipBytes: gzipSync(bytes).byteLength, brotliBytes: brotliCompressSync(bytes).byteLength };
}

/** Redact opaque IDs, external host paths and all query/hash fragments. */
function moduleId(id: string, root: string): string {
  if (id.includes("\0")) return "[virtual]";
  const clean = (id.split(/[?#]/, 1)[0] ?? "").replaceAll("\\", "/");
  // Use the last real node_modules path component (not the machine-specific pnpm store path).
  const packageIndex = clean.lastIndexOf("/node_modules/");
  if (packageIndex >= 0) {
    const relative = clean.slice(packageIndex + "/node_modules/".length);
    if (relative && !relative.startsWith(".pnpm/") && !relative.split("/").some(part => !part || part === "." || part === "..")) {
      return "node_modules/" + relative;
    }
  }
  return portableSourceFile(clean, root) ?? "[external]";
}

function safeImportId(id: string, assets: ReadonlyMap<string, BundleAsset>): string {
  if (assets.has(id)) return id;
  // Only preserve bare package specifiers and emitted-style relative filenames.
  const safe = /^(?:@?[A-Za-z0-9_-][A-Za-z0-9_.-]*)(?:\/[A-Za-z0-9_-][A-Za-z0-9_.-]*)*$/.test(id);
  return safe ? id : "[unmeasured]";
}

function compareModules(a: BundleModuleAttribution, b: BundleModuleAttribution): number {
  return (a.id < b.id ? -1 : a.id > b.id ? 1 : 0) || a.originalLength - b.originalLength || a.renderedLength - b.renderedLength;
}

function summarize(files: Iterable<string>, assets: ReadonlyMap<string, BundleAsset>): BundlePayload {
  const js = zero(), css = zero();
  const list = sorted(files);
  for (const file of list) {
    const asset = assets.get(file);
    if (!asset) continue;
    const totals = asset.kind === "js" ? js : css;
    totals.rawBytes += asset.rawBytes;
    totals.gzipBytes += asset.gzipBytes;
    totals.brotliBytes += asset.brotliBytes;
  }
  return { files: list, js, css };
}

function createReport(bundle: Rollup.OutputBundle, root: string, cssCodeSplit: boolean,
  globalCssFiles: readonly string[], budgets: BundleBudgets): ZaakiyBundleReport {
  const assets = new Map<string, BundleAsset>();
  const chunks = new Map<string, Rollup.OutputChunk>();
  // Final Vite/Rollup chunk bodies, not original module source or a second bundler pass.
  for (const item of Object.values(bundle)) {
    if (item.type === "chunk") {
      chunks.set(item.fileName, item);
      assets.set(item.fileName, { fileName: item.fileName, kind: "js", ...measure(item.code),
        modules: Object.entries(item.modules).map(([id, module]) => ({
          id: moduleId(id, root), originalLength: module.originalLength, renderedLength: module.renderedLength
        })).sort(compareModules) });
    } else if (item.fileName.endsWith(".css")) {
      assets.set(item.fileName, { fileName: item.fileName, kind: "css", ...measure(item.source) });
    }
  }
  for (const [file, chunk] of chunks) {
    const asset = assets.get(file);
    if (!asset) continue;
    assets.set(file, { ...asset,
      imports: sorted(chunk.imports.map(id => safeImportId(id, assets))),
      dynamicImports: sorted(chunk.dynamicImports.map(id => safeImportId(id, assets))),
      css: sorted([...chunk.viteMetadata?.importedCss ?? []].map(id => safeImportId(id, assets))) });
  }
  const global = new Set(globalCssFiles);
  if (assets.has(GLOBAL_ZAAKIY_CSS)) global.add(GLOBAL_ZAAKIY_CSS);
  // Vite's cssCodeSplit:false emits one combined stylesheet loaded upfront.
  if (!cssCodeSplit) for (const item of assets.values()) if (item.kind === "css") global.add(item.fileName);
  for (const file of global) {
    if (assets.get(file)?.kind !== "css") throw new Error("ZV5001: Configured global CSS asset was not emitted: " + file);
  }

  function closure(start: string, includeDynamic: boolean, unmeasured: Set<string>): Set<string> {
    const files = new Set<string>();
    const visited = new Set<string>();
    const pending = [start];
    while (pending.length) {
      const file = pending.pop();
      if (!file || visited.has(file)) continue;
      visited.add(file);
      const chunk = chunks.get(file);
      if (!chunk) {
        if (assets.has(file)) files.add(file);
        else unmeasured.add(safeImportId(file, assets));
        continue;
      }
      files.add(file);
      for (const css of chunk.viteMetadata?.importedCss ?? []) {
        if (assets.get(css)?.kind === "css") files.add(css);
        else unmeasured.add(safeImportId(css, assets));
      }
      pending.push(...chunk.imports);
      if (includeDynamic) pending.push(...chunk.dynamicImports);
    }
    return files;
  }

  const entries: BundleEntry[] = [];
  for (const name of sorted([...chunks.values()].filter(chunk => chunk.isEntry).map(chunk => chunk.fileName))) {
    const chunk = chunks.get(name)!;
    const unmeasuredStatic = new Set<string>();
    const initial = closure(name, false, unmeasuredStatic);
    for (const css of global) initial.add(css);
    const unmeasured = new Set<string>(unmeasuredStatic);
    const all = closure(name, true, unmeasured);
    const asynchronous = [...all].filter(file => !initial.has(file));
    const sourceFile = chunk.facadeModuleId && !/[?#]/.test(chunk.facadeModuleId) ? portableSourceFile(chunk.facadeModuleId, root) : undefined;
    entries.push({ fileName: name, ...(sourceFile ? { sourceFile } : {}), initial: summarize(initial, assets),
      async: summarize(asynchronous, assets), unmeasuredStaticImports: sorted(unmeasuredStatic),
      unmeasuredImports: sorted(unmeasured) });
  }
  const total = summarize(assets.keys(), assets);
  const violations: BundleViolation[] = [];
  function check(budget: keyof BundleBudgets, actualBytes: number, entry?: string): void {
    const limitBytes = budgets[budget];
    if (limitBytes !== undefined && actualBytes > limitBytes) {
      violations.push({ scope: entry ? "entry" : "total", ...(entry ? { entry } : {}), budget, limitBytes, actualBytes });
    }
  }
  if (!entries.length && budgetKeys.some(key => key.startsWith("initial") && budgets[key] !== undefined)) {
    throw new Error("ZV5001: Initial payload budgets require at least one emitted client entry chunk.");
  }
  for (const entry of entries) {
    check("initialJS", entry.initial.js.rawBytes, entry.fileName);
    check("initialJSGzip", entry.initial.js.gzipBytes, entry.fileName);
    check("initialCSS", entry.initial.css.rawBytes, entry.fileName);
    check("initialCSSGzip", entry.initial.css.gzipBytes, entry.fileName);
  }
  check("totalJS", total.js.rawBytes);
  check("totalJSGzip", total.js.gzipBytes);
  check("totalCSS", total.css.rawBytes);
  check("totalCSSGzip", total.css.gzipBytes);
  return { schemaVersion: 1, assets: sorted(assets.keys()).map(file => assets.get(file)!), entries,
    totals: { js: total.js, css: total.css }, budgets, violations, limitations: [
      "Reports emitted Rollup JS chunks and CSS assets; compression uses independent Node zlib defaults per asset, not network transfer measurements.",
      "Module lengths are Rollup UTF-16 code units before final chunk minification; not additive compressed/minified byte attribution. Opaque/host-external module IDs are redacted.",
      "Initial payload is each client entry's transitive static imports plus Vite imported CSS and declared global CSS. Async payload is the union of reachable dynamic imports excluding initial assets, not per-navigation network cost.",
      "Runtime routes, CSS-only dynamic imports without an emitted chunk, public/external assets, user-injected/preloaded assets, postbuild changes, other output formats and independently built workers may be outside the entry graph. Add emitted global CSS explicitly where needed."
    ] };
}

/** Opt-in, build-time only diagnostics. Register after zaakiyPlugin and other output plugins. */
export function zaakiyBundleReport(options: ZaakiyBundleReportOptions = {}): Plugin {
  const budgets = validateOptions(options);
  const globalCssFiles = [...options.globalCssFiles ?? []];
  const failOnViolation = options.failOnViolation !== false;
  let root = "";
  let cssCodeSplit = true;
  let ssr = false;
  return {
    name: "zaakiy:bundle-report",
    apply: "build",
    enforce: "post",
    configResolved(config) {
      root = config.root;
      cssCodeSplit = config.build.cssCodeSplit;
      ssr = Boolean(config.build.ssr);
    },
    generateBundle: {
      // Vite's CSS/post and HTML/import-analysis hooks can delete pure CSS chunks,
      // change imports, and emit additional CSS assets. Inspect after those hooks.
      order: "post",
      handler(_, bundle) {
        if (ssr || this.environment?.config.consumer === "server") return;
        if (bundle[REPORT_FILE]) this.error("ZV5001: Bundle output already contains " + REPORT_FILE);
        const report = createReport(bundle, root, cssCodeSplit, globalCssFiles, budgets);
        const initialBudgetsConfigured = budgetKeys.some(key => key.startsWith("initial") && budgets[key] !== undefined);
        const incomplete = report.entries.filter(entry => entry.unmeasuredStaticImports.length);
        if (initialBudgetsConfigured && incomplete.length) {
          const message = "ZV5003: Cannot validate initial payload budgets with unmeasured static imports: " + incomplete.map(entry =>
            `${entry.fileName} (${entry.unmeasuredStaticImports.join(", ")})`).join("; ");
          if (failOnViolation) this.error(message);
          else this.warn(message);
        }
        if (report.violations.length) {
          const message = "ZV5002: Bundle budget violations: " + report.violations.map(v =>
            `${v.entry ?? "total"} ${v.budget} ${v.actualBytes} > ${v.limitBytes} bytes`).join("; ");
          if (failOnViolation) this.error(message);
          else this.warn(message);
        }
        this.emitFile({ type: "asset", fileName: REPORT_FILE, source: JSON.stringify(report, null, 2) + "\n" });
      }
    }
  };
}
