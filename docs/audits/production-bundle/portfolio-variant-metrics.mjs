import fs from "node:fs";
const report=JSON.parse(fs.readFileSync(process.argv[2],"utf8"));
const assets=Object.fromEntries(report.files.map(x=>[x.file,x]));
const entry=report.files.find(x=>x.entry);
const css=report.files.filter(x=>x.file.endsWith(".css"));
function sum(xs){return xs.reduce((s,a)=>{for(const k of ['raw','gzip','brotli'])s[k]+=a[k]||0;return s;},{raw:0,gzip:0,brotli:0})}
function closure(files){
  const found=new Set();
  const visit=f=>{if(found.has(f))return;let asset=assets[f];if(!asset)return;found.add(f);for(const dependency of asset.imports||[])visit(dependency);for(const style of asset.css||[])visit(style);}; 
  for(const f of files)visit(f);
  return [...found].map(f=>assets[f]);
}
const scenarios={Home:[entry.file],...Object.fromEntries([...new Set(entry.dynamicImports||[])].map(x=>[x.match(/assets\/([^/]+)-[a-zA-Z0-9_\-]+\.js$/)?.[1]??x,[entry.file,x]]))};
const routeMetrics=Object.fromEntries(Object.entries(scenarios).map(([name,files])=>{const reachable=closure([...files,...css.filter(s=>s.file.endsWith("/zaakiy-styles.css")).map(x=>x.file)]);return [name,{javascript:sum(reachable.filter(x=>x.file.endsWith(".js"))),css:sum(reachable.filter(x=>x.file.endsWith(".css"))),combined:sum(reachable),files:reachable.map(x=>x.file)}]}));
const total={javascript:sum(report.files.filter(x=>x.file.endsWith(".js"))),css:sum(css),combined:sum(report.files)};
console.log(JSON.stringify({routeMetrics,total},null,2));
