/** Node-only Vite integration. */
import { createHash } from "node:crypto";
import { lstat, mkdir, mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import { optimizeLocalImages } from "./node.js";
import type { BuildImageOptions, ImageManifest } from "./node.js";
import { pruneImageCache } from "./cache.js";
import type { ImageCacheLimits } from "./cache.js";

export interface ZaakiyImagePluginOptions {
  readonly inputRoot?: string;
  readonly cacheDir?: string;
  readonly cacheLimits?: ImageCacheLimits;
  readonly images: BuildImageOptions["images"];
  readonly processor: BuildImageOptions["processor"];
}
interface BuildConfig {
  readonly root: string;
  readonly base: string;
  readonly publicDir: string;
  readonly command: "build" | "serve";
  readonly build: { readonly ssr?: boolean | string };
}
interface AssetContext {
  addWatchFile(id: string): void;
  emitFile(asset: { type: "asset"; fileName: string; source: Uint8Array }): string;
}
interface DevServer<T> {
  readonly watcher: {
    add(paths: string | string[]): unknown;
    on(event: "add" | "change" | "unlink", listener: (path: string) => void): unknown;
  };
  readonly middlewares: {
    use(handler: (req: IncomingMessage, res: ServerResponse, next: () => void) => void): unknown;
  };
  readonly moduleGraph: {
    getModuleById(id: string): T | undefined;
    invalidateModule(module: T): void;
  };
  readonly ws: { send(payload: { type: "full-reload"; path: string }): void };
  readonly config: { logger: { error(message: string): void } };
}
const VIRTUAL = "virtual:zaakiy-images";
const INTERNAL = "\0" + VIRTUAL;
const PREFIX = "assets/images/";
const MAX_DEV_BYTES = 128 * 1024 * 1024;
function within(parent: string, child: string): boolean {
  const path = relative(parent, child);
  return path !== ".." && !path.startsWith(".." + sep) && !isAbsolute(path);
}
async function optionalRealpath(path: string): Promise<string | undefined> {
  try { return await realpath(path); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return undefined;
  }
}
const MIME: Record<string, string> = { jpg: "image/jpeg", png: "image/png", webp: "image/webp", avif: "image/avif" };
export function zaakiyImagePlugin(options: ZaakiyImagePluginOptions) {
  let config: BuildConfig | undefined;
  let manifest: ImageManifest | undefined;
  let devAssets = new Map<string, Uint8Array>();
  let watched = new Set<string>();
  let pending = Promise.resolve();
  async function generate(emit: (file: string, bytes: Uint8Array) => void): Promise<void> {
    if (!config) throw new Error("Zaakiy image plugin configuration is missing");
    const root = await realpath(config.root);
    const input = await realpath(resolve(root, options.inputRoot ?? "src/assets/images"));
    const cache = resolve(root, options.cacheDir ?? ".zaakiy/cache/images");
    const publicRoot = config.publicDir ? await optionalRealpath(config.publicDir) : undefined;
    if (!within(root, input) || !within(root, cache) ||
        within(input, cache) || within(cache, input) ||
        (publicRoot && (within(publicRoot, input) || within(publicRoot, cache) || within(cache, publicRoot))))
      throw new TypeError("Zaakiy image sources and cache must be separate project directories outside public");
    await mkdir(cache, { recursive: true });
    const actualCache = await realpath(cache);
    if (!within(root, actualCache) || within(input, actualCache) || within(actualCache, input) ||
        (publicRoot && (within(publicRoot, actualCache) || within(actualCache, publicRoot))))
      throw new TypeError("Zaakiy image cache resolves to an unsafe directory");
    if (publicRoot) {
      try {
        await lstat(join(publicRoot, PREFIX));
        throw new TypeError("Reserved image output path already exists in Vite publicDir");
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
    }
    const temp = await mkdtemp(join(tmpdir(), "zaakiy-image-build-"));
    try {
      const result = await optimizeLocalImages({
        inputRoot: input, outputDir: temp, cacheDir: actualCache,
        publicPath: config.base + PREFIX, images: options.images, processor: options.processor
      });
      const nextWatched = new Set<string>();
      for (const item of options.images) {
        nextWatched.add(resolve(input, item.file));
        nextWatched.add(await realpath(resolve(input, item.file)));
      }
      const emitted = new Set<string>();
      for (const file of result.outputs) {
        if (emitted.has(file.file)) continue;
        const bytes = await readFile(join(temp, file.file));
        if (createHash("sha256").update(bytes).digest("hex") !== file.sha256)
          throw new TypeError("Generated image failed integrity verification");
        emit(file.file, bytes);
        emitted.add(file.file);
      }
      await pruneImageCache(actualCache, options.cacheLimits);
      watched = nextWatched;
      manifest = result.manifest;
    } finally {
      await rm(temp, { recursive: true, force: true });
    }
  }
  async function refresh(): Promise<void> {
    const next = new Map<string, Uint8Array>();
    let bytes = 0;
    await generate((file, data) => {
      bytes += data.length;
      if (bytes > MAX_DEV_BYTES) throw new RangeError("Zaakiy dev image catalog exceeds 128 MiB");
      next.set(file, data);
    });
    devAssets = next;
  }
  return {
    name: "zaakiy:images",
    configResolved(resolved: BuildConfig): void {
      if (resolved.build.ssr || !/^\/(?:[A-Za-z0-9_-]+\/)*$/.test(resolved.base))
        throw new TypeError("Zaakiy image plugin requires a client build and an absolute local Vite base");
      config = resolved;
    },
    async buildStart(this: AssetContext): Promise<void> {
      if (config?.command === "serve") return;
      manifest = undefined;
      await generate((file, bytes) => {
        this.emitFile({ type: "asset", fileName: PREFIX + file, source: bytes });
      });
      for (const file of watched) this.addWatchFile(file);
    },
    async configureServer<T>(server: DevServer<T>): Promise<void> {
      await refresh();
      server.watcher.add([...watched]);
      const update = (file: string): void => {
        if (!watched.has(resolve(file))) return;
        pending = pending.then(async () => {
          try {
            await refresh();
            server.watcher.add([...watched]);
          } catch (error) {
            manifest = undefined;
            devAssets = new Map();
            server.config.logger.error("Zaakiy image rebuild failed: " + String(error));
          }
          const module = server.moduleGraph.getModuleById(INTERNAL);
          if (module) server.moduleGraph.invalidateModule(module);
          server.ws.send({ type: "full-reload", path: "*" });
        }).catch(error => server.config.logger.error(String(error)));
      };
      for (const event of ["add", "change", "unlink"] as const) server.watcher.on(event, update);
      server.middlewares.use((req, res, next) => {
        const prefix = (config?.base ?? "/") + PREFIX;
        const path = req.url?.split("?")[0] ?? "";
        if (!path.startsWith(prefix)) { next(); return; }
        const name = path.slice(prefix.length);
        const data = devAssets.get(name);
        if (!data || !/^[0-9a-f]{32}\.(?:jpg|png|webp|avif)$/.test(name)) {
          res.statusCode = 404; res.end(); return;
        }
        if (req.method !== "GET" && req.method !== "HEAD") {
          res.statusCode = 405; res.setHeader("Allow", "GET, HEAD"); res.end(); return;
        }
        res.setHeader("Content-Type", MIME[name.split(".")[1]!]!);
        res.setHeader("Content-Length", data.length);
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.setHeader("Cache-Control", "no-cache");
        res.end(req.method === "HEAD" ? undefined : data);
      });
    },
    resolveId(id: string): string | null {
      return id === VIRTUAL ? INTERNAL : null;
    },
    load(id: string): string | null {
      if (id !== INTERNAL) return null;
      if (!manifest) throw new Error("Zaakiy image manifest is not ready");
      return "export default JSON.parse(" + JSON.stringify(JSON.stringify(manifest)) + ");";
    }
  };
}
