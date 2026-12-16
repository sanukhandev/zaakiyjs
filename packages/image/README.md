# @zaakiyjs/image

A local-first, compiler-compatible image optimization package for ZaakiyJS. It offers responsive width variants, WebP/AVIF, an accessible native picture, optional tiny blur data URLs, content-addressed assets, layout-stable dimensions and SSR HTML output.

**No Next.js, React, Vue, network request or mandatory image processing dependency is added to browser bundles.**

## Install

Install @zaakiyjs/image plus a supported image codec in the **build environment**. Version-pin Sharp and your lockfile independently. Image transformation runs in Node/CI, never on a client.

The default modern format is **WebP**. AVIF is an explicit opt-in because encoding it is more CPU-intensive. The Sharp adapter uses AVIF effort 2 to bound build cost; do not interpret this as universal file-size superiority.

## Development and production with Vite (opt-in)

Keep original images in `src/assets/images/` and use the Node-only plugin alongside your existing Zaakiy Vite plugin:

~~~ts
import sharp from "sharp";
import { createSharpProcessor, zaakiyImagePlugin } from "@zaakiyjs/image/node";
// In the Vite plugins array:
zaakiyImagePlugin({
  processor: createSharpProcessor(sharp, "sharp-0.35.5"),
  images: [{ id: "hero", file: "hero.jpg", widths: [320, 640, 1280] }]
});
~~~

In development and production client builds, import the default manifest from `virtual:zaakiy-images` (declare this virtual module in your app's TypeScript declarations using the Node entry's `ImageManifest` type). The plugin caches encodings in `.zaakiy/cache/images/` and emits current hashed assets through Vite under `dist/assets/images/` (or your configured output directory). No generated files are written to `public`. Absolute local Vite bases such as `/site/` are supported; relative and CDN bases and SSR builds are not supported by this plugin. Dev serves only the current generated catalog in memory (128 MiB maximum) and reloads on declared source changes; it does not write public files. The trusted cache is git-ignored and pruned after successful generation (default 512 MiB / 8192 entries, configurable through cacheLimits). Use a dedicated cache directory. Corrupt entries fail closed. Vite's normal clean-output behavior is required to remove stale deployment files.

## Build responsive images (manual Node step)

~~~ts
import sharp from "sharp";
import { createSharpProcessor, optimizeLocalImages } from "@zaakiyjs/image/node";

const { manifest, outputs } = await optimizeLocalImages({
  inputRoot: "./public/photos",
  outputDir: "./public/_zaakiy/images", // explicit manual mode
  cacheDir: "./.zaakiy/cache/images", // optional incremental encoding cache
  publicPath: "/_zaakiy/images/",
  processor: createSharpProcessor(sharp, "sharp-0.35.5"),
  images: [{
    id: "hero",
    file: "hero.jpg",
    widths: [320, 640, 960, 1280],
    quality: 75,
    formats: ["webp", "avif"],
    placeholder: true
  }]
});
// Export manifest.images into a generated, trusted module or JSON asset at build time.
// Outputs are SHA-256-addressed image assets; no on-request transformation.
~~~

## Native browser rendering

~~~ts
import { createPicture, getImageProps } from "@zaakiyjs/image";
// image is manifest.images.hero loaded from a trusted generated image manifest
const picture = createPicture(document, image, {
  alt: "A descriptive photograph",
  sizes: "(max-width: 768px) 100vw, 50vw",
  priority: true
});
document.querySelector("#hero")?.append(picture);
const props = getImageProps(image, { alt: "A descriptive photograph" });
~~~

createPicture emits a real picture element with AVIF/WebP source sets and a JPEG/PNG fallback img. It is not a virtual DOM component. The image has explicit intrinsic width/height for aspect-ratio reservation, lazy loading by default, async decoding and high fetch priority when requested. The optional blurDataURL is provided as metadata, not injected into an inline HTML/style sink.

For SSR, import renderPictureHtml from the browser-safe root entry. Its attributes are HTML-escaped. Avoid injecting arbitrary HTML; only a trusted server template should insert the generated markup. Use the native Image component with explicit props in compiled client TSX; source catalog registration remains explicit. SSR uses renderPictureHtml, not the client component.

## Safety boundaries

- **Local files only.** No remote URL, data URI, HTTP fetch or on-demand optimization endpoint; no SSRF or arbitrary request-driven dimensions.
- JPEG/PNG/WebP/AVIF raster sources only. SVG/GIF/animated/multipage inputs are rejected.
- Realpath traversal + symlink containment; max 20 MiB source, 40 megapixels, 256 image IDs, 8 widths per image and a maximum 20 MiB per generated variant.
- Quality 30–90. Never upscale. Encode each format and breakpoint ahead of time, with bounded sequential work.
- The manifest hash covers source-derived encoded artifact digests, width, format and processor ID; filenames include SHA-256 of output bytes. Existing content-addressed paths are verified before reuse. No timestamps in manifest identity.
- Source materials are trusted build inputs, not remote user uploads. The optional Sharp package must be installed, pinned and audited by the consuming build. Metadata/decode tests run against the installed processor.

## Benchmarks and limits

The E9 Image Optimization benchmark in CI generates a deterministic JPEG fixture and encodes the same widths and formats with pinned Sharp. It records source bytes, per-variant bytes, transfer savings and build p50/p95, verifying output dimensions, content hashes and exact replay.

This is a **build-time** optimizer. Unlike Next.js' general on-demand /_next/image endpoint, it processes a bounded local catalog at build time. No direct faster-than-Next.js claim is made; benchmark browser fetch/LCP/CLS and on-demand cache behavior separately before full feature parity.

## Public API

Root: OptimizedImage, ImageSource, ImageViewOptions, ImageProps, getImageProps, renderPictureHtml, createPicture.

Node: createSharpProcessor, optimizeLocalImages, ImageProcessor, LocalImageSource, BuildImageOptions, ImageManifest, ImageBuildResult and ImageOutputFile.

## Native client TSX

~~~tsx
import { Image } from "@zaakiyjs/image";
import manifest from "virtual:zaakiy-images";
export function Hero() {
  return <Image image={manifest.images.hero!} alt="Hero photograph" priority={true} sizes="100vw" />;
}
~~~

The existing compiler component ABI inserts a native picture; the component captures props once per owner and does not claim reactive prop replacement or SSR lowering. For external providers, use createExternalImage with a trusted loader and exact HTTPS allowedOrigins; pass the same explicit allowedOrigins to Image or renderPictureHtml. The browser loads the provider directly; no server fetch, automatic provider authentication, or signed URL management is included.

## Optional public runtime image endpoint

The Node entry exports createRuntimeImage(entry) for responsive descriptors and createImageRequestHandler({ inputRoot, processor, images, concurrency, maxCacheBytes, requestsPerMinute }) for a Fetch Request -> Response server adapter. Mount only at /_zaakiy/image/ on a public server. The catalog contains trusted local files, explicit dimensions, allowed widths, formats and fallback. It never accepts arbitrary source paths, remote URLs or uploads. The handler has bounded encoding concurrency, cache-miss rate, memory LRU and same-key in-flight deduplication. Catalog sources must stay immutable during the server lifetime; restart on catalog/source changes. Add deployment-level rate limiting, CPU/time/memory limits and monitoring; this is not a private or multi-tenant image service. SSR templates can use renderPictureHtml(createRuntimeImage(entry), options).
