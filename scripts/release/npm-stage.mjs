import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { basename, delimiter, isAbsolute, join } from "node:path";
import { createHash } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
const assert=(condition,message)=>{if(!condition)throw new Error(message);};
export function validateArtifacts(plan,report,dir,expectedSha){
  assert(/^[a-f0-9]{40}$/.test(expectedSha),"Invalid release SHA");
  assert(plan.schema==="zaakiy.release/1" && report.validated && report.licenseApproved &&
    report.releaseBlockers.length===0 && report.packedConsumption && report.licenseFilesVerified===report.internalPackageCount,
    "Strict packed-consumer certification required");
  const selected=new Set(), result=[];
  const tag=plan.channel==="stable"?"latest":plan.channel;
  assert(["alpha","beta","gamma","rc","latest"].includes(tag),"Unknown release channel");
  for(const release of plan.releases){
    const {name,version}=release, artifact=report.archives?.[name];
    assert(/^@zaakiyjs\/[a-z0-9-]+$/.test(name) && /^\d+\.\d+\.\d+(?:-(?:alpha|beta|gamma|rc)\.\d+)?$/.test(version) &&
      !selected.has(name) && release.tag===tag && (tag==="latest"?!version.includes("-"):version.includes("-"+tag+".")),
      "Invalid or duplicate release: "+name);
    assert(artifact && /^[a-zA-Z0-9.-]+\.tgz$/.test(artifact.filename) && !artifact.filename.startsWith("."),"Missing safe archive filename for "+name);
    const path=join(dir,artifact.filename), bytes=readFileSync(path);
    assert(createHash("sha256").update(bytes).digest("hex")===artifact.sha256 &&
      "sha512-"+createHash("sha512").update(bytes).digest("base64")===artifact.integrity,"Artifact digest mismatch: "+name);
    const p=JSON.parse(execFileSync("tar",["-xOzf",path,"package/package.json"],{encoding:"utf8"}));
    assert(p.name===name && p.version===version && p.license==="MIT" && p.publishConfig?.access==="public","Packed manifest mismatch: "+name);
    selected.add(name);result.push({name,version,tag,path,integrity:artifact.integrity,dependencies:{...p.dependencies,...p.optionalDependencies,...p.peerDependencies}});
  }
  assert(result.length>0,"Empty publication plan");
  const index=new Map(result.map((p,i)=>[p.name,i]));
  for(const [i,p] of result.entries()){
    p.internalDependencies=[];
    for(const [dep,range] of Object.entries(p.dependencies)){
      if(!dep.startsWith("@zaakiyjs/"))continue;
      assert(/^@zaakiyjs\/[a-z0-9-]+$/.test(dep),"Unsafe dependency name");
      const manifest=JSON.parse(readFileSync(join("packages",dep.slice("@zaakiyjs/".length),"package.json"),"utf8"));
      assert(range==="^"+manifest.version,"Packed dependency range differs from workspace: "+p.name+" -> "+dep);
      if(index.has(dep))assert(index.get(dep)<i && result[index.get(dep)].version===manifest.version,"Dependency order/version mismatch "+p.name+" -> "+dep);
      else p.internalDependencies.push({name:dep,version:manifest.version});
    }
  }
  return result;
}
// Resolve the installed npm JavaScript entrypoint, not a shell wrapper. The
// Windows npm.cmd launcher is not a native executable. Only absolute PATH
// entries and the standard npm installation layout are supported.
export function resolveNpmCli(searchPath=process.env.PATH ?? ""){
  const windows=process.platform==="win32";
  const file=windows?"npm.cmd":"npm";
  const regularFile=path=>existsSync(path) && statSync(path).isFile();
  const cliAt=dir=>join(dir,"node_modules","npm","bin","npm-cli.js");
  for(const raw of searchPath.split(delimiter)){
    const dir=raw.replace(/^"(.*)"$/,"$1");
    if(!isAbsolute(dir))continue;
    const launcher=join(dir,file);
    if(!regularFile(launcher))continue;
    if(!windows){
      const cli=realpathSync(launcher);
      assert(basename(cli)==="npm-cli.js","Unsupported npm launcher; install npm using the official Node distribution");
      return cli;
    }
    const bundled=cliAt(dir);
    assert(regularFile(bundled),"Unsupported npm.cmd layout; install npm using the official Node distribution");
    // Official Windows npm launchers may delegate to the global npm prefix
    // after an npm install -g npm. Match that resolution without cmd.exe.
    const prefixHelper=join(dir,"node_modules","npm","bin","npm-prefix.js");
    if(regularFile(prefixHelper)){
      const prefix=execFileSync(process.execPath,[prefixHelper],{encoding:"utf8",stdio:["ignore","pipe","pipe"],timeout:15000}).trim();
      assert(isAbsolute(prefix) && !/[\r\n]/.test(prefix),"Invalid npm global prefix");
      const globalCli=cliAt(prefix);
      if(regularFile(globalCli))return realpathSync(globalCli);
    }
    return realpathSync(bundled);
  }
  throw Error("npm CLI not found on absolute PATH entries; stop and review");
}
export function runNpm(args,{cli=resolveNpmCli(),stdio=["ignore","pipe","pipe"],spawn=spawnSync}={}){
  const result=spawn(process.execPath,[cli,...args],{encoding:"utf8",stdio,shell:false});
  assert(!result.error && !result.signal && Number.isInteger(result.status),
    "npm subprocess failed to launch or was interrupted; stop and review");
  return result;
}
function successfulNpm(args,run){
  const r=run(args);
  assert(r.status===0,"npm command failed; stop and review");
  return r.stdout ?? "";
}
export function registryIntegrity(p,run=runNpm){
  const r=run(["view",p.name+"@"+p.version,"dist.integrity","--json","--registry=https://registry.npmjs.org/"]);
  assert(!r.error && !r.signal && Number.isInteger(r.status),"Registry subprocess failed; stop and review");
  const stdout=(r.stdout ?? "").trim(), stderr=r.stderr ?? "";
  if(r.status===0){
    assert(stdout,"Registry returned no integrity for "+p.name);
    const integrity=JSON.parse(stdout);
    assert(typeof integrity==="string" && integrity.trim(),"Invalid registry integrity for "+p.name);
    return integrity;
  }
  // Only a structured npm E404 or an exact npm error-code line establishes
  // absence. Do not reinterpret ENOENT, DNS, auth, timeout or malformed JSON.
  if(stdout){
    let response;
    try{response=JSON.parse(stdout);}catch{throw Error("Malformed registry error for "+p.name+"; stop and review");}
    if(response?.error?.code==="E404" && !/^npm (?:error|ERR!) code (?!E404\s*$)\S+/mi.test(stderr))return null;
  }else if(/^npm (?:error|ERR!) code E404\s*$/mi.test(stderr) &&
    !/^npm (?:error|ERR!) code (?!E404\s*$)\S+/mi.test(stderr))return null;
  throw Error("Registry lookup failed for "+p.name+"; stop and review");
}
export function preflightPublication(selected,run=runNpm){
  const existing=new Map(), required=new Map();
  for(const p of selected){
    const integrity=registryIntegrity(p,run);
    assert(!integrity || integrity===p.integrity,"Existing version has different artifact bytes; reconcile before publishing: "+p.name);
    existing.set(p.name,Boolean(integrity));
    for(const dep of p.internalDependencies)required.set(dep.name+"@"+dep.version,dep);
  }
  for(const dep of required.values())assert(registryIntegrity(dep,run),"Required internal version not on registry: "+dep.name+"@"+dep.version);
  return existing;
}
export function publishPackage(p,run=runNpm){
  const r=run(["publish",p.path,"--access","public","--tag",p.tag,"--registry=https://registry.npmjs.org/"],{stdio:"inherit"});
  assert(!r.error && !r.signal && r.status===0,"Publishing failed or outcome uncertain for "+p.name+"; reconcile before retrying");
}
export function ensureDistTag(p,run=runNpm){
  const r=run(["dist-tag","add",p.name+"@"+p.version,p.tag,"--registry=https://registry.npmjs.org/"],{stdio:"inherit"});
  assert(!r.error && !r.signal && r.status===0,"Dist-tag repair failed or outcome uncertain for "+p.name+"; reconcile before retrying");
}
function main(){
  const mode=process.argv[2], dir=process.argv[3], expected=process.env.RELEASE_SHA;
  assert(["dry-run","publish","verify"].includes(mode) && dir,"Expected dry-run, publish or verify and artifact directory");
  assert(execFileSync("git",["rev-parse","HEAD"],{encoding:"utf8"}).trim()===expected,"Wrong source commit");
  const plan=JSON.parse(readFileSync(".release/manifest.json","utf8"));
  const report=JSON.parse(readFileSync(join(dir,"packed-consumer-report.json"),"utf8"));
  const selected=validateArtifacts(plan,report,join(dir,"archives"),expected);
  if(mode==="publish")assert(process.env.NPM_PUBLISH_AUTHORIZED==="true","Publishing not authorized");
  const cli=mode==="dry-run"?undefined:resolveNpmCli();
  const run=(args,options={})=>runNpm(args,{...options,cli});
  const existing=new Map();
  if(mode==="publish"){
    assert(successfulNpm(["--version"],run).trim()==="12.2.3","Publishing requires npm 12.2.3");
    // Preflight the full dependency-ordered plan before any registry mutation.
    for(const [name,published] of preflightPublication(selected,run))existing.set(name,published);
  }
  for(const p of selected){
    if(mode==="dry-run"){console.log("READY "+p.name+"@"+p.version+" tag="+p.tag);continue;}
    const integrity=registryIntegrity(p,run);
    if(mode==="verify"){
      assert(integrity===p.integrity,"Published integrity mismatch or missing "+p.name);
      const tags=JSON.parse(successfulNpm(["view",p.name,"dist-tags","--json","--registry=https://registry.npmjs.org/"],run));
      assert(tags[p.tag]===p.version,"Registry tag mismatch for "+p.name);
      console.log("VERIFIED "+p.name+"@"+p.version);
      continue;
    }
    // Never retry an uncertain publish or overwrite an existing version.
    if(existing.get(p.name)){
      assert(integrity===p.integrity,"Existing version integrity changed during release: "+p.name);
      ensureDistTag(p,run);
      console.log("SKIPPED "+p.name+"@"+p.version+"; exact registry integrity match, dist-tag verified");continue;
    }
    assert(!integrity,"Version appeared after preflight; reconcile before publishing: "+p.name);
    publishPackage(p,run);
    console.log("PUBLISHED "+p.name+"@"+p.version);
  }
}
if(process.argv[1] && fileURLToPath(import.meta.url)===process.argv[1])main();
