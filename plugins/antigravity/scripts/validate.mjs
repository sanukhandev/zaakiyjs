import assert from "node:assert/strict";
import { readFileSync,readdirSync } from "node:fs";
import { tools } from "./engine.mjs";
const read=p=>readFileSync(new URL("../"+p,import.meta.url),"utf8");
const pkg=JSON.parse(read("package.json")), plugin=JSON.parse(read("plugin.json")), mcp=JSON.parse(read("mcp_config.json"));
assert.equal(pkg.version,plugin.version);
assert.equal(pkg.name,"@zaakiyjs/antigravity");
assert.equal(pkg.publishConfig.access,"public");
assert.equal(Object.keys(pkg.dependencies??{}).length,0);
assert.equal(mcp.mcpServers["design-tools"].args[0],"${PLUGIN_ROOT}/scripts/mcp.mjs");
const names=readdirSync(new URL("../skills/",import.meta.url));
assert.equal(names.length,6);
for(const name of names){const md=read("skills/"+name+"/SKILL.md");assert.ok(md.startsWith("---\nname: "+name+"\n"));assert.match(md,/\ndescription:/);}
assert.equal(new Set(tools.map(t=>t.name)).size,6);
console.log("Package manifest, six skills and six local tools validated.");
