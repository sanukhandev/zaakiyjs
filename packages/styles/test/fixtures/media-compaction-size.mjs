// Run from the repository root after building @zaakiyjs/styles. Pass a
// second checkout's built styles entrypoint to measure the identical fixture.
import { Buffer } from "node:buffer";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { brotliCompressSync, gzipSync } from "node:zlib";

const { compileStyles } = await import(pathToFileURL(resolve(
  process.argv[2] ?? "packages/styles/dist/index.js"
)).href);

const responsive = [
  "flex", "grid", "grid-cols-2", "grid-cols-3", "gap-2", "gap-4", "p-2", "p-4",
  "px-2", "px-4", "py-2", "py-4", "m-2", "m-4", "text-center", "text-lg",
  "font-bold", "rounded-lg", "transition", "animate-fade-in"
];
const tokens = [
  "flex", "p-2",
  ...["sm", "md", "lg", "xl"].flatMap(b => responsive.map(token => b + ":" + token)),
  ...["sm", "md", "lg"].flatMap(b =>
    ["dark:bg-primary", "dark:text-foreground", "dark:transition", "hover:bg-primary",
      "focus-visible:outline"].map(token => b + ":" + token)),
  "dark:animate-fade-in", "dark:transition", "dark:bg-primary", "dark:hover:bg-primary"
].map((token, offset) => ({ token, file: "fixture.tsx", offset }));

const result = compileStyles({
  config: { brand: { appearance: { dark: { colors: { primary: "#abcdef" } } } }, mode: "system" },
  tokens, minify: true
});
if (result.diagnostics.length) throw new Error(JSON.stringify(result.diagnostics));
const css = Buffer.from(result.css);
console.log(JSON.stringify({
  node: process.version, tokens: tokens.length, rawBytes: css.length,
  gzipBytes: gzipSync(css).length, brotliBytes: brotliCompressSync(css).length
}, null, 2));
