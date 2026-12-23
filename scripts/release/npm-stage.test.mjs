import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { validateArtifacts, resolveNpmCli, runNpm, registryIntegrity, preflightPublication, publishPackage, ensureDistTag } from "./npm-stage.mjs";
const sha="a".repeat(40), name="@zaakiyjs/signals";
function fixture(fn){
  const dir=mkdtempSync(join(tmpdir(),"zaakiy-stage-test-"));
  try{
    mkdirSync(join(dir,"package"));
    const pkg={name,version:"0.1.0-beta.0",license:"MIT",publishConfig:{access:"public"}};
    writeFileSync(join(dir,"package","package.json"),JSON.stringify(pkg));
    const filename="zaakiyjs-signals-0.1.0-beta.0.tgz", path=join(dir,filename);
    execFileSync("tar",["-czf",path,"-C",dir,"package"]);
    const bytes=readFileSync(path);
    const plan={schema:"zaakiy.release/1",channel:"beta",releases:[{name,version:pkg.version,tag:"beta"}]};
    const report={validated:true,licenseApproved:true,packedConsumption:true,releaseBlockers:[],licenseFilesVerified:1,internalPackageCount:1,archives:{[name]:{filename,sha256:createHash("sha256").update(bytes).digest("hex"),integrity:"sha512-"+createHash("sha512").update(bytes).digest("base64")}}};
    fn({dir,path,plan,report});
  }finally{rmSync(dir,{recursive:true,force:true});}
}
test("only certified exact tarball with explicit channel is accepted",()=>fixture(({dir,plan,report})=>{
  const out=validateArtifacts(plan,report,dir,sha);
  assert.equal(out.length,1);assert.equal(out[0].tag,"beta");
  assert.equal(out[0].integrity,report.archives[name].integrity);
}));
test("tampered bytes and invalid certification fail closed",()=>fixture(({dir,path,plan,report})=>{
  report.releaseBlockers=["unresolved"];assert.throws(()=>validateArtifacts(plan,report,dir,sha));
  report.releaseBlockers=[];writeFileSync(path,"tampered");
  assert.throws(()=>validateArtifacts(plan,report,dir,sha),/digest mismatch/);
}));
test("duplicate package, incorrect dist tag, and archive traversal rejected",()=>fixture(({dir,plan,report})=>{
  plan.releases.push({...plan.releases[0]});assert.throws(()=>validateArtifacts(plan,report,dir,sha),/duplicate/);
  plan.releases.pop();plan.releases[0].tag="latest";assert.throws(()=>validateArtifacts(plan,report,dir,sha));
  plan.releases[0].tag="beta";report.archives[name].filename="../unsafe.tgz";
  assert.throws(()=>validateArtifacts(plan,report,dir,sha),/safe archive/);
}));

