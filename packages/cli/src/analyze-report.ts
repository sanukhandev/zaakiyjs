import {constants} from "node:fs";
import {lstat, open} from "node:fs/promises";
import {join, resolve} from "node:path";
import {brotliCompressSync, gzipSync} from "node:zlib";
import {CliError} from "./args.js";
import {safeRelativePath} from "./fs-safe.js";

type RecordValue = Record<string, unknown>;
interface Sizes { readonly rawBytes: number; readonly gzipBytes: number; readonly brotliBytes: number }
interface Totals { readonly js: Sizes; readonly css: Sizes }
interface Asset extends Sizes {
  readonly fileName: string;
  readonly kind: "js" | "css";
  readonly modules?: readonly {readonly id: string; readonly originalLength: number; readonly renderedLength: number}[];
  readonly imports?: readonly string[];
  readonly dynamicImports?: readonly string[];
  readonly css?: readonly string[];
  readonly sourceFile?: string;
}
interface Closure extends Totals { readonly files: readonly string[] }
interface Entry {
  readonly fileName: string;
  readonly sourceFile?: string;
  readonly initial: Closure;
  readonly async: Closure;
  readonly unmeasuredImports: readonly string[];
  readonly unmeasuredStaticImports: readonly string[];
}
interface Route {
  readonly name: string;
  readonly entry: string;
  readonly lazyModules: readonly string[];
  readonly lazyChunks: readonly string[];
  readonly initial: Closure;
  readonly added: Closure;
  readonly unmeasuredStaticImports: readonly string[];
}
interface SharedRouteAsset { readonly fileName: string; readonly routes: readonly string[] }
interface DuplicatePackage { readonly package: string; readonly installationCount: number }
const budgetNames = [
  "initialJS", "initialJSGzip", "initialCSS", "initialCSSGzip",
  "totalJS", "totalJSGzip", "totalCSS", "totalCSSGzip", "maxChunkJS", "maxChunkJSGzip"
] as const;
type BudgetName = typeof budgetNames[number];
type Budgets = Partial<Record<BudgetName, number>>;
interface Violation {
  readonly scope: "entry" | "total" | "route" | "chunk";
  readonly entry?: string;
  readonly route?: string;
  readonly chunk?: string;
  readonly budget: BudgetName;
  readonly limitBytes: number;
  readonly actualBytes: number;
}
export interface ProductionReport {
  readonly schemaVersion: 1 | 2;
  readonly assets: readonly Asset[];
  readonly entries: readonly Entry[];
  readonly totals: Totals;
  readonly budgets: Budgets;
  readonly violations: readonly Violation[];
  readonly limitations: readonly string[];
  readonly routes?: readonly Route[];
  readonly sharedRouteAssets?: readonly SharedRouteAsset[];
  readonly duplicatePackages?: readonly DuplicatePackage[];
}

const MAX_FILE_BYTES = 20 * 1024 * 1024;
const MAX_TOTAL_BYTES = 100 * 1024 * 1024;
const MAX_ITEMS = 5_000;
function invalid(message: string): never { throw new CliError("BUNDLE_REPORT_INVALID", message); }
function object(value: unknown): RecordValue {
  if (!value || typeof value !== "object" || Array.isArray(value)) return invalid("Expected a bundle report JSON object");
  return value as RecordValue;
}
function list(value: unknown): unknown[] {
  if (!Array.isArray(value) || value.length > MAX_ITEMS) return invalid("Invalid or oversized bundle report list");
  return value as unknown[];
}
function number(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) return invalid("Expected a nonnegative integer byte or length value");
  return value;
}
function printable(value: unknown): string {
  if (typeof value !== "string" || !value || value.length > 4_096 ||
      [...value].some(char => (char.charCodeAt(0) < 32) || (char.charCodeAt(0) >= 127 && char.charCodeAt(0) <= 159))) {
    return invalid("Invalid text in bundle report");
  }
  return value;
}
function file(value: unknown): string {
  const name = printable(value);
  if (safeRelativePath(name) !== name) return invalid("Expected a portable bundle path");
  return name;
}
function sizes(value: unknown): Sizes {
  const row = object(value);
  return {rawBytes: number(row.rawBytes), gzipBytes: number(row.gzipBytes), brotliBytes: number(row.brotliBytes)};
}
function equal(a: Sizes, b: Sizes): boolean {
  return a.rawBytes === b.rawBytes && a.gzipBytes === b.gzipBytes && a.brotliBytes === b.brotliBytes;
}
function sum(items: readonly Sizes[]): Sizes {
  return items.reduce((total, item) => ({
    rawBytes: total.rawBytes + item.rawBytes,
    gzipBytes: total.gzipBytes + item.gzipBytes,
    brotliBytes: total.brotliBytes + item.brotliBytes
  }), {rawBytes: 0, gzipBytes: 0, brotliBytes: 0});
}
function totals(assets: readonly Asset[]): Totals {
  return {js: sum(assets.filter(asset => asset.kind === "js")), css: sum(assets.filter(asset => asset.kind === "css"))};
}
function checkedTotals(value: unknown, expected: Totals): Totals {
  const claimed = object(value);
  if (!equal(sizes(claimed.js), expected.js) || !equal(sizes(claimed.css), expected.css)) {
    return invalid("Reported JS/CSS totals disagree with the measured assets");
  }
  return expected;
}
function uniquePaths(input: unknown): string[] {
  const paths = list(input).map(file);
  if (new Set(paths).size !== paths.length) return invalid("Duplicate asset reference in bundle report");
  return paths.sort();
}

