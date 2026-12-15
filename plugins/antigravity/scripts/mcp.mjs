import { createInterface } from "node:readline";
import { tools,invoke } from "./engine.mjs";
const send = message => process.stdout.write(JSON.stringify(message)+"\n");
const reply = (id,result) => send({jsonrpc:"2.0",id,result});
const error = (id,code,message) => send({jsonrpc:"2.0",id,error:{code,message}});
const supported=["2025-11-25","2025-06-18","2025-03-26","2024-11-05"];
let initialized=false;
for await(const line of createInterface({input:process.stdin,crlfDelay:Infinity})) {
 if(line.length>65536){error(null,-32600,"Request too large");continue;}
 let m;try{m=JSON.parse(line)}catch{error(null,-32700,"Parse error");continue;}
 if(!m || Array.isArray(m) || m.jsonrpc!=="2.0" || typeof m.method!=="string"){error(null,-32600,"Invalid Request");continue;}
 if(!Object.hasOwn(m,"id")){if(m.method==="notifications/initialized")initialized=true;continue;}
 const {id,method,params}=m;
 if(method==="initialize"){reply(id,{protocolVersion:supported.includes(params?.protocolVersion)?params.protocolVersion:supported[0],capabilities:{tools:{}},serverInfo:{name:"zaakiy-design-tools",version:"0.1.0"}});continue;}
 if(method==="ping"){reply(id,{});continue;}
 if(!initialized){error(id,-32000,"Not initialized");continue;}
 if(method==="tools/list"){reply(id,{tools});continue;}
 if(method==="tools/call"){try{const result=invoke(params?.name,params?.arguments??{});reply(id,{content:[{type:"text",text:JSON.stringify(result)}]});}catch(e){reply(id,{isError:true,content:[{type:"text",text:e.message}]});}continue;}
 error(id,-32601,"Method not found");
}
