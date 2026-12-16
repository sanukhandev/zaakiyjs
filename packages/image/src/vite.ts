/** Build-only Vite adapter. No Vite dependency or codec enters browser modules. */
import { createHash } from "node:crypto";
import { lstat, mkdir, mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { optimizeLocalImages } from "./node.js";
import type { BuildImageOptions, ImageManifest } from "./node.js";

export interface ZaakiyImagePluginOptions {
  readonly inputRoot?: string;
  readonly cacheDir?: string;
  readonly images: BuildImageOptions["images"];
  readonly processor: BuildImageOptions["processor"];
}
interface BuildConfig {
  readonly root: string;
  readonly base: string;
  readonly publicDir: string;
  readonly build: { readonly ssr?: boolean | string };
}
interface AssetContext {
  addWatchFile(id: string): void;
  emitFile(asset: { type: "asset"; fileName: string; source: Uint8Array }): string;
}
const VIRTUAL = "virtual:zaakiy-images";
const INTERNAL = "\0" + VIRTUAL;
const PREFIX = "assets/images/";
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
/** Explicit production-build plugin; no dev middleware or request-time optimization. */
export function zaakiyImagePlugin(options: ZaakiyImagePluginOptions) {
  let config: BuildConfig | undefined;
  let manifest: ImageManifest | undefined;
  return {
    name: "zaakiy:images",
    apply: "build" as const,
    configResolved(resolved: BuildConfig): void {
      if (resolved.build.ssr || !/^\/(?:[A-Za-z0-9_-]+\/)*$/.test(resolved.base))
        throw new TypeError("Zaakiy image plugin requires a client build and an absolute local Vite base");
      config = resolved;
    },
    async buildStart(this: AssetContext): Promise<void> {
      if (!config) throw new Error("Zaakiy image plugin configuration is missing");
      manifest = undefined;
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
        for (const item of options.images) {
          this.addWatchFile(await realpath(resolve(input, item.file)));
        }
        const emitted = new Set<string>();
        for (const file of result.outputs) {
          if (emitted.has(file.file)) continue;
          const bytes = await readFile(join(temp, file.file));
          if (createHash("sha256").update(bytes).digest("hex") !== file.sha256)
            throw new TypeError("Generated image failed integrity verification");
          this.emitFile({ type: "asset", fileName: PREFIX + file.file, source: bytes });
          emitted.add(file.file);
        }
        manifest = result.manifest;
      } finally {
        await rm(temp, { recursive: true, force: true });
      }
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