/** Bounded read without following symlinks beneath the project root. */
async function readBounded(root: string, relativePath: string, limit: number): Promise<Buffer> {
  let current = resolve(root);
  const segments = ["dist", ...file(relativePath).split("/")];
  let info = await lstat(current);
  if (info.isSymbolicLink() || !info.isDirectory()) throw new CliError("BUNDLE_SYMLINK", "Refusing linked project root");
  for (const [index, segment] of segments.entries()) {
    current = join(current, segment);
    info = await lstat(current);
    if (info.isSymbolicLink()) throw new CliError("BUNDLE_SYMLINK", "Refusing linked bundle path: " + relativePath);
    if (index < segments.length - 1 && !info.isDirectory()) return invalid("Expected a directory in bundle path");
  }
  if (!info.isFile()) return invalid("Expected a regular bundle file");
  if (info.size > limit) throw new CliError("BUNDLE_TOO_LARGE", "Bundle report exceeds bounded analysis limits");
  const handle = await open(current, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const opened = await handle.stat();
    if (!opened.isFile() || opened.ino !== info.ino || opened.dev !== info.dev || opened.size !== info.size) {
      return invalid("Bundle file changed during analysis");
    }
    const data = Buffer.alloc(opened.size + 1);
    let count = 0;
    while (count < data.length) {
      const {bytesRead} = await handle.read(data, count, data.length - count, null);
      if (!bytesRead) break;
      count += bytesRead;
    }
    if (count !== opened.size || (await handle.stat()).size !== opened.size) return invalid("Bundle file changed during analysis");
    return data.subarray(0, count);
  } finally {
    await handle.close();
  }
}
function parseModules(input: unknown): Asset["modules"] {
  if (input === undefined) return undefined;
  return list(input).map(value => {
    const row = object(value);
    return {id: printable(row.id), originalLength: number(row.originalLength), renderedLength: number(row.renderedLength)};
  });
}
function graphRefs(input: unknown): readonly string[] | undefined {
  if (input === undefined) return undefined;
  const refs = list(input).map(printable);
  if (new Set(refs).size !== refs.length) return invalid("Duplicate graph reference");
  return refs.sort();
}
function reachable(start: string, known: ReadonlyMap<string, Asset>, dynamic: boolean) {
  const pending = [start], seen = new Set<string>(), files = new Set<string>(), unknown = new Set<string>();
  while (pending.length) {
    const name = pending.pop()!;
    if (seen.has(name)) continue;
    seen.add(name);
    const asset = known.get(name);
    if (!asset) {unknown.add(name); continue;}
    files.add(name);
    for (const css of asset.css ?? []) {
      if (known.get(css)?.kind === "css") files.add(css);
      else unknown.add(css);
    }
    for (const dependency of asset.imports ?? []) if (!seen.has(dependency)) pending.push(dependency);
    if (dynamic) for (const dependency of asset.dynamicImports ?? []) if (!seen.has(dependency)) pending.push(dependency);
  }
  return {files, unknown};
}
function closure(input: unknown, known: ReadonlyMap<string, Asset>): Closure {
  const row = object(input);
  const files = uniquePaths(row.files);
  const assets = files.map(name => known.get(name) ?? invalid("Bundle entry references an unknown asset: " + name));
  return {files, ...checkedTotals(row, totals(assets))};
}
function parseBudgets(input: unknown): Budgets {
  const configured = object(input);
  const result: Budgets = {};
  for (const [key, limit] of Object.entries(configured)) {
    if (!budgetNames.includes(key as BudgetName)) return invalid("Unknown bundle budget key");
    result[key as BudgetName] = number(limit);
  }
  return result;
}
function evaluateBudgets(budgets: Budgets, entries: readonly Entry[], routes: readonly Route[], assets: readonly Asset[], total: Totals): Violation[] {
  const violations: Violation[] = [];
  function check(budget: BudgetName, actualBytes: number, scope: Violation["scope"] = "total", name?: string): void {
    const limitBytes = budgets[budget];
    if (limitBytes !== undefined && actualBytes > limitBytes) {
      violations.push({scope,
        ...(scope === "entry" ? {entry: name} : scope === "route" ? {route: name} : scope === "chunk" ? {chunk: name} : {}),
        budget, limitBytes, actualBytes});
    }
  }
  for (const entry of entries) {
    check("initialJS", entry.initial.js.rawBytes, "entry", entry.fileName);
    check("initialJSGzip", entry.initial.js.gzipBytes, "entry", entry.fileName);
    check("initialCSS", entry.initial.css.rawBytes, "entry", entry.fileName);
    check("initialCSSGzip", entry.initial.css.gzipBytes, "entry", entry.fileName);
  }
  for (const route of routes) {
    check("initialJS", route.initial.js.rawBytes, "route", route.name);
    check("initialJSGzip", route.initial.js.gzipBytes, "route", route.name);
    check("initialCSS", route.initial.css.rawBytes, "route", route.name);
    check("initialCSSGzip", route.initial.css.gzipBytes, "route", route.name);
  }
  for (const asset of assets) if (asset.kind === "js") {
    check("maxChunkJS", asset.rawBytes, "chunk", asset.fileName);
    check("maxChunkJSGzip", asset.gzipBytes, "chunk", asset.fileName);
  }
  check("totalJS", total.js.rawBytes);
  check("totalJSGzip", total.js.gzipBytes);
  check("totalCSS", total.css.rawBytes);
  check("totalCSSGzip", total.css.gzipBytes);
  return violations;
}

