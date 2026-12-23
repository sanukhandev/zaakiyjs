import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { URL } from "node:url";
import { validatePushRuns, validateCorrection, certifyRelease } from "./release-ci.mjs";

const source="a".repeat(40), release="b".repeat(40), current="c".repeat(40), prHead="d".repeat(40), correctionHead="e".repeat(40);
const workflow = name => ".github/workflows/" + name + ".yml";
const mandatory=["quality","release-hardening","production-benchmark","m1-browser-matrix","cli-generated-app-acceptance"];
const run=(name,sha=release,extra={})=>({path:workflow(name),head_sha:sha,head_branch:"main",event:"push",run_number:1,run_attempt:1,id:1,status:"completed",conclusion:"success",...extra});
const pages=runs=>[{total_count:runs.length,workflow_runs:runs}];
const good=sha=>mandatory.map(name=>run(name,sha));
test("passes all mandatory gates and reports only exact retired workflow exception",()=>{
  const result=validatePushRuns(pages([...good(release),run("h4-hydration-locks",release,{conclusion:"failure"}),run("npm-publish",release,{status:"in_progress",conclusion:null}),run("release-prepare",release,{status:"in_progress",conclusion:null})]),release);
  assert.equal(result.passed.length,5);
  assert.equal(result.ignored.length,3);
  assert.throws(()=>validatePushRuns(pages([...good(release),run("h4-hydration-reference",release,{conclusion:"failure"})]),release),/h4-hydration-reference/);
});
test("rejects missing, pending, failed, skipped and incomplete push evidence",()=>{
  assert.throws(()=>validatePushRuns(pages(good(release).slice(1)),release),/missing:.*quality/);
  for(const conclusion of ["failure","skipped","cancelled",null]){
    assert.throws(()=>validatePushRuns(pages([...good(release).slice(1),run("quality",release,{conclusion,status:conclusion?"completed":"in_progress"})]),release),/not passed:.*quality/);
  }
  assert.throws(()=>validatePushRuns([{total_count:6,workflow_runs:good(release)}],release),/Incomplete workflow evidence/);
  assert.throws(()=>validatePushRuns(pages(good(current)),release),/Nonmatching workflow evidence/);
});
test("selects latest run and latest attempt rather than any historical success",()=>{
  const old=run("quality",release,{run_number:1,conclusion:"failure"});
  assert.equal(validatePushRuns(pages([...good(release).slice(1),old,run("quality",release,{run_number:2})]),release).passed.length,5);
  assert.throws(()=>validatePushRuns(pages([...good(release),run("quality",release,{run_attempt:2,conclusion:"failure"})]),release),/quality/);
});
test("allow only exact reviewed CI correction paths",()=>{
  validateCorrection([workflow("npm-publish"),workflow("h4-hydration-locks"),"scripts/release/release-ci.mjs","docs/releasing/independent-npm.md"],"ci(release): repair gate");
  for(const path of ["packages/core/src/index.ts","packages/core/package.json","pnpm-lock.yaml","package.json",".release/manifest.json",workflow("quality"),"scripts/release/verify-packages.mjs","scripts/release/npm-stage.mjs"])assert.throws(()=>validateCorrection([path],"ci: repair"),/Non-release-control/);
  assert.throws(()=>validateCorrection([workflow("npm-publish")],"fix: repair"),/Only explicitly classified/);
});
const hardeningBefore = "name: Release Hardening\npermissions:\n  contents: read\njobs:\n  security-accessibility:\n    name: release / csp-axe-heap\n    # Stable native browser image during Ubuntu 26.04 latest migration.\n    runs-on: ubuntu-24.04\n    timeout-minutes: 55\n    steps:\n      - run: bash scripts/ci/install-playwright-browsers.sh\n      - run: python3 tests/release/browser_audit.py --base-url http://127.0.0.1:4189\n";
const hardeningAfter = "name: Release Hardening\npermissions:\n  contents: read\njobs:\n  security-accessibility:\n    name: release / csp-axe-heap\n    # Stable native browser image during Ubuntu 26.04 latest migration.\n    runs-on: ubuntu-24.04\n    # Use the verified Playwright image with native WebKit libraries preinstalled.\n    container:\n      image: mcr.microsoft.com/playwright/python:v1.64.1-noble@sha256:330d401ae23c905896a0c26c66c36fc971b621519e7b11b435a8328d7bf6e031\n    timeout-minutes: 55\n    steps:\n      - run: bash scripts/ci/install-playwright-browsers.sh\n      - run: python3 tests/release/browser_audit.py --base-url http://127.0.0.1:4189\n";
test("allows only the exact digest-pinned Release Hardening container migration",()=>{
  const path=workflow("release-hardening");
  validateCorrection([path],"ci(release): migrate browser environment",{before:hardeningBefore,after:hardeningAfter});
  assert.throws(()=>validateCorrection([path],"ci: migrate"),/exact pinned browser container migration/);
  for(const after of [
    hardeningBefore,
    hardeningAfter.replace("@sha256:330d401ae23c905896a0c26c66c36fc971b621519e7b11b435a8328d7bf6e031",""),
    hardeningAfter.replace("contents: read","contents: write"),
    hardeningAfter.replace("timeout-minutes: 55","timeout-minutes: 1"),
    hardeningAfter.replace("python3 tests/release/browser_audit.py","echo skipped"),
    hardeningAfter.replace("    steps:","    if: false\n    steps:"),
    hardeningAfter.replace("      - run: bash scripts/ci/install-playwright-browsers.sh\n",""),
    ""
  ]) assert.throws(()=>validateCorrection([path],"ci: migrate",{before:hardeningBefore,after}),/exact pinned browser container migration/);
});
const stagePath="scripts/release/npm-stage.mjs", stageTestPath="scripts/release/npm-stage.test.mjs";
const stagingChange={
  [stagePath]:{before:"4d424dc8231e8246a9e8e8deac9b87c2623e9721",after:"4e57fd05393d26791e6401a1c7946fca427642f9"},
  [stageTestPath]:{before:"831fe9e564308bd9a2001c18ad616f84e95aea2e",after:"7e4a8d94d8d7d7e2c0c5de56f2f1799c46337ad0"}
};
test("accept only the exact staging transport and regression-test blob pair",()=>{
  const paths=[stagePath,stageTestPath];
  validateCorrection(paths,"ci(release): portable npm",undefined,stagingChange);
  assert.throws(()=>validateCorrection(paths,"ci: repair"),/exact reviewed script/);
  assert.throws(()=>validateCorrection([stagePath],"ci: repair",undefined,stagingChange),/exact reviewed script/);
  assert.throws(()=>validateCorrection(paths,"ci: repair",undefined,{...stagingChange,[stagePath]:{...stagingChange[stagePath],after:"f".repeat(40)}}),/exact reviewed script/);
  assert.throws(()=>validateCorrection([...paths,"scripts/release/verify-packages.mjs"],"ci: repair",undefined,stagingChange),/Non-release-control/);
});
function fixture({corrected=true, changedPath=workflow("npm-publish"), changedPaths=[changedPath], title="ci(release): repair", badTree=false, failedPolicy=false, badPush=false, moved=false, wrongSource=false, hardeningAfterOverride=hardeningAfter, stagingOverride=stagingChange}={}){
  const head=corrected?current:release;
  const trees={[release]:"original-tree",[prHead]:"original-tree",[current]:"correction-tree",[correctionHead]:badTree?"wrong-tree":"correction-tree"};
  const git=args=>{
    if(args[0]==="rev-list")return (corrected?[release,current]:[release]).join("\n")+"\n";
    if(args[0]==="diff")return changedPaths.join("\0")+"\0";
    if(args[0]==="rev-parse" && args[1].includes(":")){
      const [commit,path]=args[1].split(":");
      return stagingOverride[path][commit===current?"after":"before"]+"\n";
    }
    if(args[0]==="show"){
      assert.ok(args[1].endsWith(":"+workflow("release-hardening")));
      return args[1].startsWith(current+":")?hardeningAfterOverride:hardeningBefore;
    }
    if(args[1]==="HEAD")return head+"\n";
    if(args[1]===release+"^1")return (wrongSource?current:source)+"\n";
    if(args[1].endsWith("^{tree}"))return trees[args[1].slice(0,-7)]+"\n";
    throw Error("Unexpected git "+args.join(" "));
  };
  const api=(path,paginated)=>{
    if(path==="/branches/main")return {commit:{sha:moved?source:head}};
    if(path.endsWith("/pulls")){
      assert.equal(paginated,true);
      const orig=path.includes(release);
      return [[{number:orig?105:107,title:orig?"release: prepare beta":title,merged_at:"2026-11-27",base:{ref:"main"},merge_commit_sha:orig?release:current,head:{sha:orig?prHead:correctionHead}}]];
    }
    if(path.startsWith("/git/commits/"))return {tree:{sha:trees[path.split("/").at(-1)]}};
    const sha=path.match(/head_sha=([a-f0-9]{40})/)[1];
    if(path.includes("event=pull_request"))return pages([run("release-version-policy",sha,{event:"pull_request",conclusion:failedPolicy&&sha===correctionHead?"failure":"success"})]);
    return pages([...good(sha),...(badPush&&sha===head?[run("extra",sha,{conclusion:"failure"})]:[])]);
  };
  return {current:head,plan:{schema:"zaakiy.release/1",sourceSha:source,releases:[{name:"@zaakiyjs/core"}]},git,api};
}
test("certifies original release and exact main after metadata-only CI correction",()=>{
  const original=certifyRelease(fixture({corrected:false}));
  assert.equal(original.releaseCommit,release);assert.equal(original.corrections.length,0);assert.equal(original.push.length,1);
  const repaired=certifyRelease(fixture());
  assert.equal(repaired.releaseCommit,release);assert.equal(repaired.certificationCommit,current);assert.equal(repaired.corrections.length,1);assert.equal(repaired.push.length,2);
});
test("rejects altered inputs, unreviewed trees, failed policy, failing CI and moved main",()=>{
  for(const opts of [{changedPath:"packages/core/package.json"},{title:"fix: runtime"},{badTree:true},{failedPolicy:true},{badPush:true},{moved:true},{wrongSource:true}])assert.throws(()=>certifyRelease(fixture(opts)));
});

