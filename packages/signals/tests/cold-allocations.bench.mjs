import { performance } from "node:perf_hooks";
import { resolve } from "node:path";
import { pathToFileURL, URL } from "node:url";

// Compare equivalent built package artifacts with alternating fresh Node processes:
// node --expose-gc packages/signals/tests/cold-allocations.bench.mjs <dist/index.js>
if (typeof globalThis.gc !== "function") throw new Error("Run with --expose-gc");
const entry = process.argv[2] ? pathToFileURL(resolve(process.argv[2])) : new URL("../dist/index.js", import.meta.url);
const { signal, computed, effect, flushSync } = await import(entry.href);
globalThis.gc();
const before = process.memoryUsage().heapUsed;
const coldCount = 250_000;
const coldStart = performance.now();
const cold = Array.from({ length: coldCount }, (_, index) => signal(index));
const coldMs = performance.now() - coldStart;
globalThis.gc();
const coldBytes = process.memoryUsage().heapUsed - before;
// Hold the complete array across GC, and verify the last value.
const check = cold[coldCount - 1].peek();
const updateSource = signal(0);
const computedValue = computed(() => updateSource.value * 2);
let calls = 0;
const fanout = 250;
const handles = Array.from({ length: fanout }, () => effect(() => { void computedValue.value; calls++; }));
const start = performance.now();
for (let index = 1; index <= 5_000; index++) {
  updateSource.value = index;
  flushSync();
}
const fanoutMs = performance.now() - start;
handles.forEach(handle => handle.dispose());
if (check !== coldCount - 1 || calls !== fanout * 5_001) throw new Error("Unexpected benchmark result");
console.log(JSON.stringify({ coldCount, coldBytes, coldMs, check, calls, fanoutMs, node: process.version }));
