import { Buffer } from "node:buffer";
import path from 'node:path';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import z from 'node:zlib';
import { createHash } from 'node:crypto';
const root = path.resolve(process.argv[2] || 'portfolio');
const require = createRequire(path.join(root,'package.json'));
const { build } = await import(require.resolve('vite'));
const { decode } = require(path.join(root,'node_modules/.pnpm/@jridgewell+sourcemap-codec@1.6.0/node_modules/@jridgewell/sourcemap-codec'));
const report = { root: path.basename(root), files: [], modules: [], mapped: [], sourceMapping: {} };
const clean = id => id.replaceAll(root+'/', '').replaceAll(root,'');
const bytes = value => Buffer.byteLength(value);
const size = value => ({raw:bytes(value),gzip:z.gzipSync(value).length,brotli:z.brotliCompressSync(value).length});
let chunkData=[];
await build({
 root,
 configFile:path.join(root,'vite.config.ts'),
 build:{sourcemap:'hidden',write:false},
 plugins:[
 {name:'benchmark-portfolio-module-attribution',enforce:'post',generateBundle:{order:'post',handler(_options,bundle) {
  for(const entry of Object.values(bundle)) {
   if(entry.type==='asset') { if(/\.css$/.test(entry.fileName)) report.files.push({file:entry.fileName, ...size(entry.source)}); continue;}
   const sha256=createHash('sha256').update(entry.code).digest('hex');
   report.files.push({file:entry.fileName, sha256, ...size(entry.code),entry:entry.isEntry,imports:entry.imports,dynamicImports:entry.dynamicImports,css:[...(entry.viteMetadata?.importedCss || [])]});
   for(const [id,m] of Object.entries(entry.modules)) report.modules.push({id:clean(id),chunk:entry.fileName,originalLength:m.originalLength,renderedLength:m.renderedLength,renderedExports:m.renderedExports,removedExports:m.removedExports, transformedBytes:this.getModuleInfo(id)?.code ? bytes(this.getModuleInfo(id).code) : null});
   if(entry.map) chunkData.push({file:entry.fileName,code:entry.code,map:entry.map});
  }
 }}}
 ]
});
for (const {file,code,map} of chunkData){
 const lines = code.split('\n');
 const segments=decode(map.mappings);
 const grouped=new Map();
 let unmapped='';
 let mapped=0;
 let total=0;
 for(let i=0;i<lines.length;i++){
  const line=lines[i]; const items=segments[i]||[];
  if(!items.length){unmapped+=line;total+=bytes(line);continue;}
  if(items[0][0]>0){unmapped+=line.slice(0,items[0][0]);total+=bytes(line.slice(0,items[0][0]));}
  for(let k=0;k<items.length;k++){
   const [start,source]=items[k], end=items[k+1]?.[0] ?? line.length;
   const text=line.slice(start,end); total+=bytes(text);
   if(source===undefined){unmapped+=text;continue;}
   const sourceId=map.sources[source];
   grouped.set(sourceId,(grouped.get(sourceId)||'')+text);
   mapped+=bytes(text);
  }
 }
 for(const [source,value] of grouped) {
  const raw=map.sourcesContent?.[map.sources.indexOf(source)];
  report.mapped.push({id:source,chunk:file,sourceBytes:raw===null||raw===undefined?null:bytes(raw),minifiedEstimatedBytes:bytes(value),isolatedGzipEstimate:z.gzipSync(value).length,isolatedBrotliEstimate:z.brotliCompressSync(value).length});
 }
 report.sourceMapping[file]={mapped,unmapped:bytes(code)-mapped,total,actualCodeBytes:bytes(code),coverage:mapped/bytes(code)};
}
report.files.sort((a,b)=>b.raw-a.raw);
report.modules.sort((a,b)=>b.renderedLength-a.renderedLength);
report.mapped.sort((a,b)=>b.minifiedEstimatedBytes-a.minifiedEstimatedBytes);
await fs.writeFile(path.resolve(process.argv[3] || path.join(root,'..',path.basename(root)+'-attribution.json')), JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({files:report.files,sourceMapping:report.sourceMapping,topModuleRendered:report.modules.slice(0,25).map(({id,renderedLength,originalLength})=>({id,renderedLength,originalLength})),topMapped:report.mapped.slice(0,30)},null,2));