test("real installed npm CLI runs through Node without a shell on this platform",()=>{
  const cli=resolveNpmCli();
  const r=runNpm(["--version"],{cli});
  assert.equal(r.status,0);
  assert.match(r.stdout.trim(),/^\d+\.\d+\.\d+(?:[-+].*)?$/);
});
test("resolve standard npm installation and preserve literal argv in paths with spaces and metacharacters",()=>{
  const root=mkdtempSync(join(tmpdir(),"zaakiy npm & fixture-"));
  try{
    const bin=join(root,"node_modules","npm","bin");
    mkdirSync(bin,{recursive:true});
    const cli=join(bin,"npm-cli.js");
    writeFileSync(cli,"console.log(JSON.stringify(process.argv.slice(2)));");
    if(process.platform==="win32")writeFileSync(join(root,"npm.cmd"),"@exit /b 99");
    else symlinkSync(cli,join(root,"npm"));
    const found=resolveNpmCli(root);
    const args=["stage","publish",join(root,"a & b.tgz"),"--tag","beta"];
    const r=runNpm(args,{cli:found});
    assert.equal(r.status,0);
    assert.deepEqual(JSON.parse(r.stdout),args);
    assert.throws(()=>resolveNpmCli(join(root,"missing")),/npm CLI not found/);
    if(process.platform==="win32"){
      const global=join(root,"global prefix"), globalBin=join(global,"node_modules","npm","bin");
      mkdirSync(globalBin,{recursive:true});
      writeFileSync(join(globalBin,"npm-cli.js"),"console.log('global npm');");
      writeFileSync(join(bin,"npm-prefix.js"),"console.log("+JSON.stringify(global)+");");
      assert.equal(runNpm([],{cli:resolveNpmCli(root)}).stdout.trim(),"global npm");
    }
  }finally{rmSync(root,{recursive:true,force:true});}
});
test("subprocess launch failure, signals and missing status fail closed without reading undefined outputs",()=>{
  for(const result of [{error:Error("ENOENT"),status:null},{status:null,signal:"SIGTERM"},{status:undefined}]){
    assert.throws(()=>runNpm(["--version"],{cli:"unused",spawn:()=>result}),/failed to launch or was interrupted/);
    assert.throws(()=>registryIntegrity({name,version:"0.1.0-beta.0"},()=>result),/subprocess failed/);
  }
});
test("registry preflight recognizes only genuine E404 and rejects ambiguous failures",()=>{
  const p={name,version:"0.1.0-beta.0"};
  const integrity="sha512-fixture";
  assert.equal(registryIntegrity(p,()=>({status:0,stdout:JSON.stringify(integrity)})),integrity);
  assert.equal(registryIntegrity(p,()=>({status:1,stdout:JSON.stringify({error:{code:"E404"}}),stderr:"npm error code E404\n"})),null);
  assert.equal(registryIntegrity(p,()=>({status:1,stderr:"npm ERR! code E404\n"})),null);
  for(const r of [
    {status:1},{status:1,stderr:"npm error code ENOTFOUND\n"},
    {status:1,stderr:"npm error code E401\n"},
    {status:1,stdout:"broken E404",stderr:"npm error code E404"},
    {status:1,stdout:JSON.stringify({error:{code:"E404"}}),stderr:"npm error code E403"},
    {status:1,stdout:JSON.stringify({error:{code:"E401",summary:"mentions E404"}})},
    {status:1,stderr:"message mentions E404"},
    {status:0,stdout:""},{status:0,stdout:"null"},{status:0,stdout:"{}"},{status:0,stdout:'""'}
  ])assert.throws(()=>registryIntegrity(p,()=>r));
});
test("publishing forwards the exact archive and tag and rejects uncertain outcomes",()=>{
  const p={name,path:join(tmpdir(),"exact archive.tgz"),tag:"beta"};
  const calls=[];
  const fake=(args,options)=>{calls.push({args,options});return {status:1};};
  assert.throws(()=>publishPackage(p,fake),/reconcile before retrying/);
  assert.deepEqual(calls,[{args:["publish",p.path,"--access","public","--tag","beta","--registry=https://registry.npmjs.org/"],options:{stdio:"inherit"}}]);
  assert.doesNotThrow(()=>publishPackage(p,()=>({status:0})));
});
test("recovery repairs only the dist-tag after an exact artifact integrity match",()=>{
  const p={name,version:"0.1.0-beta.0",tag:"beta"},calls=[];
  assert.throws(()=>ensureDistTag(p,args=>{calls.push(args);return {status:1};}),/Dist-tag repair failed/);
  assert.deepEqual(calls,[["dist-tag","add",name+"@"+p.version,"beta","--registry=https://registry.npmjs.org/"]]);
});
test("publishing preflights all versions and internal dependencies before any registry write",()=>{
  const p={name,version:"0.1.0-beta.0",integrity:"sha512-exact",internalDependencies:[{name:"@zaakiyjs/core",version:"0.1.0-beta.0"}]};
  const calls=[];
  const run=args=>{calls.push(args);const target=args[1];return {status:0,stdout:JSON.stringify(target.includes("signals")?p.integrity:"sha512-dependency")};};
  assert.deepEqual([...preflightPublication([p],run)],[ [name,true] ]);
  assert.deepEqual(calls.map(args=>args[1]),[name+"@"+p.version,"@zaakiyjs/core@0.1.0-beta.0"]);
  assert.throws(()=>preflightPublication([{...p,integrity:"sha512-different"}],run),/different artifact bytes/);
  assert.throws(()=>preflightPublication([{...p,internalDependencies:[{name:"@zaakiyjs/core",version:"0.1.0-beta.0"}]}],()=>({status:1,stderr:"npm error code E404\n"})),/Required internal version not on registry/);
});
