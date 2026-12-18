import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { brotliCompressSync, gzipSync } from "node:zlib";
import { build, type Rollup } from "vite";
import { zaakiyPlugin, zaakiyBundleReport } from "../src/index.js";

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

function fixture(): string {
  const root = mkdtempSync(join(tmpdir(), "zaakiy-report-"));
  roots.push(root);
  mkdirSync(join(root, "src"));
  for (const name of ["index", "second"]) {
    writeFileSync(join(root, name + ".html"), `<!doctype html><html><head></head><body><script type="module" src="/src/${name}.js"></script></body></html>`);
  }
  const files: Record<string, string> = {
    "index.js": 'import "./initial.css"; import {shared} from "./shared.js"; document.title = shared; document.addEventListener("click", () => import("./lazy.js").then(m => m.run()));',
    "second.js": 'import "./initial.css"; import {shared} from "./shared.js"; document.title = shared + " second";',
    "shared.js": 'export const shared = "shared marker";',
    "lazy.js": 'import "./lazy.css"; import {shared} from "./shared.js"; export const run = () => { document.title = shared + " delayed marker"; };',
    "initial.css": 'body{background:#fff}',
    "lazy.css": '.lazy{color:#f00}'
  };
  for (const [file, source] of Object.entries(files)) writeFileSync(join(root, "src", file), source);
  return root;
}

async function buildFixture(root: string, options?: Parameters<typeof zaakiyBundleReport>[0], cssCodeSplit = true, external?: string[]): Promise<Rollup.OutputBundle> {
  const result = await build({
    configFile: false,
    root,
    plugins: [zaakiyPlugin(), zaakiyBundleReport(options)],
    logLevel: "silent",
    build: { write: false, cssCodeSplit, rollupOptions: { input: { index: join(root,"index.html"), second: join(root,"second.html") }, external } }
  });
  const output = (Array.isArray(result) ? result[0] : result) as Rollup.RollupOutput;
  return Object.fromEntries(output.output.map(item => [item.fileName,item]));
}

async function report(root: string, options?: Parameters<typeof zaakiyBundleReport>[0], cssCodeSplit = true, external?: string[]) {
  const output = await buildFixture(root, options, cssCodeSplit, external);
  const asset = output["zaakiy-bundle-report.json"];
  if (!asset || asset.type !== "asset") throw new Error("Missing bundle report");
  return { output, json: String(asset.source), data: JSON.parse(String(asset.source)) as import("../src/index.js").ZaakiyBundleReport };
}

