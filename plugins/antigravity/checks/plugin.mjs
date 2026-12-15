import test from "node:test";
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {contrast,invoke} from "../scripts/engine.mjs";
import {fileURLToPath} from "node:url";
test("contrast and invalid colors",()=>{assert.equal(contrast("#000000","#FFFFFF").ratio,21);assert.equal(contrast("#777777","#FFFFFF").normalAA,false);assert.throws(()=>contrast("red","#FFFFFF"));});
test("design and motion",()=>{const r=invoke("generate_design_system",{primary:"#AAFF00",appearance:"dark"});assert.equal(r.contrast.action.normalAA,true);assert.equal(invoke("recommend_motion",{intent:"enter",reducedMotion:true}).durationMs,0);});
test("budget and strict inputs",()=>{assert.equal(invoke("performance_budget",{metric:"JS KiB",measured:15,maximum:12}).pass,false);assert.throws(()=>invoke("review_checklist",{extra:true}));assert.throws(()=>invoke("performance_budget",{metric:"a",measured:-1,maximum:2}));assert.throws(()=>invoke("get_component_catalog",{category:"__proto__"}));});
test("stdio initialize, list and call",()=>{const requests=[{id:1,method:"initialize",params:{protocolVersion:"2025-11-25"}},{method:"notifications/initialized"},{id:2,method:"tools/list"},{id:3,method:"tools/call",params:{name:"contrast",arguments:{foreground:"#000000",background:"#FFFFFF"}}},{id:4,method:"tools/call",params:{name:"bad"}}];const r=spawnSync(process.execPath,[fileURLToPath(new URL("../scripts/mcp.mjs",import.meta.url))],{input:requests.map(q=>JSON.stringify({jsonrpc:"2.0",...q})).join("\n")+"\n",encoding:"utf8",timeout:5000});assert.equal(r.status,0,r.stderr);const out=r.stdout.trim().split("\n").map(JSON.parse);assert.equal(out.length,4);assert.equal(out[1].result.tools.length,6);assert.equal(JSON.parse(out[2].result.content[0].text).ratio,21);assert.equal(out[3].result.isError,true);});
test("installer dry run",()=>{const r=spawnSync(process.execPath,[fileURLToPath(new URL("../scripts/install.mjs",import.meta.url)),"install","--dry-run"],{encoding:"utf8",timeout:5000});assert.equal(r.status,0);assert.ok(r.stdout.trim());});

import { validateSkill, validateToolNames } from "../scripts/contracts.mjs";
import { tools } from "../scripts/engine.mjs";
import { readFileSync } from "node:fs";
test("skill front matter accepts LF and CRLF without relaxing validation", () => {
  const lf = "---\nname: example\ndescription: A skill\n---\n# Body\n";
  validateSkill("example", lf);
  validateSkill("example", lf.replace(/\n/g, "\r\n"));
  assert.throws(() => validateSkill("other", lf));
  assert.throws(() => validateSkill("example", "---\nname: example\n---\ndescription: only in body\n"));
  assert.throws(() => validateSkill("example", "---\nname: example\ndescription: A skill\n"));
});
test("all namespaced MCP tools fit Antigravity limit", () => {
  const manifest = JSON.parse(readFileSync(new URL("../plugin.json", import.meta.url), "utf8"));
  const config = JSON.parse(readFileSync(new URL("../mcp_config.json", import.meta.url), "utf8"));
  for (const server of Object.keys(config.mcpServers)) validateToolNames(manifest.name, server, tools);
  assert.equal(manifest.name, "zaakiy-design");
  assert.equal(64 - ("mcp_" + manifest.name + "_tools_").length, 40);
  assert.throws(() => validateToolNames("zaakiy-design-intelligence", "tools", tools));
  assert.throws(() => validateToolNames("zaakiy-design-intelligence", "design-tools", tools));
  validateToolNames(manifest.name, "tools", [{name:"x".repeat(40)}]);
  assert.throws(() => validateToolNames(manifest.name, "tools", [{name:"x".repeat(41)}]));
});
test("package validator succeeds on actual checkout", () => {
  const r = spawnSync(process.execPath, [fileURLToPath(new URL("../scripts/validate.mjs", import.meta.url))], {encoding:"utf8",timeout:5000});
  assert.equal(r.status, 0, r.stderr);
});
