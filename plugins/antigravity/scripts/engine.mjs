const hexPattern = /^#[0-9a-f]{6}$/i;
const requireHex = v => { if (typeof v !== "string" || !hexPattern.test(v)) throw new Error("Expected opaque #RRGGBB"); return v.toUpperCase(); };
const luminance = hex => {
  const h = requireHex(hex);
  const rgb = [1,3,5].map(i => parseInt(h.slice(i,i+2),16)/255).map(c => c <= .04045 ? c/12.92 : ((c+.055)/1.055)**2.4);
  return .2126*rgb[0]+.7152*rgb[1]+.0722*rgb[2];
};
export function contrast(foreground, background) {
  const a=luminance(foreground), b=luminance(background);
  const ratio=(Math.max(a,b)+.05)/(Math.min(a,b)+.05);
  return {ratio:Number(ratio.toFixed(4)), normalAA:ratio>=4.5, largeAA:ratio>=3, normalAAA:ratio>=7, nonTextAA:ratio>=3};
}
const object = (properties, required=[]) => ({type:"object",properties,required,additionalProperties:false});
const color = {type:"string",pattern:"^#[0-9a-fA-F]{6}$"};
const number = {type:"number",minimum:0};
const text = {type:"string"};
const choices = values => ({type:"string",enum:values});
const definitions = [
 {name:"contrast",description:"Calculate WCAG contrast for two opaque sRGB colors",inputSchema:object({foreground:color,background:color},["foreground","background"])},
 {name:"generate_design_system",description:"Return deterministic semantic design tokens with contrast results; not CSS code",inputSchema:object({primary:color,appearance:choices(["light","dark"])},["primary","appearance"])},
 {name:"recommend_motion",description:"Recommend CSS-first native motion presets, not framework-specific code",inputSchema:object({intent:choices(["feedback","enter","exit","layout","page"]),reducedMotion:{type:"boolean"}},["intent","reducedMotion"])},
 {name:"performance_budget",description:"Compare caller-supplied measurements against caller-supplied limits; does not run benchmarks",inputSchema:object({metric:text,measured:number,maximum:number},["metric","measured","maximum"])},
 {name:"review_checklist",description:"Return a design, accessibility, responsive and runtime review checklist",inputSchema:object({})},
 {name:"get_component_catalog",description:"Return pinned source snapshot symbols; verify current installed declarations before use",inputSchema:object({category:choices(["ui","motion","signals"])},["category"])}
];
export const tools = definitions;
const catalog = {ui:["Button","IconButton","TextField","Select","Checkbox","Container","Stack","Grid","Card","Dialog","Tabs","DropdownMenu","Tooltip","Toast","NavigationMenu"],motion:["animateElement","animateOwned","createSpring","createPresence","captureLayout","animateLayout","animateKeyedMoves","observeViewport","observeScrollProgress","createGestures"],signals:["signal","computed","effect","batch","untrack","flushSync"]};
export function invoke(name,args={}) {
 const tool=tools.find(t=>t.name===name);
 if(!tool) throw new Error("Unknown tool");
 if(!args || typeof args!=="object" || Array.isArray(args)) throw new Error("Invalid arguments");
 const {properties,required}=tool.inputSchema;
 for(const key of required) if(!Object.hasOwn(args,key)) throw new Error("Missing argument: "+key);
 for(const [key,v] of Object.entries(args)) {
  const rule=Object.hasOwn(properties,key)?properties[key]:null;
  if(!rule || typeof v!==rule.type || (rule.enum && !rule.enum.includes(v)) || (rule.pattern && !new RegExp(rule.pattern).test(v)) || (rule.type==="number" && (!Number.isFinite(v)||v<0)) || (typeof v==="string" && v.length>100)) throw new Error("Invalid argument: "+key);
 }
 switch(name) {
  case "contrast": return contrast(args.foreground,args.background);
  case "generate_design_system": {
   const primary=requireHex(args.primary), dark=args.appearance==="dark";
   const surface=dark?"#111827":"#FFFFFF", foreground=dark?"#F9FAFB":"#111827";
   const onPrimary=contrast("#000000",primary).ratio>=contrast("#FFFFFF",primary).ratio?"#000000":"#FFFFFF";
   return {colors:{surface,foreground,primary,onPrimary,border:dark?"#9CA3AF":"#6B7280",focus:dark?"#93C5FD":"#1D4ED8",error:dark?"#FCA5A5":"#B91C1C"},spacing:[0,4,8,12,16,24,32,48,64],typeScale:[12,14,16,20,24,32,40],radius:[4,8,12,16],contrast:{text:contrast(foreground,surface),action:contrast(onPrimary,primary),primaryOnSurface:contrast(primary,surface)},note:"Validate all actual state and background pairs; primary is not automatically safe for text on surface."};
  }
  case "recommend_motion": {
   const durations={feedback:120,enter:220,exit:160,layout:260,page:280};
   return {durationMs:args.reducedMotion?0:durations[args.intent],easing:args.intent==="exit"?"cubic-bezier(0.4, 0, 1, 1)":"cubic-bezier(0.2, 0, 0, 1)",properties:args.reducedMotion?[]:["opacity","transform"],cleanup:"Cancel on owner disposal and interruption; preserve focus."};
  }
  case "performance_budget":return {metric:args.metric,measured:args.measured,maximum:args.maximum,pass:args.measured<=args.maximum,source:"caller-supplied; not measured by plugin"};
  case "review_checklist":return {checks:["Semantic hierarchy and real content","320px reflow and 200% zoom","Keyboard, focus and screen reader","Contrast and interaction states","Reduced motion and cleanup","Production build and measured budgets","Security and dependency review"],note:"Checklist only; requires evidence."};
  case "get_component_catalog":return {category:args.category,symbols:catalog[args.category],source:"ZaakiyJS main 2fe9deffcdd2b2511550cb944ba6f29c24927b57",note:"Source snapshot, not registry availability; inspect installed exports."};
 }
}
