// Run after building @zaakiyjs/styles from the repository root.
import { Buffer } from "node:buffer";
import { brotliCompressSync, gzipSync } from "node:zlib";
import { compileStyles, compileStandaloneEntryStyles } from "../../dist/index.js";

const shared = ["flex", "gap-4", "p-4", "dark:bg-primary", "focus-visible:outline"];
const catalog = ["grid", "grid-cols-3", "gap-2", "p-2", "text-center", "text-xl", "font-bold", "rounded-lg", "transition", "hover:bg-primary", "dark:transition", "dark:text-foreground"];
const product = ["grid", "grid-cols-2", "p-6", "text-lg", "m-4", "px-4", "py-4", "shadow-sm", "animate-fade-in", "disabled:opacity-50", "dark:hover:bg-primary"];
const classes = (file, tokens) => tokens.map((token, offset) => ({ token, file, offset }));
const tokens = [
  ...classes("layout.tsx", shared),
  ...classes("catalog.tsx", ["sm", "md", "lg", "xl"].flatMap(b => catalog.map(token => b + ":" + token))),
  ...classes("product.tsx", ["sm", "md", "lg", "xl"].flatMap(b => product.map(token => b + ":" + token)))
];
const request = {
  config: { brand: { appearance: { dark: { colors: { primary: "#abcdef" } } } }, mode: "system", safelist: ["hidden"] },
  tokens, minify: true,
  entries: [
    { name: "catalog", files: ["layout.tsx", "catalog.tsx"] },
    { name: "product", files: ["layout.tsx", "product.tsx"] }
  ],
  runtimeClassCoverage: "complete"
};
const whole = compileStyles(request);
const split = compileStandaloneEntryStyles(request);
if (split.report.diagnostics.some(d => d.severity === "error")) throw new Error(JSON.stringify(split.report.diagnostics));
function metrics(css) {
  const b = Buffer.from(css);
  return { rawBytes: b.length, gzipBytes: gzipSync(b).length, brotliBytes: brotliCompressSync(b).length };
}
console.log(JSON.stringify({
  node: process.version, tokenCount: tokens.length,
  global: metrics(whole.css),
  standaloneDocuments: split.entries.map(entry => ({
    name: entry.name, ...metrics(entry.styles.css)
  })),
  note: "Separate fresh document CSS; not a cumulative SPA optimization"
}, null, 2));
