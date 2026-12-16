/** Node-only encoding cache for trusted build inputs. */
import { createHash } from "node:crypto";
import { lstat, mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { EncodedFormat, ImageProcessor } from "./node.js";

const digest = (bytes: Uint8Array | string): string =>
  createHash("sha256").update(bytes).digest("hex");
const MAX_BYTES = 20 * 1024 * 1024;
function checked(bytes: Uint8Array): Uint8Array {
  if (!(bytes instanceof Uint8Array) || bytes.length < 1 || bytes.length > MAX_BYTES)
    throw new TypeError("Image encoder produced an invalid or oversized asset");
  return bytes;
}
export function cachedEncoder(directory: string, processor: ImageProcessor, source: Uint8Array) {
  const sourceHash = digest(source);
  return async (request: { width: number; format: EncodedFormat; quality: number }): Promise<Uint8Array> => {
    const key = digest(JSON.stringify(["zaakiy.image-cache/1", processor.id,
      sourceHash, request.width, request.format, request.quality]));
    await mkdir(directory, { recursive: true });
    const target = join(directory, key + ".cache");
    try {
      const info = await lstat(target);
      if (!info.isFile() || info.size < 66 || info.size > MAX_BYTES + 65)
        throw new TypeError("Invalid image cache entry");
      const stored = await readFile(target);
      const bytes = checked(stored.subarray(65));
      if (stored[64] !== 10 || stored.subarray(0, 64).toString("ascii") !== digest(bytes))
        throw new TypeError("Image cache integrity check failed");
      return bytes;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    const bytes = checked(await processor.encode(source, request));
    const temp = await mkdtemp(join(directory, ".write-"));
    try {
      const file = join(temp, "entry");
      await writeFile(file, Buffer.concat([Buffer.from(digest(bytes) + "\n"), bytes]), { flag: "wx" });
      // Publish complete entries atomically; concurrent writers with identical pinned
      // inputs may replace each other, but no reader sees a partially written entry.
      await rename(file, target);
    } finally {
      await rm(temp, { recursive: true, force: true });
    }
    return bytes;
  };
}
