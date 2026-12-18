/** Production output inventory for representative independent feature entrypoints.
 * Does not replace behavior/browser/hydration certification. All bytes are actual
 * final emitted files; optional dependencies are asserted from Rollup's module graph.
 */
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import { Buffer } from 'node:buffer';
import { gzipSync, brotliCompressSync } from 'node:zlib';
import { build } from 'vite';
import { zaakiyPlugin, zaakiyBundleReport } from '../packages/vite-plugin/dist/index.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const out = resolve(process.env.ZAAKIY_BUNDLE_ARTIFACTS ?? 'benchmark-artifacts/production-feature-bundles');
const packages = ['core', 'dom', 'signals', 'router', 'forms', 'store', 'motion'];
const appHead = 'import { mount } from "@zaakiyjs/dom";\n';
const scenarios = {
  static: { source: appHead + 'mount(() => <main class="flex gap-4"><h1 title="Hello">Hello</h1></main>, document.getElementById("app")!);' },
  reactive: { source: appHead + 'import { signal } from "@zaakiyjs/signals"; const count = signal(0); mount(() => <button class="flex gap-4" onClick={() => count.value++}>Count: {count.value}</button>, document.getElementById("app")!);' },
  forms: { package: 'forms', source: appHead + 'import { createForm } from "@zaakiyjs/forms"; function App(){ const form = createForm({initialValues:{name:""}}); const field = form.field("name", {required:true}); return <button onClick={() => {field.value.value="Ada"; void field.validate();}}>Name: {field.value.value}</button>; } mount(() => <App/>, document.getElementById("app")!);' },
  store: { package: 'store', source: appHead + 'import { createStore } from "@zaakiyjs/store"; function App(){ const state = createStore({state:{count:0}, actions:({update})=>({increment:()=>update("count",value=>value+1)})}); return <button onClick={() => state.actions.increment()}>Count: {state.state.count.value}</button>; } mount(() => <App/>, document.getElementById("app")!);' },
  motion: { package: 'motion', source: appHead + 'import { animateElement } from "@zaakiyjs/motion"; import { getOwner } from "@zaakiyjs/core"; function App(){ const owner = getOwner()!; return <button onClick={(event: MouseEvent) => {animateElement(event.currentTarget as HTMLElement, {owner,keyframes:[{opacity:0},{opacity:1}]});}}>Animate</button>; } mount(() => <App/>, document.getElementById("app")!);' },
  router: { package: 'router', source: 'import {createRouter,createMemoryHistory} from "@zaakiyjs/router"; import {createOwner} from "@zaakiyjs/core"; const owner=createOwner(); const router=createRouter({owner,history:createMemoryHistory("/"),routes:[{id:"home",path:"/",adapter:{render:()=>({node:(<button onClick={() => {void router.navigate("/lazy");}}>Open lazy</button>) as unknown as Node})}},{id:"lazy",path:"/lazy",lazy:()=>import("./Lazy")} ]}); router.attachOutlet(document.getElementById("app")!); void router.start();', lazy: 'import type {PageAdapter} from "@zaakiyjs/router"; export const adapter:PageAdapter={render:()=>({node:(<p class="flex">Lazy feature</p>) as unknown as Node})};' }
};
const html = '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Fixture</title></head><body><div id="app"></div><script type="module" src="/main.tsx"></script></body></html>';
const sizes = value => { const data = Buffer.from(value); return {rawBytes:data.length,gzipBytes:gzipSync(data).length,brotliBytes:brotliCompressSync(data).length}; };
const sum = assets => assets.reduce((a,b)=>({rawBytes:a.rawBytes+b.rawBytes,gzipBytes:a.gzipBytes+b.gzipBytes,brotliBytes:a.brotliBytes+b.brotliBytes}),{rawBytes:0,gzipBytes:0,brotliBytes:0});
const isPackage = (id, name) => id.replaceAll('\\','/').includes('/packages/'+name+'/dist/');
// Fixture-specific limits in bytes, with modest headroom for toolchain variation.
// These are additional gates; no existing runtime/certification threshold changes.
const gzipLimits = {static:3200,reactive:5100,forms:10600,store:5900,motion:4000,router:10000};
const results = [];
await mkdir(out,{recursive:true});
const temporary = await mkdtemp(join(root, 'benchmarks', '.bundle-fixtures-'));
try {
  const scopes = join(temporary,'node_modules','@zaakiyjs');
  await mkdir(scopes,{recursive:true});
  for (const name of packages) await symlink(join(root,'packages',name),join(scopes,name),'junction');
  for (const [name, scenario] of Object.entries(scenarios)) {
    const fixture = join(temporary,name);
    await mkdir(fixture,{recursive:true});
    await writeFile(join(fixture,'index.html'),html);
    await writeFile(join(fixture,'main.tsx'),scenario.source);
    if(scenario.lazy) await writeFile(join(fixture,'Lazy.tsx'),scenario.lazy);
    const product = await build({root:fixture,configFile:false,logLevel:'silent',plugins:[zaakiyPlugin(),zaakiyBundleReport({budgets:{initialJSGzip:gzipLimits[name],totalJSGzip:gzipLimits[name]+(name==='router'?300:0),initialCSSGzip:700,totalCSSGzip:700}})],build:{write:false,emptyOutDir:false}});
    if(Array.isArray(product)) throw new Error('Unexpected multiple Vite outputs');
    const assets = product.output;
    const chunks = assets.filter(x=>x.type==='chunk');
    const css = assets.filter(x=>x.type==='asset'&&x.fileName.endsWith('.css'));
    const entry = chunks.find(x=>x.isEntry);
    if(!entry || chunks.filter(x=>x.isEntry).length!==1) throw new Error('Expected one entry for '+name);
    const seen = new Set();
    const visit = file => { if(seen.has(file)) return; const chunk=chunks.find(x=>x.fileName===file); if(!chunk) throw new Error('Missing chunk '+file); seen.add(file); chunk.imports.forEach(visit); };
    visit(entry.fileName);
    const initial = chunks.filter(x=>seen.has(x.fileName));
    const lazy = chunks.filter(x=>!seen.has(x.fileName));
    const modules = chunks.flatMap(x=>Object.keys(x.modules));
    for (const optional of ['router','forms','store','motion']) {
      const present = modules.some(id=>isPackage(id,optional));
      if(optional===scenario.package ? !present : present) throw new Error('Unexpected '+optional+' dependency in '+name+': '+present);
    }
    if(name==='router' && (!lazy.some(x=>Object.keys(x.modules).some(id=>id.replaceAll('\\','/').endsWith('/Lazy.tsx'))) || initial.some(x=>Object.keys(x.modules).some(id=>id.replaceAll('\\','/').endsWith('/Lazy.tsx'))))) throw new Error('Lazy route leaked into initial dependency graph');
    const record={scenario:name,initialJS:sum(initial.map(x=>sizes(x.code))),asyncJS:sum(lazy.map(x=>sizes(x.code))),totalJS:sum(chunks.map(x=>sizes(x.code))),totalCSS:sum(css.map(x=>sizes(x.source))),chunks:chunks.map(x=>({name:x.fileName,initial:seen.has(x.fileName),...sizes(x.code)})).sort((a,b)=>a.name.localeCompare(b.name))};
    const reportAsset=assets.find(x=>x.type==='asset'&&x.fileName==='zaakiy-bundle-report.json');
    if(!reportAsset) throw new Error('Missing bundle report for '+name);
    const report=JSON.parse(String(reportAsset.source));
    if(report.entries.length!==1 || report.violations.length || JSON.stringify(report.entries[0].initial.js)!==JSON.stringify(record.initialJS) || JSON.stringify(report.entries[0].async.js)!==JSON.stringify(record.asyncJS) || JSON.stringify(report.totals.css)!==JSON.stringify(record.totalCSS)) throw new Error('Bundle report differs from independent verification for '+name);
    await writeFile(join(out,name+'.json'),String(reportAsset.source));
    if(name==='router'){
      // Keep the original 10,000 B shell gate above. This independent build
      // also checks the full route payload against the existing 10,300 B total
      // limit, including the explicitly requested lazy module and its closure.
      const routeProduct=await build({root:fixture,configFile:false,logLevel:'silent',
        plugins:[zaakiyPlugin(),zaakiyBundleReport({
          routes:[{name:'home',entry:'index.html',lazyModules:[]},{name:'lazy',entry:'index.html',lazyModules:['Lazy.tsx']}],
          budgets:{initialJSGzip:gzipLimits.router+300,totalJSGzip:gzipLimits.router+300,initialCSSGzip:700,totalCSSGzip:700,maxChunkJSGzip:gzipLimits.router}
        })],build:{write:false,emptyOutDir:false}});
      if(Array.isArray(routeProduct))throw Error('Unexpected multiple route outputs');
      const routeAsset=routeProduct.output.find(x=>x.type==='asset'&&x.fileName==='zaakiy-bundle-report.json');
      if(!routeAsset)throw Error('Missing explicit route report');
      const routeReport=JSON.parse(String(routeAsset.source));
      const home=routeReport.routes.find(route=>route.name==='home');
      const deferred=routeReport.routes.find(route=>route.name==='lazy');
      if(routeReport.schemaVersion!==2||!home||!deferred||routeReport.violations.length||
        JSON.stringify(home.initial.js)!==JSON.stringify(record.initialJS)||
        JSON.stringify(deferred.added.js)!==JSON.stringify(record.asyncJS)||
        JSON.stringify(deferred.initial.js)!==JSON.stringify(record.totalJS)||
        !routeReport.sharedRouteAssets.some(asset=>asset.fileName===entry.fileName&&asset.routes.length===2))
        throw Error('Explicit route report differs from independent fixture closure');
      await writeFile(join(out,'router-routes.json'),String(routeAsset.source));
    }
    results.push(record);
    process.stdout.write(JSON.stringify(record)+'\n');
  }
  await writeFile(join(out,'feature-bundles.json'),JSON.stringify({schemaVersion:1,notes:'Actual standalone Vite assets; CSS total includes global utility stylesheet. Independent feature fixtures are not equal workloads or browser performance claims. SSR is measured separately by the actual H4 compiler-backed hydration reference and clean app build.',results},null,2)+'\n');
} finally { await rm(temporary,{recursive:true,force:true}); }
