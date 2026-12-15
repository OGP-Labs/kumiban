// SPDX-License-Identifier: FSL-1.1-MIT
// Image thumbnails (SPEC §6c Previews): longest side 640 px, same format, the original kept. Made once when an upload
// is confirmed and stored next to the original (attachments.preview_key). Best effort: a file sharp can't read keeps
// showing its original.
import sharp from "sharp";
import type { Storage } from "./storage.ts";

export const THUMB_PX = 640;
// formats we re-encode as themselves (GIF keeps its animation, AVIF encoding is slow: both show the original)
const FORMATS: Record<string, "png" | "jpeg" | "webp"> = { "image/png": "png", "image/jpeg": "jpeg", "image/webp": "webp" };
const MAX_PIXELS = 50e6;
const MAX_BYTES = 40 * 1024 * 1024; // larger files keep showing the original rather than being read into memory

export const thumbable = (mime: string) => mime in FORMATS;

// returns the thumbnail's key, or null when the original is small enough or can't be read
export async function makeThumb(storage: Storage, key: string, mime: string, size: number): Promise<string | null> {
  const fmt = FORMATS[mime];
  if (!fmt || size > MAX_BYTES) return null;
  try {
    const src = await storage.read(key);
    if (!src) return null;
    const img = sharp(src, { limitInputPixels: MAX_PIXELS, failOn: "error" });
    const m = await img.metadata();
    const w = m.autoOrient?.width ?? m.width, h = m.autoOrient?.height ?? m.height;
    if (!w || !h || Math.max(w, h) <= THUMB_PX) return null;
    const out = await img.rotate().resize(THUMB_PX, THUMB_PX, { fit: "inside", withoutEnlargement: true }).toFormat(fmt).toBuffer();
    const tkey = `${key}.thumb`;
    await storage.put(tkey, new Uint8Array(out), mime);
    return tkey;
  } catch (e) {
    console.error("could not make a thumbnail", key, (e as Error).message);
    return null;
  }
}