test("certifies the exact infrastructure migration and rejects modified gates in correction history",()=>{
  const changedPath=workflow("release-hardening");
  const result=certifyRelease(fixture({changedPath}));
  assert.equal(result.certificationCommit,current);
  assert.equal(result.corrections.length,1);
  assert.throws(()=>certifyRelease(fixture({changedPath,hardeningAfterOverride:hardeningAfter.replace("python3 tests/release/browser_audit.py","echo skipped")})),/exact pinned browser container migration/);
  assert.throws(()=>certifyRelease(fixture({changedPath,badPush:true})),/not passed/);
});

test("npm certification invokes the root ci script explicitly, not pnpm built-in ci",()=>{
  const manifest=JSON.parse(readFileSync(new URL("../../package.json",import.meta.url),"utf8"));
  const workflow=readFileSync(new URL("../../.github/workflows/npm-publish.yml",import.meta.url),"utf8");
  assert.equal(manifest.scripts.ci,"pnpm lint && pnpm typecheck && pnpm test");
  assert.match(workflow,/^ {6}- run: pnpm run ci\s*$/m);
  assert.doesNotMatch(workflow,/^\s*- run: pnpm ci\s*$/m);
});

test("main release publishes only after push certification and grants OIDC to one protected job",()=>{
  const publish=readFileSync(new URL("../../.github/workflows/npm-publish.yml",import.meta.url),"utf8").replace(/\r\n/g,"\n");
  assert.match(publish,/^[ ]{2}push:\n[ ]{4}branches:[ ]\[main\]/m);
  assert.match(publish,/vars\.NPM_PUBLISH_ENABLED[ ]==[ ]'true'/);
  assert.match(publish,/environment:[ ]npm-production\n[ ]{4}permissions:\n[ ]{6}contents:[ ]read\n[ ]{6}id-token:[ ]write/);
  assert.match(publish,/node scripts\/release\/npm-stage\.mjs publish/);
  assert.match(publish,/^[ ]{2}verify-publish:\n[\s\S]*?npm-stage\.mjs verify/m);
  assert.match(publish,/Install every release from the public registry[\s\S]*?npm install --prefix/);
  assert.match(publish,/release_flags\+=\(--prerelease\)/);
  assert.match(publish,/^[ ]{2}release:\n[ ]{4}needs:[ ]verify-publish[\s\S]*?^[ ]{4}permissions:\n[ ]{6}contents:[ ]write/m);
  assert.equal([...publish.matchAll(/^\s+id-token: write$/gm)].length,1);
  const verify=readFileSync(new URL("../../.github/workflows/npm-verify.yml",import.meta.url),"utf8").replace(/\r\n/g,"\n");
  assert.ok(verify.indexOf("node scripts/release/npm-stage.mjs verify") < verify.indexOf("gh release create"));
  assert.match(verify,/^[ ]{2}release:\n[ ]{4}needs:[ ]verify[\s\S]*?^[ ]{4}permissions:\n[ ]{6}contents:[ ]write/m);
  assert.doesNotMatch(verify.split(/^[ ]{2}release:/m)[0],/^[ ]{4}permissions:\n[ ]{6}contents:[ ]write/m);
});

test("certification rechecks exact staging migration blobs in the correction and net diff",()=>{
  const changedPaths=[stagePath,stageTestPath];
  assert.equal(certifyRelease(fixture({changedPaths})).certificationCommit,current);
  assert.throws(()=>certifyRelease(fixture({changedPaths,stagingOverride:{...stagingChange,[stageTestPath]:{...stagingChange[stageTestPath],after:"f".repeat(40)}}})),/exact reviewed script/);
  assert.throws(()=>certifyRelease(fixture({changedPaths,badPush:true})),/not passed/);
  assert.throws(()=>certifyRelease(fixture({changedPaths,failedPolicy:true})),/Release Version Policy/);
});