function exactFiles(files: Set<string>, actual: readonly string[]): boolean {
  return files.size === actual.length && actual.every(name => files.has(name));
}

/** Validate declared route boundaries against the same transitive static graph as the producer. */
function parseRoutes(value: unknown, entries: readonly Entry[], known: ReadonlyMap<string, Asset>): Route[] {
  const names = new Set<string>();
  return list(value).map(value => {
    const row = object(value);
    const name = printable(row.name);
    if (!/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(name) || names.has(name)) return invalid("Invalid or duplicate route name");
    names.add(name);
    const entryName = file(row.entry);
    const entry = entries.find(entry => entry.fileName === entryName);
    if (!entry?.sourceFile?.endsWith(".html")) return invalid("Route must reference an emitted HTML entry");
    const lazyModules = uniquePaths(row.lazyModules);
    const lazyChunks = uniquePaths(row.lazyChunks);
    if (lazyModules.length !== lazyChunks.length || lazyModules.some(name => !/\.[cm]?[jt]sx?$/.test(name))) {
      return invalid("Route module/chunk identities disagree");
    }
    const expected = new Set(entry.initial.files);
    const unknown = new Set(entry.unmeasuredStaticImports);
    const chunkSources = new Set<string>();
    for (const name of lazyChunks) {
      const asset = known.get(name);
      if (asset?.kind !== "js" || !asset.sourceFile || expected.has(name) || !lazyModules.includes(asset.sourceFile) ||
          chunkSources.has(asset.sourceFile)) return invalid("Route lazy chunk does not match a distinct declared module");
      chunkSources.add(asset.sourceFile);
    }
    const pending = [...lazyChunks];
    while (pending.length) {
      const reachableDynamic = new Set([...expected].flatMap(name => [...known.get(name)?.dynamicImports ?? []]));
      const index = pending.findIndex(name => reachableDynamic.has(name));
      if (index < 0) return invalid("Route has an unreachable lazy chunk or an omitted parent boundary");
      const [next] = pending.splice(index, 1);
      const resolved = reachable(next!, known, false);
      for (const file of resolved.files) expected.add(file);
      for (const dependency of resolved.unknown) unknown.add(dependency);
    }
    const initial = closure(row.initial, known);
    const added = closure(row.added, known);
    if (!exactFiles(expected, initial.files) || !exactFiles(new Set([...expected].filter(name => !entry.initial.files.includes(name))), added.files)) {
      return invalid("Route assets disagree with the declared dependency closure");
    }
    const unmeasuredStaticImports = list(row.unmeasuredStaticImports).map(printable);
    if (!exactFiles(unknown, unmeasuredStaticImports)) return invalid("Route report omits or adds unmeasured dependencies");
    return {name, entry: entryName, lazyModules, lazyChunks, initial, added, unmeasuredStaticImports};
  }).sort((a,b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
}

function parseDuplicatePackages(value: unknown): DuplicatePackage[] | undefined {
  if (value === undefined) return undefined;
  const names = new Set<string>();
  return list(value).map(value => {
    const row = object(value);
    const name = printable(row.package);
    const installationCount = number(row.installationCount);
    if (!/^(?:@[A-Za-z0-9_.-]+\/)?[A-Za-z0-9_-][A-Za-z0-9_.-]*$/.test(name) ||
        names.has(name) || installationCount < 2) return invalid("Invalid duplicate package diagnostic");
    names.add(name);
    return {package: name, installationCount};
  }).sort((a,b) => a.package < b.package ? -1 : a.package > b.package ? 1 : 0);
}

/** Read and verify the opt-in Vite graph report; no emitted code is executed. */
export async function analyzeProductionReport(projectRoot: string): Promise<ProductionReport> {
  let report: RecordValue;
  try {
    report = object(JSON.parse((await readBounded(projectRoot, "zaakiy-bundle-report.json", MAX_FILE_BYTES)).toString("utf8")) as unknown);
  } catch (error) {
    if (error instanceof CliError) throw error;
    throw new CliError("BUNDLE_REPORT_MISSING", "Cannot read dist/zaakiy-bundle-report.json; enable zaakiyBundleReport() in Vite and rebuild");
  }
  if (report.schemaVersion !== 1 && report.schemaVersion !== 2) return invalid("Unsupported bundle report schema version");
  const schemaVersion = report.schemaVersion;
  const known = new Map<string, Asset>();
  const portable = new Set<string>();
  let totalBytes = 0;
  for (const value of list(report.assets)) {
    const row = object(value);
    const fileName = file(row.fileName);
    if (portable.has(fileName.toLowerCase())) return invalid("Duplicate bundle report asset: " + fileName);
    portable.add(fileName.toLowerCase());
    const kind = row.kind;
    if ((kind !== "js" && kind !== "css") || !(kind === "js" ? /\.[cm]?js$/ : /\.css$/).test(fileName)) {
      return invalid("Invalid JS/CSS asset kind");
    }
    const claimed = sizes(row);
    let bytes: Buffer;
    try {
      bytes = await readBounded(projectRoot, fileName, Math.min(MAX_FILE_BYTES, MAX_TOTAL_BYTES - totalBytes));
    } catch (error) {
      if (error instanceof CliError) throw error;
      return invalid("Cannot read asset; rebuild before analyzing: " + fileName);
    }
    totalBytes += bytes.length;
    const measured = {rawBytes: bytes.length, gzipBytes: gzipSync(bytes).byteLength, brotliBytes: brotliCompressSync(bytes).byteLength};
    if (!equal(claimed, measured)) return invalid("Asset sizes changed or compression settings differ; rebuild before analyzing: " + fileName);
    const modules = parseModules(row.modules);
    const imports = graphRefs(row.imports), dynamicImports = graphRefs(row.dynamicImports), css = graphRefs(row.css);
    known.set(fileName, {fileName, kind, ...measured, ...(modules ? {modules} : {}),
      ...(row.sourceFile !== undefined ? {sourceFile: printable(row.sourceFile)} : {}),
      ...(imports ? {imports} : {}), ...(dynamicImports ? {dynamicImports} : {}), ...(css ? {css} : {})});
  }
  const assets = [...known.values()].sort((a, b) => a.fileName < b.fileName ? -1 : a.fileName > b.fileName ? 1 : 0);
  const total = checkedTotals(report.totals, totals(assets));
  const entryNames = new Set<string>();
  const entries = list(report.entries).map(value => {
    const row = object(value);
    const fileName = file(row.fileName);
    if (entryNames.has(fileName) || known.get(fileName)?.kind !== "js") return invalid("Invalid or duplicate JS entry");
    entryNames.add(fileName);
    const initial = closure(row.initial, known), deferred = closure(row.async, known);
    const initialNames = new Set(initial.files);
    if (!initialNames.has(fileName) || deferred.files.some(name => initialNames.has(name))) {
      return invalid("Entry closure must contain its entry and not overlap deferred files");
    }
    const staticGraph = reachable(fileName, known, false);
    const fullGraph = reachable(fileName, known, true);
    const deferredNames = new Set(deferred.files);
    if ([...staticGraph.files].some(name => !initialNames.has(name)) ||
        initial.files.some(name => !staticGraph.files.has(name) && known.get(name)?.kind !== "css") ||
        [...fullGraph.files].some(name => !initialNames.has(name) && !deferredNames.has(name)) ||
        deferred.files.some(name => !fullGraph.files.has(name))) {
      return invalid("Reported entry assets disagree with the static/dynamic dependency graph");
    }
    // Extra upfront CSS is permitted (declared global styles are not necessarily
    // present in Vite's chunk metadata). Such declarations are report evidence,
    // not independently proven browser transfer measurements.

    const unmeasuredImports = list(row.unmeasuredImports).map(printable);
    const unmeasuredStaticImports = list(row.unmeasuredStaticImports).map(printable);
    if ([...staticGraph.unknown].some(name => !unmeasuredStaticImports.includes(name)) ||
        [...fullGraph.unknown].some(name => !unmeasuredImports.includes(name)) ||
        unmeasuredStaticImports.some(name => !unmeasuredImports.includes(name))) {
      return invalid("Bundle report omits an unmeasured dependency");
    }
    return {
      fileName,
      ...(row.sourceFile !== undefined ? {sourceFile: printable(row.sourceFile)} : {}),
      initial, async: deferred, unmeasuredImports, unmeasuredStaticImports
    };
  }).sort((a, b) => a.fileName < b.fileName ? -1 : a.fileName > b.fileName ? 1 : 0);
  const budgets = parseBudgets(report.budgets);
  if (schemaVersion === 1 && (report.routes !== undefined || report.sharedRouteAssets !== undefined ||
      budgets.maxChunkJS !== undefined || budgets.maxChunkJSGzip !== undefined)) {
    return invalid("Route and chunk budgets require bundle report schema version 2");
  }
  const routes = schemaVersion === 2 ? parseRoutes(report.routes, entries, known) : [];
  // Recalculate shared route assets rather than trusting the report's claimed sharing.
  const sharedRouteAssets: SharedRouteAsset[] = assets.flatMap(asset => {
    const names = routes.filter(route => route.initial.files.includes(asset.fileName)).map(route => route.name);
    return names.length > 1 ? [{fileName: asset.fileName, routes: names}] : [];
  });
  const duplicatePackages = parseDuplicatePackages(report.duplicatePackages);
  const violations = evaluateBudgets(budgets, entries, routes, assets, total);
  return {schemaVersion, assets, entries, totals: total, budgets, violations,
    ...(schemaVersion === 2 ? {routes, sharedRouteAssets} : {}),
    ...(duplicatePackages ? {duplicatePackages} : {}),
    limitations: list(report.limitations).map(printable)};
}

function formatSizes(value: Sizes): string {
  return "raw " + value.rawBytes + " B, gzip " + value.gzipBytes + " B, brotli " + value.brotliBytes + " B";
}
function formatLimits(report: ProductionReport): string {
  const lines = report.limitations.map(item => "Note: " + item);
  for (const entry of report.entries) {
    if (entry.unmeasuredImports.length) lines.push(entry.fileName + ": unmeasured imports: " + entry.unmeasuredImports.join(", "));
  }
  for (const route of report.routes ?? []) if (route.unmeasuredStaticImports.length) {
    lines.push("Route " + route.name + ": unmeasured imports: " + route.unmeasuredStaticImports.join(", "));
  }
  return lines.length ? "\n" + lines.join("\n") + "\n" : "";
}
export function formatProductionReport(report: ProductionReport, analyzer: "routes" | "css", json: boolean): string {
  if (json) return JSON.stringify(analyzer === "routes" ? report : {
    schemaVersion: report.schemaVersion, assets: report.assets.filter(asset => asset.kind === "css"), totals: report.totals.css,
    entries: report.entries, ...(report.routes ? {routes: report.routes} : {}), limitations: report.limitations
  }, null, 2) + "\n";
  const lines = analyzer === "routes" ? [report.routes?.length
    ? "Zaakiy static entry and explicitly declared route dependency analysis (not observed runtime navigation)"
    : "Zaakiy static entry dependency analysis (not runtime routes)"] : ["Zaakiy emitted stylesheet analysis"];
  if (analyzer === "routes") {
    lines.push("Total emitted JS: " + formatSizes(report.totals.js), "Total emitted CSS: " + formatSizes(report.totals.css));
    const modules = report.assets.flatMap(asset => (asset.modules ?? []).map(module => ({...module, fileName: asset.fileName})))
      .sort((a, b) => b.renderedLength - a.renderedLength || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).slice(0, 5);
    if (modules.length) {
      lines.push("Largest rendered modules (pre-minification UTF-16 code units; not compressed attribution):");
      for (const module of modules) lines.push("  " + module.id + " (" + module.fileName + "): " + module.renderedLength);
    }
    for (const duplicate of report.duplicatePackages ?? []) {
      lines.push("Package " + duplicate.package + ": " + duplicate.installationCount + " retained installation roots (investigate duplication)");
    }
    if (report.sharedRouteAssets?.length) lines.push("Assets shared by declared routes: " + report.sharedRouteAssets.length);
  }
  if (analyzer === "css") {
    for (const asset of report.assets.filter(item => item.kind === "css")) lines.push(asset.fileName + ": " + formatSizes(asset));
    lines.push("Total CSS: " + formatSizes(report.totals.css));
  }
  for (const entry of report.entries) {
    lines.push(entry.fileName + (entry.sourceFile ? " (" + entry.sourceFile + ")" : ""));
    if (analyzer === "routes") lines.push("  Initial JS: " + formatSizes(entry.initial.js), "  Async JS: " + formatSizes(entry.async.js));
    lines.push("  Initial CSS: " + formatSizes(entry.initial.css), "  Async CSS: " + formatSizes(entry.async.css));
  }
  for (const route of report.routes ?? []) {
    lines.push("Route " + route.name + " (" + route.entry + ")");
    if (analyzer === "routes") lines.push("  Initial JS: " + formatSizes(route.initial.js), "  Additional route JS: " + formatSizes(route.added.js));
    lines.push("  Initial CSS: " + formatSizes(route.initial.css), "  Additional route CSS: " + formatSizes(route.added.css));
  }
  return lines.join("\n") + "\n" + formatLimits(report);
}
export function formatBudgetValidation(report: ProductionReport, json: boolean): {output: string; code: number} {
  if (!Object.keys(report.budgets).length) throw new CliError("BUNDLE_BUDGETS_MISSING", "Configure bundle budgets in zaakiyBundleReport() and rebuild");
  if (report.entries.length === 0 && Object.keys(report.budgets).some(name => name.startsWith("initial"))) {
    throw new CliError("BUNDLE_BUDGETS_NO_ENTRIES", "Cannot validate initial budgets without a measured entry");
  }
  const initialBudgets = Object.keys(report.budgets).some(name => name.startsWith("initial"));
  const unmeasuredStaticImports = [
    ...report.entries.filter(entry => entry.unmeasuredStaticImports.length > 0)
      .map(entry => ({entry: entry.fileName, imports: entry.unmeasuredStaticImports})),
    ...(report.routes ?? []).filter(route => route.unmeasuredStaticImports.length > 0)
      .map(route => ({route: route.name, imports: route.unmeasuredStaticImports}))
  ];
  const incompleteInitial = initialBudgets && unmeasuredStaticImports.length > 0;
  const ok = report.violations.length === 0 && !incompleteInitial;
  const outcome = {
    ok, budgets: report.budgets, violations: report.violations, limitations: report.limitations,
    unmeasuredImports: report.entries.flatMap(entry => entry.unmeasuredImports),
    unmeasuredStaticImports, incompleteInitial
  };
  const output = json ? JSON.stringify(outcome, null, 2) + "\n" :
    ("Emitted asset budgets: " + (ok ? "PASS" : "FAIL") + "\n" +
      report.violations.map(item => (item.entry ?? item.route ?? item.chunk ?? "All assets") + ": " + item.budget + " " + item.actualBytes + " B exceeds " + item.limitBytes + " B").join("\n") +
      (incompleteInitial ? "\nCannot certify an initial budget with unmeasured static imports." : "") +
      "\n" + formatLimits(report));
  return {output, code: ok ? 0 : 1};
}
