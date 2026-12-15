#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
const root=fileURLToPath(new URL("../",import.meta.url));
const args=process.argv.slice(2);
if(args.includes("--help")||args.includes("-h")){console.log("zaakiy-antigravity [install|validate|path] [--dry-run]");process.exit(0);}
const command=args[0]??"install";
if(!["install","validate","path"].includes(command)||args.slice(1).some(a=>a!=="--dry-run")){console.error("Invalid command; use --help");process.exit(2);}
if(command==="path"||args.includes("--dry-run")){console.log(root);process.exit(0);}
const agyArgs=command==="install"?["plugin","install",root]:["plugin","validate","--strict",root];
const result=spawnSync("agy",agyArgs,{stdio:"inherit",shell:false});
if(result.error){console.error("Could not run agy. Install Antigravity CLI and sign in; alternatively run agy plugin "+command+" with this directory:",root);process.exit(1);}
process.exit(result.status??1);
