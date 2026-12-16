import { createHash } from "node:crypto";
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { build } from "vite";
import { optimizeLocalImages, zaakiyImagePlugin } from "../src/node.js";
import type { ImageProcessor } from "../src/node.js";

async function fixture(run: (root: string) => Promise<void>): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), "zaakiy-cache-test-"));
  try {
    await mkdir(join(root, "src/assets/images"), { recursive: true });
    await writeFile(join(root, "src/assets/images/photo.jpg"), "first-source");
    await run(root);
  } finally { await rm(root, { recursive: true, force: true }); }
}
function codec() {
  let count = 0;
  const processor: ImageProcessor = {
    id: "fixture-v1",
    metadata: async () => ({ width: 640, height: 480, format: "jpeg" }),
    encode: async (source, request) => {
      count++;
      return Buffer.from(createHash("sha256").update(source)
        .update(JSON.stringify(request)).digest("hex"));
    }
  };
  return { processor, calls: () => count };
}
const images = [{ id: "hero", file: "photo.jpg", widths: [320, 640], placeholder: true }];
describe("incremental image cache", () => {
  it("reuses encodings across output directories; invalidates source, options and encoder changes", async () => {
    await fixture(async root => {
      const { processor, calls } = codec();
      const options = { inputRoot: join(root, "src/assets/images"), outputDir: join(root, "out"),
        cacheDir: join(root, "cache"), images, processor };
      const first = await optimizeLocalImages(options);
      expect(calls()).toBe(5);
      const second = await optimizeLocalImages({ ...options, outputDir: join(root, "out2") });
      expect(calls()).toBe(5);
      expect(second.manifest).toEqual(first.manifest);
      expect(second.outputs).toEqual(first.outputs);
      await optimizeLocalImages({ ...options, images: [{ ...images[0]!, quality: 80 }] });
      expect(calls()).toBe(9);
      await writeFile(join(options.inputRoot, "photo.jpg"), "changed-source");
      const changed = await optimizeLocalImages(options);
      expect(calls()).toBe(14);
      expect(changed.manifest.buildId).not.toBe(first.manifest.buildId);
      await optimizeLocalImages({ ...options, processor: { ...processor, id: "fixture-v2" } });
      expect(calls()).toBe(19);
    });
  });
  it("rejects corrupted cache entries instead of silently reusing bytes", async () => {
    await fixture(async root => {
      const { processor } = codec();
      const options = { inputRoot: join(root, "src/assets/images"), outputDir: join(root, "out"),
        cacheDir: join(root, "cache"), images, processor };
      await optimizeLocalImages(options);
      for (const entry of await readdir(options.cacheDir)) {
        await writeFile(join(options.cacheDir, entry), Buffer.alloc(100));
      }
      await expect(optimizeLocalImages(options)).rejects.toThrow(/integrity/);
    });
  });
});
describe("Zaakiy image Vite production adapter", () => {
  it("emits only current variants, honors base, and never creates public assets", async () => {
    await fixture(async root => {
      const { processor, calls } = codec();
      await writeFile(join(root, "index.html"), '<script type="module" src="/main.js"></script>');
      await writeFile(join(root, "main.js"), 'import manifest from "virtual:zaakiy-images"; console.log(manifest.images.hero.src);');
      const run = () => build({ root, configFile: false, base: "/site/", logLevel: "silent",
        plugins: [zaakiyImagePlugin({ images, processor })] });
      await run();
      const output = join(root, "dist/assets/images");
      const first = await readdir(output);
      expect(first).toHaveLength(4);
      expect(await readdir(join(root, ".zaakiy/cache/images"))).toHaveLength(5);
      await expect(readdir(join(root, "public"))).rejects.toThrow();
      const chunks = (await readdir(join(root, "dist/assets"))).filter(file => file.endsWith(".js"));
      const js = await readFile(join(root, "dist/assets", chunks[0]!), "utf8");
      expect(js).toContain("/site/assets/images/");
      expect(js).not.toContain("node:crypto");
      await run();
      expect(calls()).toBe(5);
      await writeFile(join(root, "src/assets/images/photo.jpg"), "new-source");
      await run();
      const second = await readdir(output);
      expect(second).toHaveLength(4);
      expect(second.some(file => first.includes(file))).toBe(false);
      expect(calls()).toBe(10);
    });
  });
  it("rejects reserved public output collisions", async () => {
    await fixture(async root => {
      await mkdir(join(root, "public/assets/images"), { recursive: true });
      await writeFile(join(root, "index.html"), "<html></html>");
      await expect(build({ root, configFile: false, logLevel: "silent",
        plugins: [zaakiyImagePlugin({ images, processor: codec().processor })] }))
        .rejects.toThrow(/Reserved image output/);
    });
  });
});
