import type { ViewNode } from "@zaakiyjs/core";
/**
 * Browser-safe ZaakiyJS image descriptors.
 * Optimization is performed in Node/CI, never in the browser runtime.
 */
export interface ImageSource {
  readonly type: "image/avif" | "image/webp";
  readonly srcSet: string;
}
export interface OptimizedImage {
  readonly schema: "zaakiy.image/1";
  readonly width: number;
  readonly height: number;
  readonly src: string;
  readonly srcSet: string;
  readonly sources: readonly ImageSource[];
  /** Optional tiny encoded placeholder; never executed or loaded by this module. */
  readonly blurDataURL?: string;
}
export interface ImageViewOptions {
  /** Required. Use an empty string only for genuinely decorative images. */
  readonly alt: string;
  /** Responsive display slot sizing. Defaults to 100vw. */
  readonly sizes?: string;
  /** Prioritize an LCP/above-fold image; ordinary images remain lazy. */
  readonly priority?: boolean;
  /** Explicit HTTPS origins for trusted external loader descriptors. Local-only by default. */
  readonly allowedOrigins?: readonly string[];
}
export interface ImageProps {
  readonly src: string;
  readonly srcSet: string;
  readonly sizes: string;
  readonly width: number;
  readonly height: number;
  readonly alt: string;
  readonly loading: "lazy" | "eager";
  readonly decoding: "async";
  readonly fetchPriority: "auto" | "high";
}
const PATH = /^\/[A-Za-z0-9_./-]+$/;
function safeAssetPath(value: string): boolean {
  return typeof value === "string" && value.length > 1 && value.length <= 512 &&
    PATH.test(value) && !value.startsWith("//") &&
    !value.split("/").some(part => part === "." || part === "..");
}
function safeImageUrl(value: string, allowedOrigins: readonly string[] = []): boolean {
  if (safeAssetPath(value)) return true;
  if (!Array.isArray(allowedOrigins) || typeof value !== "string" || value.length > 2048 ||
      /[\s,\\<>"']/.test(value) || !value.startsWith("https://")) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && !url.hash &&
      allowedOrigins.includes(url.origin);
  } catch { return false; }
}
function checkSrcSet(srcSet: string, allowedOrigins?: readonly string[]): void {
  if (typeof srcSet !== "string" || srcSet.length === 0 || srcSet.length > 16_384 ||
      !srcSet.split(",").every(entry => {
        const m = /^(\S+) ([1-9]\d{0,4})w$/.exec(entry.trim());
        return Boolean(m && safeImageUrl(m[1]!, allowedOrigins));
      })) throw new TypeError("Invalid local responsive image srcSet");
}
function inspect(image: OptimizedImage, options: ImageViewOptions): string {
  if (!image || image.schema !== "zaakiy.image/1" ||
      !Number.isSafeInteger(image.width) || image.width < 1 || image.width > 16_384 ||
      !Number.isSafeInteger(image.height) || image.height < 1 || image.height > 16_384 ||
      !safeImageUrl(image.src, options?.allowedOrigins) ||
      !Array.isArray(image.sources) || image.sources.length > 2 ||
      typeof options?.alt !== "string" || options.alt.length > 4096) {
    throw new TypeError("Invalid optimized image or missing accessible alt text");
  }
  checkSrcSet(image.srcSet, options.allowedOrigins);
  const types = new Set<string>();
  for (const source of image.sources) {
    if (!source || !["image/avif", "image/webp"].includes(source.type) ||
        types.has(source.type)) throw new TypeError("Invalid or duplicated picture source");
    types.add(source.type);
    checkSrcSet(source.srcSet, options.allowedOrigins);
  }
  const sizes = options.sizes ?? "100vw";
  if (typeof sizes !== "string" || !sizes || sizes.length > 1024 ||
      /[<>"']/.test(sizes) ||
      [...sizes].some(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)) throw new TypeError("Invalid responsive sizes");
  return sizes;
}
const escape = (text: string): string => text
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
/** Returns native image attributes for use in compiler-generated DOM bindings. */
export function getImageProps(image: OptimizedImage, options: ImageViewOptions): ImageProps {
  const sizes = inspect(image, options);
  return Object.freeze({
    src: image.src, srcSet: image.srcSet, sizes,
    width: image.width, height: image.height, alt: options.alt,
    loading: options.priority ? "eager" : "lazy",
    decoding: "async",
    fetchPriority: options.priority ? "high" : "auto"
  });
}
/** Escaped static HTML for trusted SSR/SSG templates, never an innerHTML sink. */
export function renderPictureHtml(image: OptimizedImage, options: ImageViewOptions): string {
  const p = getImageProps(image, options);
  const sources = image.sources.map(source =>
    '<source type="' + source.type + '" srcset="' + escape(source.srcSet) +
    '" sizes="' + escape(p.sizes) + '">').join("");
  return "<picture>" + sources + '<img src="' + escape(p.src) +
    '" srcset="' + escape(p.srcSet) + '" sizes="' + escape(p.sizes) +
    '" width="' + p.width + '" height="' + p.height + '" alt="' + escape(p.alt) +
    '" loading="' + p.loading + '" decoding="async" fetchpriority="' +
    p.fetchPriority + '"></picture>';
}
/** Pure native DOM element construction. This is not a React/Vue runtime. */
export function createPicture(
  document: Document, image: OptimizedImage, options: ImageViewOptions
): HTMLPictureElement {
  const p = getImageProps(image, options);
  const picture = document.createElement("picture");
  for (const source of image.sources) {
    const element = document.createElement("source");
    element.type = source.type;
    element.srcset = source.srcSet;
    element.sizes = p.sizes;
    picture.append(element);
  }
  const img = document.createElement("img");
  img.sizes = p.sizes;
  img.width = p.width;
  img.height = p.height;
  img.alt = p.alt;
  img.loading = p.loading;
  img.decoding = "async";
  img.setAttribute("fetchpriority", p.fetchPriority);
  picture.append(img);
  img.srcset = p.srcSet;
  img.src = p.src;
  return picture;
}

/** Native component consumed by the existing compiler component-call ABI.
 * Props are captured at component initialization; use a keyed region for replacement.
 */
export interface ImageComponentProps extends ImageViewOptions {
  readonly image: OptimizedImage;
  readonly class?: string;
  readonly imageClass?: string;
}
export function Image(props: ImageComponentProps): ViewNode {
  const picture = createPicture(document, props.image, props);
  if (props.class) picture.className = props.class;
  if (props.imageClass) picture.querySelector("img")!.className = props.imageClass;
  return picture as unknown as ViewNode;
}
export interface ExternalImageOptions {
  readonly source: string;
  readonly width: number;
  readonly height: number;
  readonly widths: readonly number[];
  readonly quality?: number;
  readonly allowedOrigins: readonly string[];
  readonly loader: (request: { source: string; width: number; quality: number }) => string;
}
/** Delegates URL construction to a trusted provider adapter; no network fetch occurs here. */
export function createExternalImage(options: ExternalImageOptions): OptimizedImage {
  const { width, height, widths, source, allowedOrigins, loader } = options;
  const quality = options.quality ?? 75;
  if (typeof source !== "string" || !source || source.length > 1024 ||
      !Number.isSafeInteger(width) || width < 1 || width > 16384 ||
      !Number.isSafeInteger(height) || height < 1 || height > 16384 ||
      !Array.isArray(widths) || widths.length < 1 || widths.length > 8 ||
      widths.some(w => !Number.isSafeInteger(w) || w < 1 || w > Math.min(width, 4096)) ||
      !Number.isSafeInteger(quality) || quality < 30 || quality > 90 ||
      !Array.isArray(allowedOrigins) || !allowedOrigins.length || allowedOrigins.length > 16 ||
      typeof loader !== "function") throw new TypeError("Invalid external image configuration");
  for (const origin of allowedOrigins) {
    const parsed = new URL(origin);
    if (parsed.protocol !== "https:" || parsed.origin !== origin)
      throw new TypeError("External image origin must be an exact HTTPS origin");
  }
  const entries = [...new Set(widths)].sort((a, b) => a - b).map(w => {
    const url = loader({ source, width: w, quality });
    if (!safeImageUrl(url, allowedOrigins) || !url.startsWith("https://"))
      throw new TypeError("Unapproved external image URL");
    return { url, width: w };
  });
  return Object.freeze({
    schema: "zaakiy.image/1", width, height, src: entries[entries.length - 1]!.url,
    srcSet: entries.map(entry => entry.url + " " + entry.width + "w").join(", "),
    sources: Object.freeze([])
  });
}
