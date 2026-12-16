import { defineConfig } from "vite";
import { zaakiyPlugin } from "@zaakiyjs/vite-plugin";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { createSharpProcessor, zaakiyImagePlugin } from "../../src/node.js";
import type { SharpFactory } from "../../src/node.js";

const fixture = dirname(fileURLToPath(new URL("./fixture/index.html", import.meta.url)));
const requireCodec = createRequire(resolve(".benchmark-image-codec/entry.cjs"));
const sharp = requireCodec("sharp") as SharpFactory;
export default defineConfig({
  root: fixture,
  plugins: [zaakiyPlugin(), zaakiyImagePlugin({
    processor: createSharpProcessor(sharp, "sharp-0.35.5"),
    images: [{ id: "hero", file: "hero.png", widths: [320, 640], formats: ["webp", "avif"] }]
  })],
  build: { target: "es2022", outDir: resolve(fixture, "dist"), emptyOutDir: true }
});
