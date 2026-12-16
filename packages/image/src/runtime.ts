/** Opt-in server-only public catalog. Never fetches user-provided URLs. */
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { optimizeLocalImages } from "./node.js";
import type { EncodedFormat, ImageProcessor } from "./node.js";
import type { OptimizedImage } from "./index.js";

export interface RuntimeImageEntry {
  readonly id: string;
  readonly file: string;
  readonly width: number;
  readonly height: number;
  readonly widths: readonly number[];
  readonly quality?: number;
  readonly formats?: readonly ("webp" | "avif")[];
  readonly fallback: "jpeg" | "png";
}
export interface RuntimeImageCatalog {
  readonly inputRoot: string;
  readonly processor: ImageProcessor;
  readonly images: readonly RuntimeImageEntry[];
  readonly concurrency?: number;
  readonly maxCacheBytes?: number;
  readonly requestsPerMinute?: number;
}
const PREFIX = "/_zaakiy/image/";
const MIME: Record<EncodedFormat, string> = {
  jpeg: "image/jpeg", png: "image/png", webp: "image/webp", avif: "image/avif"
};
function check(entry: RuntimeImageEntry): void {
  if (!entry || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(entry.id) ||
      typeof entry.file !== "string" || !entry.file || entry.file.length > 512 ||
      /[\\\\:]/.test(entry.file) || [...entry.file].some(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127) ||
      entry.file.split("/").some(part => !part || part === "." || part === "..") ||
      !/\.(?:jpe?g|png|webp|avif)$/i.test(entry.file) ||
      !Number.isSafeInteger(entry.width) || entry.width < 16 || entry.width > 16384 ||
      !Number.isSafeInteger(entry.height) || entry.height < 16 || entry.height > 16384 ||
      entry.width * entry.height > 40000000 ||
      !Array.isArray(entry.widths) || !entry.widths.length || entry.widths.length > 8 ||
      new Set(entry.widths).size !== entry.widths.length ||
      entry.widths.some(w => !Number.isSafeInteger(w) || w < 16 || w > Math.min(entry.width, 4096)) ||
      !["jpeg", "png"].includes(entry.fallback) ||
      (entry.formats !== undefined && (!Array.isArray(entry.formats) ||
        new Set(entry.formats).size !== entry.formats.length ||
        entry.formats.some(f => f !== "webp" && f !== "avif"))) ||
      (entry.quality !== undefined && (!Number.isSafeInteger(entry.quality) || entry.quality < 30 || entry.quality > 90)))
    throw new TypeError("Invalid public runtime image catalog entry");
}
function formats(entry: RuntimeImageEntry): readonly ("webp" | "avif")[] {
  return ["avif", "webp"].filter(format => (entry.formats ?? ["webp"]).includes(format as "avif" | "webp")) as ("avif" | "webp")[];
}
const url = (id: string, width: number, format: EncodedFormat): string =>
  PREFIX + id + "/" + width + "/" + format;