describe("production bundle report", () => {
  it("attributes actual emitted sizes and separates transitive static entry closure from lazy JS/CSS", async () => {
    const root = fixture();
    const { output, data, json } = await report(root);
    expect(data.schemaVersion).toBe(1);
    expect(json).not.toContain(root.replaceAll("\\", "/"));
    const assets = data.assets;
    for (const row of assets) {
      const item = output[row.fileName];
      expect(item).toBeDefined();
      if (!item) throw new Error("Missing emitted asset");
      const bytes = Buffer.from(item.type === "chunk" ? Buffer.from(item.code) : Buffer.from(item.source));
      expect(row.rawBytes).toBe(bytes.byteLength);
      expect(row.gzipBytes).toBe(gzipSync(bytes).byteLength);
      expect(row.brotliBytes).toBe(brotliCompressSync(bytes).byteLength);
    }
    const frameworkCss = "assets/zaakiy-styles.css";
    const lazyJS = assets.find(row => row.modules?.some(mod => mod.id === "src/lazy.js"));
    const lazyCss = assets.find(row => row.kind === "css" && row.fileName.includes("lazy"));
    const shared = assets.find(row => row.modules?.some(mod => mod.id === "src/shared.js"));
    const first = data.entries.find(entry => entry.sourceFile === "index.html");
    const second = data.entries.find(entry => entry.sourceFile === "second.html");
    expect(first && second && lazyJS && lazyCss && shared).toBeTruthy();
    for (const entry of [first!,second!]) {
      expect(entry.initial.files).toContain(shared!.fileName);
      expect(entry.initial.files).toContain(frameworkCss);
      expect(entry.initial.files).not.toContain(lazyJS!.fileName);
      expect(entry.initial.files).not.toContain(lazyCss!.fileName);
      expect(new Set(entry.initial.files).size).toBe(entry.initial.files.length);
    }
    expect(first!.async.files).toContain(lazyJS!.fileName);
    expect(first!.async.files).toContain(lazyCss!.fileName);
    expect(first!.async.files).not.toContain(shared!.fileName);
    expect(second!.async.files).toEqual([]);
    expect(data.totals.js.rawBytes).toBe(assets.filter(row => row.kind === "js").reduce((sum,row) => sum + row.rawBytes,0));
    expect(data.totals.css.rawBytes).toBe(assets.filter(row => row.kind === "css").reduce((sum,row) => sum + row.rawBytes,0));
    expect(data.violations).toEqual([]);
    expect(await report(root).then(result => result.json)).toBe(json);
    expect(await report(fixture()).then(result => result.json)).toBe(json);
  });

  it("does not modify application assets and measures written files with source maps", async () => {
    const root = fixture();
    const args = { configFile: false as const, root, logLevel: "silent" as const,
      build: { write: true, sourcemap: true, rollupOptions: { input: { index: join(root,"index.html"), second: join(root,"second.html") } } } };
    await build({ ...args, plugins: [zaakiyPlugin({ cssFileName: "assets/custom.css" })] });
    const result = await build({ ...args, plugins: [zaakiyPlugin({ cssFileName: "assets/custom.css" }),
      zaakiyBundleReport({ globalCssFiles: ["assets/custom.css"] })] });
    const output = (Array.isArray(result) ? result[0] : result) as Rollup.RollupOutput;
    const item = output.output.find(item => item.fileName === "zaakiy-bundle-report.json");
    if (!item || item.type !== "asset") throw new Error("Missing report");
    const data = JSON.parse(String(item.source)) as import("../src/index.js").ZaakiyBundleReport;
    const read = (file: string) => readFileSync(join(root, "dist", file));
    for (const entry of data.entries) expect(entry.initial.files).toContain("assets/custom.css");
    for (const row of data.assets) {
      const bytes = read(row.fileName);
      expect(row.rawBytes).toBe(bytes.byteLength);
      expect(row.gzipBytes).toBe(gzipSync(bytes).byteLength);
      expect(row.brotliBytes).toBe(brotliCompressSync(bytes).byteLength);
    }
    const reportBuild = new Map(data.assets.map(row => [row.fileName, read(row.fileName)]));
    await build({ ...args, plugins: [zaakiyPlugin({ cssFileName: "assets/custom.css" })] });
    for (const [file, bytes] of reportBuild) expect(read(file)).toEqual(bytes);
  });

  it("counts non-split global CSS in each entry, even when loaded by an async component", async () => {
    const { data } = await report(fixture(), {}, false);
    expect(data.totals.css.rawBytes).toBeGreaterThan(0);
    for (const entry of data.entries) {
      expect(entry.initial.css).toEqual(data.totals.css);
      expect(entry.async.css.rawBytes).toBe(0);
    }
  });

  it("fails configured byte budgets and rejects malformed configuration", async () => {
    const root = fixture();
    await expect(buildFixture(root, { budgets: { initialJS: 0 } })).rejects.toThrow(/ZV5002.*initialJS/s);
    for (const budget of [-1, 0.5, Infinity, NaN, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => zaakiyBundleReport({ budgets: { initialJS: budget } })).toThrow("ZV5001");
    }
  });

  it("records violated budgets when explicitly warning and validates declared CSS paths", async () => {
    const root = fixture();
    const { data } = await report(root, { budgets: { initialJS: 0, totalJSGzip: 0 }, failOnViolation: false });
    expect(data.violations).toHaveLength(3);
    expect(data.violations.filter(x => x.scope === "entry").length).toBe(2);
    expect(data.violations.filter(x => x.scope === "total").length).toBe(1);
    await expect(buildFixture(root, { globalCssFiles: ["assets/missing.css"] })).rejects.toThrow("ZV5001");
    expect(() => zaakiyBundleReport({ globalCssFiles: ["../private.css"] })).toThrow("ZV5001");
  });

  it("fails initial budgets closed for unmeasured static imports but permits dynamic-only exclusions", async () => {
    const root = fixture();
    const external = "remote-runtime";
    const entry = join(root,"src","index.js");
    writeFileSync(entry, 'import {runtime} from "remote-runtime"; document.title=runtime;');
    await expect(buildFixture(root, { budgets: { initialJS: 5_000_000 } }, true, [external])).rejects.toThrow("ZV5003");
    const staticAudit = await report(root, { budgets: { initialJS: 5_000_000 }, failOnViolation: false }, true, [external]);
    expect(staticAudit.data.entries.find(item => item.sourceFile === "index.html")?.unmeasuredStaticImports).toEqual([external]);
    writeFileSync(entry, 'document.addEventListener("click", () => import("remote-runtime").then(m => {document.title=m.runtime}));');
    const dynamicAudit = await report(root, { budgets: { initialJS: 5_000_000 } }, true, [external]);
    const item = dynamicAudit.data.entries.find(item => item.sourceFile === "index.html");
    expect(item?.unmeasuredStaticImports).toEqual([]);
    expect(item?.unmeasuredImports).toEqual([external]);
  });

  it("does not produce a client bundle report for SSR builds", async () => {
    const root = fixture();
    const result = await build({ configFile: false, root, logLevel: "silent", plugins: [zaakiyBundleReport()], build: { write: false, ssr: "src/shared.js" } });
    const output = (Array.isArray(result) ? result[0] : result) as Rollup.RollupOutput;
    expect(output.output.some(item => item.fileName === "zaakiy-bundle-report.json")).toBe(false);
  });
});
