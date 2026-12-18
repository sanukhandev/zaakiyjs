import { performance } from "node:perf_hooks";
import { resolve } from "node:path";
import { pathToFileURL, URL } from "node:url";

// Compare equivalent built package artifacts with alternating fresh Node processes:
// node --expose-gc packages/core/benchmarks/context-allocations.bench.mjs <dist/index.js>
if (typeof globalThis.gc !== "function") throw new Error("Run with --expose-gc");
const entry = process.argv[2] ? pathToFileURL(resolve(process.argv[2])) : new URL("../dist/index.js", import.meta.url);
const { createOwner, createContext, provide, requireContext, disposeOwner } = await import(entry.href);
const root = createOwner();
const key = createContext("benchmark");
provide(root, key, 42);
globalThis.gc();
const before = process.memoryUsage().heapUsed;
const start = performance.now();
const count = 150_000;
const owners = Array.from({ length: count }, () => createOwner(root));
let sum = 0;
for (const owner of owners) sum += requireContext(owner, key);
globalThis.gc();
const bytes = process.memoryUsage().heapUsed - before;
const lookupMs = performance.now() - start;
disposeOwner(root);
if (sum !== count * 42 || owners.some(owner => !owner.disposed || owner.parent !== null)) {
  throw new Error("Unexpected context or cleanup result");
}
console.log(JSON.stringify({ count, bytes, sum, lookupMs, node: process.version }));