export function createRuntimeImage(entry: RuntimeImageEntry): OptimizedImage {
  check(entry);
  const widths = [...entry.widths].sort((a,b) => a-b);
  const srcSet = (format: EncodedFormat): string =>
    widths.map(w => url(entry.id, w, format) + " " + w + "w").join(", ");
  return { schema: "zaakiy.image/1", width: entry.width, height: entry.height,
    src: url(entry.id, widths[widths.length - 1]!, entry.fallback), srcSet: srcSet(entry.fallback),
    sources: formats(entry).map(format => ({ type: format === "avif" ? "image/avif" : "image/webp", srcSet: srcSet(format) })) };
}
interface Cached { readonly bytes: Uint8Array; readonly etag: string }
/** Mount only on a public, immutable-at-process-lifetime catalog; private/remote uploads unsupported. */
export function createImageRequestHandler(options: RuntimeImageCatalog): (request: Request) => Promise<Response> {
  const concurrency = options.concurrency ?? 2;
  const maxBytes = options.maxCacheBytes ?? 32 * 1024 * 1024;
  const rate = options.requestsPerMinute ?? 120;
  if (!Array.isArray(options.images) || !options.images.length || options.images.length > 256 ||
      !Number.isSafeInteger(concurrency) || concurrency < 1 || concurrency > 8 ||
      !Number.isSafeInteger(maxBytes) || maxBytes < 0 || maxBytes > 256 * 1024 * 1024 ||
      !Number.isSafeInteger(rate) || rate < 1 || rate > 10000)
    throw new TypeError("Invalid public image server limits");
  const catalog = new Map<string, RuntimeImageEntry>();
  for (const entry of options.images) {
    check(entry);
    if (catalog.has(entry.id)) throw new TypeError("Duplicate runtime image ID");
    catalog.set(entry.id, { ...entry, widths: [...entry.widths], formats: [...formats(entry)] });
  }
  const cache = new Map<string, Cached>();
  const inflight = new Map<string, Promise<Cached>>();
  let bytes = 0;
  let windowStarted = 0;
  let requests = 0;
  const fail = (status: number, extra: Record<string,string> = {}): Response =>
    new Response(null, { status, headers: { "Cache-Control": "no-store", ...extra } });
  async function encode(entry: RuntimeImageEntry, width: number, format: EncodedFormat): Promise<Cached> {
    const temp = await mkdtemp(join(tmpdir(), "zaakiy-runtime-image-"));
    try {
      const result = await optimizeLocalImages({
        inputRoot: options.inputRoot, outputDir: temp, processor: options.processor,
        images: [{ id: entry.id, file: entry.file, widths: [width], quality: entry.quality,
          formats: format === "webp" || format === "avif" ? [format] : [] }]
      });
      const descriptor = result.manifest.images[entry.id];
      const output = result.outputs.find(item => item.width === width && item.format === format);
      if (!output || descriptor?.width !== entry.width || descriptor.height !== entry.height)
        throw new Error("Runtime image catalog metadata mismatch");
      const data = await readFile(join(temp, output.file));
      const hash = createHash("sha256").update(data).digest("hex");
      if (hash !== output.sha256) throw new Error("Runtime image integrity mismatch");
      return { bytes: data, etag: '"' + hash + '"' };
    } finally { await rm(temp, { recursive: true, force: true }); }
  }
  return async request => {
    if (request.method !== "GET" && request.method !== "HEAD")
      return fail(405, { Allow: "GET, HEAD" });
    const target = new URL(request.url);
    const match = /^\/_zaakiy\/image\/([A-Za-z0-9][A-Za-z0-9_-]{0,127})\/([1-9]\d{0,3})\/(jpeg|png|webp|avif)$/.exec(target.pathname);
    if (!match || target.search) return fail(404);
    const entry = catalog.get(match[1]!);
    const width = Number(match[2]);
    const format = match[3] as EncodedFormat;
    if (!entry || !entry.widths.includes(width) ||
        ![entry.fallback, ...formats(entry)].includes(format)) return fail(404);
    const key = target.pathname;
    let item = cache.get(key);
    if (item) { cache.delete(key); cache.set(key, item); }
    if (!item) {
      let work = inflight.get(key);
      if (!work) {
        const now = Date.now();
        if (now - windowStarted >= 60000) { windowStarted = now; requests = 0; }
        if (requests >= rate || inflight.size >= concurrency)
          return fail(429, { "Retry-After": "1" });
        requests++;
        work = encode(entry, width, format).then(value => {
          if (value.bytes.length <= maxBytes) {
            while (bytes + value.bytes.length > maxBytes) {
              const oldest = cache.keys().next().value;
              if (oldest === undefined) break;
              bytes -= cache.get(oldest)!.bytes.length;
              cache.delete(oldest);
            }
            cache.set(key, value);
            bytes += value.bytes.length;
          }
          return value;
        }).finally(() => { inflight.delete(key); });
        inflight.set(key, work);
      }
      try { item = await work; } catch { return fail(500); }
    }
    const headers = { "Content-Type": MIME[format], "Content-Length": String(item.bytes.length),
      "Cache-Control": "public, max-age=60", ETag: item.etag, "X-Content-Type-Options": "nosniff" };
    if (request.headers.get("If-None-Match") === item.etag)
      return new Response(null, { status: 304, headers: { ETag: item.etag, "Cache-Control": headers["Cache-Control"] } });
    return new Response(request.method === "HEAD" ? null : new Uint8Array(item.bytes), { headers });
  };
}
