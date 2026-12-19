import {afterEach, describe, expect, it} from "vitest";
import {mkdir, mkdtemp, rm, symlink, writeFile} from "node:fs/promises";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {gzipSync, brotliCompressSync} from "node:zlib";
import {runCli} from "../src/index";

const roots: string[] = [];
const metrics = (content: string) => ({
  rawBytes: Buffer.byteLength(content),
  gzipBytes: gzipSync(content).byteLength,
  brotliBytes: brotliCompressSync(content).byteLength
});
type Sizes = ReturnType<typeof metrics>;
const sum = (...items: Sizes[]) => items.reduce((total, item) => ({
  rawBytes: total.rawBytes + item.rawBytes,
  gzipBytes: total.gzipBytes + item.gzipBytes,
  brotliBytes: total.brotliBytes + item.brotliBytes
}), {rawBytes: 0, gzipBytes: 0, brotliBytes: 0});
const contents = {
  "assets/main.js": "import './shared.js'; void import('./lazy.js');",
  "assets/shared.js": "export const shared = 123;",
  "assets/lazy.js": "export const lazy = 42;",
  "assets/main.css": ".main{color:green}",
  "assets/lazy.css": ".lazy{color:blue}"
};
const mainJs = metrics(contents["assets/main.js"]), sharedJs = metrics(contents["assets/shared.js"]);
const lazyJs = metrics(contents["assets/lazy.js"]), mainCss = metrics(contents["assets/main.css"]);
const lazyCss = metrics(contents["assets/lazy.css"]);
function createReport() {
  return {schemaVersion: 1,
    assets: Object.entries(contents).map(([fileName, content]) => ({
      fileName, kind: fileName.endsWith(".css") ? "css" : "js", ...metrics(content),
      ...(fileName.endsWith("main.js") ? {imports: ["assets/shared.js"], dynamicImports: ["assets/lazy.js"], css: ["assets/main.css"]} : {}),
      ...(fileName.endsWith("lazy.js") ? {imports: [], dynamicImports: [], css: ["assets/lazy.css"]} : {})
    })),
    entries: [{fileName: "assets/main.js", sourceFile: "src/main.tsx",
      initial: {files: ["assets/main.js", "assets/shared.js", "assets/main.css"], js: sum(mainJs, sharedJs), css: mainCss},
      async: {files: ["assets/lazy.js", "assets/lazy.css"], js: lazyJs, css: lazyCss}, unmeasuredImports: [] as string[], unmeasuredStaticImports: [] as string[]}],
    totals: {js: sum(mainJs, sharedJs, lazyJs), css: sum(mainCss, lazyCss)},
    budgets: {}, violations: [], limitations: ["Static import graph only."]
  };
}
async function writeReport(root: string, report: unknown) {
  await writeFile(join(root, "dist", "zaakiy-bundle-report.json"), JSON.stringify(report));
}
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "zaakiy-report-"));
  roots.push(root);
  await mkdir(join(root, "dist", "assets"), {recursive: true});
  await writeFile(join(root, "package.json"), JSON.stringify({dependencies: {"@zaakiyjs/core": "workspace:^"}}));
  for (const [fileName, content] of Object.entries(contents)) await writeFile(join(root, "dist", fileName), content);
  const report = createReport();
  await writeReport(root, report);
  return {root, report};
}
async function invoke(cwd: string, argv: string[]) {
  let stdout = "", stderr = "";
  const code = await runCli(argv, {cwd, stdout: text => {stdout += text;}, stderr: text => {stderr += text;}});
  return {code, stdout, stderr};
}
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, {recursive: true, force: true}); });

