import { describe, expect, it } from "vitest";
import { mkdtemp, mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createExternalImage, getImageProps, renderPictureHtml } from "../src/index.js";
import { createImageRequestHandler, createRuntimeImage, pruneImageCache } from "../src/node.js";
import type { ImageProcessor, RuntimeImageEntry } from "../src/node.js";

const entry: RuntimeImageEntry = { id: "hero", file: "hero.jpg", width: 640, height: 480,
  widths: [320, 640], fallback: "jpeg" };
describe("image modes", () => {
  it("requires explicit HTTPS provider origins on construction and rendering", () => {
    const options = { source: "hero.jpg", width: 640, height: 480, widths: [320,640],
      allowedOrigins: ["https://cdn.example.test"],
      loader: ({ width }: { width: number }) => "https://cdn.example.test/hero.jpg?w=" + width };
    const image = createExternalImage(options);
    expect(() => getImageProps(image, { alt: "hero" })).toThrow();
    expect(renderPictureHtml(image, { alt: "hero", allowedOrigins: options.allowedOrigins })).toContain("cdn.example.test");
    for (const url of ["javascript:alert(1)", "https://evil.test/x", "https://cdn.example.test@evil.test/x",
      "https://user@cdn.example.test/x", "https://cdn.example.test/x,evil"]) {
      expect(() => createExternalImage({ ...options, loader: () => url })).toThrow();
    }
  });
  it("serves only catalog variants, caches bytes and deduplicates concurrent misses", async () => {
    const root = await mkdtemp(join(tmpdir(), "zaakiy-runtime-test-"));
    try {
      await writeFile(join(root, "hero.jpg"), "synthetic");
      let calls = 0;
      const processor: ImageProcessor = { id: "fake-v1",
        metadata: async () => ({ width: 640, height: 480, format: "jpeg" }),
        encode: async () => { calls++; return new Uint8Array([1,2,3]); } };
      const handler = createImageRequestHandler({ inputRoot: root, processor, images: [entry], requestsPerMinute: 1 });
      const request = (path: string, init?: RequestInit) => handler(new Request("https://site.test" + path, init));
      const image = createRuntimeImage(entry);
      expect(getImageProps(image, { alt: "hero" }).src).toBe("/_zaakiy/image/hero/640/jpeg");
      const path = "/_zaakiy/image/hero/320/webp";
      const [a,b] = await Promise.all([request(path), request(path)]);
      expect(a.status).toBe(200); expect(b.status).toBe(200);
      expect(a.headers.get("content-type")).toBe("image/webp");
      expect(calls).toBe(2);
      expect((await request(path, { headers: { "If-None-Match": a.headers.get("etag")! } })).status).toBe(304);
      expect((await request(path, { method: "HEAD" })).status).toBe(200);
      expect((await request("/_zaakiy/image/hero/640/webp")).status).toBe(429);
      expect((await request("/_zaakiy/image/hero/999/webp")).status).toBe(404);
      expect((await request(path + "?url=https://evil.test")).status).toBe(404);
      expect((await request(path, { method: "POST" })).status).toBe(405);
      expect(calls).toBe(2);
    } finally { await rm(root, { recursive: true, force: true }); }
  });
  it("prunes only owned cache files", async () => {
    const root = await mkdtemp(join(tmpdir(), "zaakiy-prune-test-"));
    try {
      await writeFile(join(root, "a".repeat(64) + ".cache"), "abc");
      await writeFile(join(root, "b".repeat(64) + ".cache"), "abc");
      await mkdir(join(root, "c".repeat(64) + ".cache"));
      await writeFile(join(root, "notes.txt"), "keep");
      expect(await pruneImageCache(root, { maxEntries: 1, maxBytes: 3 })).toBe(1);
      expect(await readdir(root)).toHaveLength(3);
      expect(await pruneImageCache(root, { maxEntries: 0 })).toBe(1);
      expect(await readdir(root)).toEqual(["c".repeat(64) + ".cache", "notes.txt"]);
    } finally { await rm(root, { recursive: true, force: true }); }
  });
});