describe("opt-in production bundle reports", () => {
  it("reports initial and asynchronous entry closures, without claiming runtime routes", async () => {
    const {root} = await fixture();
    const output = await invoke(root, ["analyze", "routes", "--json"]);
    expect(output.code).toBe(0);
    const parsed = JSON.parse(output.stdout);
    expect(parsed.entries[0].initial.js).toEqual(sum(mainJs, sharedJs));
    expect(parsed.entries[0].async.js).toEqual(lazyJs);
    expect(parsed.entries[0].initial.css).toEqual(mainCss);
    expect(parsed.entries[0].async.css).toEqual(lazyCss);
    const human = await invoke(root, ["analyze", "routes"]);
    expect(human.code).toBe(0);
    expect(human.stdout).toContain("static entry");
    expect(human.stdout).toContain("assets/main.js");
    expect(human.stdout).toContain("not runtime routes");
  });
  it("reports stylesheet metrics and entry scope", async () => {
    const {root} = await fixture();
    const output = await invoke(root, ["analyze", "css", "--json"]);
    expect(output.code).toBe(0);
    const parsed = JSON.parse(output.stdout);
    expect(parsed.assets.map((item: {fileName: string}) => item.fileName)).toEqual(["assets/lazy.css", "assets/main.css"]);
    expect(parsed.totals).toEqual(sum(mainCss, lazyCss));
    expect(parsed.entries[0].initial.css).toEqual(mainCss);
    expect(parsed.entries[0].async.css).toEqual(lazyCss);
  });
  it("preserves existing analyze bundle without a new report", async () => {
    const {root} = await fixture();
    await rm(join(root, "dist", "zaakiy-bundle-report.json"));
    await writeFile(join(root, "dist", "zaakiy-assets.json"), JSON.stringify({schemaVersion: 1,
      assets: [{fileName: "assets/main.js", kind: "js"}]}));
    const result = await invoke(root, ["analyze", "bundle", "--json"]);
    expect(result.code).toBe(0);
    expect(JSON.parse(result.stdout).totals.js).toEqual(mainJs);
    const absent = await invoke(root, ["analyze", "routes"]);
    expect(absent.code).toBe(1);
    expect(absent.stderr).toContain("zaakiyBundleReport");
  });
  it("rejects malformed, untrusted or stale reports", async () => {
    const {root, report} = await fixture();
    await writeReport(root, {...report, schemaVersion: 99});
    expect((await invoke(root, ["analyze", "routes"])).code).toBe(1);
    await writeReport(root, {...report, assets: [...report.assets, {...report.assets[0], fileName: "../package.json"}]});
    expect((await invoke(root, ["analyze", "routes"])).code).toBe(1);
    await writeReport(root, {...report, assets: [...report.assets, report.assets[0]]});
    expect((await invoke(root, ["analyze", "css"])).code).toBe(1);
    await writeReport(root, {...report, totals: {...report.totals, js: sum(mainJs)}});
    expect((await invoke(root, ["analyze", "routes"])).code).toBe(1);
    await writeReport(root, {...report, entries: [{...report.entries[0], initial: {...report.entries[0]!.initial, files: ["unknown.js"]}}]});
    expect((await invoke(root, ["analyze", "routes"])).code).toBe(1);
    await writeReport(root, report);
    await writeFile(join(root, "dist", "assets", "main.js"), "stale build");
    expect((await invoke(root, ["analyze", "routes"])).code).toBe(1);
  });
  it("recalculates configured emitted-asset budgets and fails when none are configured", async () => {
    const {root, report} = await fixture();
    expect((await invoke(root, ["validate", "budgets"])).code).toBe(1);
    await writeReport(root, {...report, budgets: {initialJS: sum(mainJs, sharedJs).rawBytes}});
    const passed = await invoke(root, ["validate", "budgets", "--json"]);
    expect(passed.code).toBe(0);
    expect(JSON.parse(passed.stdout).ok).toBe(true);
    // Do not trust the report's declared violations blindly.
    await writeReport(root, {...report, budgets: {initialJS: 1, totalCSSGzip: 1}});
    const rejected = await invoke(root, ["validate", "budgets", "--json"]);
    expect(rejected.code).toBe(1);
    expect(JSON.parse(rejected.stdout).violations).toHaveLength(2);
    const unmeasured = {...report, budgets: {initialJS: 10_000}, assets: report.assets.map(asset =>
      asset.fileName === "assets/main.js" ? {...asset, imports: ["assets/shared.js", "external-lib"]} : asset),
      entries: [{...report.entries[0], unmeasuredImports: ["external-lib"], unmeasuredStaticImports: ["external-lib"]}]};
    await writeReport(root, unmeasured);
    const incomplete = await invoke(root, ["validate", "budgets", "--json"]);
    expect(incomplete.code).toBe(1);
    expect(JSON.parse(incomplete.stdout).incompleteInitial).toBe(true);
  });
  it("consumes an actual Vite production graph report through public package exports", async () => {
    const root = await mkdtemp(join(tmpdir(), "zaakiy-cli-vite-report-"));
    roots.push(root);
    await writeFile(join(root, "package.json"), JSON.stringify({dependencies: {"@zaakiyjs/core": "workspace:^"}}));
    await writeFile(join(root, "index.html"), '<button id="open">Open</button><script type="module" src="/main.js"></script>');
    await writeFile(join(root, "main.js"), 'import "./main.css"; document.getElementById("open").addEventListener("click", () => import("./lazy.js").then(m => m.activate()));');
    await writeFile(join(root, "lazy.js"), 'import "./lazy.css"; export function activate() { document.body.classList.add("feature"); }');
    await writeFile(join(root, "main.css"), "button{color:green}");
    await writeFile(join(root, "lazy.css"), ".feature{color:blue}");
    const {build} = await import("vite");
    const {zaakiyBundleReport} = await import("@zaakiyjs/vite-plugin");
    await build({root, configFile: false, logLevel: "silent",
      plugins: [zaakiyBundleReport({budgets: {initialJS: 1}, failOnViolation: false})]});
    const output = await invoke(root, ["analyze", "routes", "--json"]);
    expect(output.code, output.stderr).toBe(0);
    const entry = JSON.parse(output.stdout).entries[0];
    expect(entry.initial.js.rawBytes).toBeGreaterThan(0);
    expect(entry.initial.css.rawBytes).toBeGreaterThan(0);
    expect(entry.async.js.rawBytes).toBeGreaterThan(0);
    expect(entry.async.css.rawBytes).toBeGreaterThan(0);
    const result = await invoke(root, ["validate", "budgets", "--json"]);
    expect(result.code, result.stderr).toBe(1);
    expect(JSON.parse(result.stdout).violations).toHaveLength(1);
  });
  it("validates declared route and chunk budgets from real Vite output, and rejects tampered route graphs", async () => {
    const root = await mkdtemp(join(tmpdir(), "zaakiy-cli-routes-"));
    roots.push(root);
    await writeFile(join(root, "package.json"), JSON.stringify({dependencies: {"@zaakiyjs/core": "workspace:^"}}));
    await writeFile(join(root, "index.html"), '<button id="open">Open</button><script type="module" src="/main.js"></script>');
    await writeFile(join(root, "main.js"), 'import "./main.css"; document.getElementById("open").addEventListener("click", () => import("./lazy.js").then(m => m.activate()));');
    await writeFile(join(root, "lazy.js"), 'import "./lazy.css"; export function activate() { document.body.classList.add("feature"); return import("./nested.js"); }');
    await writeFile(join(root, "nested.js"), 'export const nested = document.title;');
    await writeFile(join(root, "main.css"), "button{color:green}");
    await writeFile(join(root, "lazy.css"), ".feature{color:blue}");
    const {build} = await import("vite");
    const {zaakiyProductionOptimization} = await import("@zaakiyjs/vite-plugin");
    await build({root, configFile:false,logLevel:"silent",plugins:zaakiyProductionOptimization({
      enabled:true,report:{routes:[
        {name:"home",entry:"index.html",lazyModules:[]},
        {name:"nested",entry:"index.html",lazyModules:["lazy.js","nested.js"]}
      ],budgets:{maxChunkJS:0,initialJS:1},failOnViolation:false}
    })});
    const output = await invoke(root, ["analyze", "routes", "--json"]);
    expect(output.code,output.stderr).toBe(0);
    const parsed = JSON.parse(output.stdout);
    expect(parsed.schemaVersion).toBe(2);
    expect(parsed.routes[0].name).toBe("home");
    expect(parsed.routes[0].added.files).toEqual([]);
    const nested=parsed.routes[1];
    expect(nested.name).toBe("nested");
    expect(nested.added.css.rawBytes).toBeGreaterThan(0);
    expect(nested.lazyChunks).toHaveLength(2);
    const human=await invoke(root,["analyze","routes"]);
    expect(human.stdout).toContain("Route nested");
    expect(human.stdout).toContain("Additional route JS");
    const validation = await invoke(root,["validate","budgets","--json"]);
    expect(validation.code).toBe(1);
    const failures=JSON.parse(validation.stdout).violations;
    expect(failures.some((v:{scope:string;route?:string})=>v.scope==="route"&&v.route==="nested")).toBe(true);
    expect(failures.some((v:{scope:string})=>v.scope==="chunk")).toBe(true);
    // Removing a required nested parent from the declaration cannot leave the original graph valid.
    const child=parsed.assets.find((a:{sourceFile?:string})=>a.sourceFile==="nested.js");
    await writeReport(root,{...parsed,routes:[parsed.routes[0],{...nested,lazyModules:["nested.js"],lazyChunks:[child.fileName]}]});
    expect((await invoke(root,["analyze","routes"])).code).toBe(1);
    await writeReport(root,{...parsed,routes:[parsed.routes[0],{...nested,initial:parsed.routes[0].initial}]});
    expect((await invoke(root,["analyze","routes"])).code).toBe(1);
    await writeReport(root,{...parsed,schemaVersion:1});
    expect((await invoke(root,["validate","budgets"])).code).toBe(1);
  });

  it("cannot certify a route's initial budget when its declared lazy boundary has external static imports", async () => {
    const {root,report}=await fixture();
    const lazy={...report.assets.find(a=>a.fileName==="assets/lazy.js")!,sourceFile:"src/lazy.js",imports:["external-runtime"]};
    const entry={...report.entries[0],sourceFile:"index.html",unmeasuredImports:["external-runtime"]};
    const route={name:"external",entry:entry.fileName,lazyModules:["src/lazy.js"],lazyChunks:["assets/lazy.js"],
      initial:{files:Object.keys(contents),js:sum(mainJs,sharedJs,lazyJs),css:sum(mainCss,lazyCss)},
      added:entry.async,unmeasuredStaticImports:["external-runtime"]};
    const updated={...report,schemaVersion:2,assets:report.assets.map(a=>a.fileName===lazy.fileName?lazy:a),
      entries:[entry],routes:[route],budgets:{initialJS:1_000_000}};
    await writeReport(root,updated);
    const output=await invoke(root,["validate","budgets","--json"]);
    expect(output.code).toBe(1);
    const result=JSON.parse(output.stdout);
    expect(result.incompleteInitial).toBe(true);
    expect(result.unmeasuredStaticImports).toEqual([{route:"external",imports:["external-runtime"]}]);
    await writeReport(root,{...updated,routes:[{...route,unmeasuredStaticImports:[]}]});
    expect((await invoke(root,["validate","budgets"])).code).toBe(1);
  });
  it("refuses symlinked dist roots without reading through them", async () => {
    const {root} = await fixture();
    const outside = await mkdtemp(join(tmpdir(), "zaakiy-report-outside-"));
    roots.push(outside);
    await writeFile(join(outside, "zaakiy-bundle-report.json"), "{}");
    await rm(join(root, "dist"), {recursive: true});
    await symlink(outside, join(root, "dist"), "junction");
    expect((await invoke(root, ["analyze", "routes"])).code).toBe(1);
  });
});
