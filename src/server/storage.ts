// SPDX-License-Identifier: FSL-1.1-MIT
// File storage for attachments (SPEC §6c): a private bucket, short-lived signed URLs for upload and download.
// Three drivers behind one interface:
//  - s3: any S3-compatible store (AWS S3, MinIO, Supabase Storage's S3 endpoint), presigned PUT/GET URLs.
//  - local: a folder on disk (self-hosting without object storage, local development). URLs point at /api/files/<token>,
//    signed with HMAC and served by this server.
//  - memory: the same signed-URL routes over a Map, for tests.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { S3Client, PutObjectCommand, GetObjectCommand, HeadObjectCommand, DeleteObjectCommand, ListObjectsV2Command } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

export interface SignedUpload { url: string; method: "PUT"; headers: Record<string, string> }
export interface Storage {
  driver: "s3" | "local" | "memory";
  // a URL the browser PUTs the file to; the store refuses a different size or type where it can
  uploadUrl(key: string, o: { mime: string; size: number; expiresSec?: number }): Promise<SignedUpload>;
  // a URL that downloads the file; inline only for raster images (previews), otherwise Content-Disposition: attachment
  downloadUrl(key: string, o: { fileName: string; mime: string; inline?: boolean; expiresSec?: number }): Promise<string>;
  // the stored size, or null when nothing was uploaded
  size(key: string): Promise<number | null>;
  remove(key: string): Promise<void>;
  // remove every file under a folder-like prefix ("<workspace id>/"): a deleted workspace's files (src/server/storage-deletions.ts)
  removePrefix(prefix: string): Promise<void>;
  // store bytes the server already holds (agent uploads by URL or base64)
  put(key: string, bytes: Uint8Array, mime: string): Promise<void>;
  // the stored bytes (server-side thumbnails), or null when nothing is there
  read(key: string): Promise<Uint8Array | null>;
}

// a prefix names one folder ("a/", "a/b/"), never the whole store
export function checkPrefix(prefix: string): string {
  if (!/^[A-Za-z0-9_-]+(\/[A-Za-z0-9_-]+)*\/$/.test(prefix)) throw new Error("bad storage prefix");
  return prefix;
}

// images that may show inline (never SVG or HTML: SPEC §6c)
export const INLINE_IMAGES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif"]);
// a file type a client or Trello names ("type/subtype"), lower-cased; anything else is no type
export const MIME_TYPE = /^[\w.+-]+\/[\w.+-]+$/;
// common file types by extension, for files whose type wasn't given (SVG stays application/octet-stream)
const BY_EXT: Record<string, string> = {
  md: "text/markdown", markdown: "text/markdown", txt: "text/plain", csv: "text/csv", json: "application/json", pdf: "application/pdf", zip: "application/zip",
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp",
};
export const mimeFromName = (fileName: string) => BY_EXT[(/\.([A-Za-z0-9]+)$/.exec(fileName)?.[1] ?? "").toLowerCase()] ?? null;
export const contentDisposition = (fileName: string, inline: boolean) => {
  const ascii = fileName.replace(/[^\x20-\x7e]|["\\]/g, "_");
  return `${inline ? "inline" : "attachment"}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
};

/* ---------- S3 ---------- */
// the SDK has no request timeout by default (a stalled store hangs the request); 5 s to connect, 30 s without data,
// and the SDK's default 3 attempts, stated
export const S3_LIMITS = { requestHandler: { connectionTimeout: 5_000, requestTimeout: 30_000 }, maxAttempts: 3 };
// Checksums only where an operation requires them (the SDK default before 3.729): signed upload links must not carry a
// checksum of an empty body, and many S3-compatible stores reject the newer default headers.
export const S3_COMPAT = { requestChecksumCalculation: "WHEN_REQUIRED", responseChecksumValidation: "WHEN_REQUIRED" } as const;
// publicEndpoint: the address browsers use for signed links, when it differs from the one the server reaches (Docker networks)
export interface S3Config { endpoint: string; publicEndpoint?: string; bucket: string; region: string; accessKeyId: string; secretAccessKey: string; forcePathStyle: boolean }
export function s3Storage(cfg: S3Config): Storage {
  const make = (endpoint: string) => new S3Client({
    region: cfg.region, forcePathStyle: cfg.forcePathStyle,
    ...(endpoint ? { endpoint } : {}),
    credentials: { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey },
    ...S3_LIMITS, ...S3_COMPAT,
  });
  const client = make(cfg.endpoint);
  const signer = cfg.publicEndpoint ? make(cfg.publicEndpoint) : client; // signing is offline; no request goes there
  return {
    driver: "s3",
    async uploadUrl(key, o) {
      const cmd = new PutObjectCommand({ Bucket: cfg.bucket, Key: key, ContentType: o.mime, ContentLength: o.size });
      const url = await getSignedUrl(signer, cmd, { expiresIn: o.expiresSec ?? 900, signableHeaders: new Set(["content-type", "content-length"]) });
      return { url, method: "PUT", headers: { "content-type": o.mime } };
    },
    async downloadUrl(key, o) {
      const inline = !!o.inline && INLINE_IMAGES.has(o.mime);
      const cmd = new GetObjectCommand({ Bucket: cfg.bucket, Key: key, ResponseContentDisposition: contentDisposition(o.fileName, inline), ResponseContentType: inline ? o.mime : "application/octet-stream" });
      const w = linkWindow(Date.now(), o.expiresSec ?? 300);
      return getSignedUrl(signer, cmd, { signingDate: new Date(w.from), expiresIn: w.seconds });
    },
    async size(key) {
      try { const r = await client.send(new HeadObjectCommand({ Bucket: cfg.bucket, Key: key })); return r.ContentLength ?? 0; } catch (e) {
        const status = (e as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
        if (status === 404 || (e as Error).name === "NotFound") return null;
        throw e;
      }
    },
    async remove(key) { await client.send(new DeleteObjectCommand({ Bucket: cfg.bucket, Key: key })); },
    async removePrefix(prefix) {
      checkPrefix(prefix);
      // one page at a time: list, delete each, list again until nothing is left
      for (let i = 0; i < 1000; i++) {
        const r = await client.send(new ListObjectsV2Command({ Bucket: cfg.bucket, Prefix: prefix, MaxKeys: 1000 }));
        const keys = (r.Contents ?? []).map((o) => o.Key).filter((k): k is string => !!k && k.startsWith(prefix));
        if (!keys.length) return;
        for (const k of keys) await client.send(new DeleteObjectCommand({ Bucket: cfg.bucket, Key: k }));
      }
    },
    async put(key, bytes, mime) { await client.send(new PutObjectCommand({ Bucket: cfg.bucket, Key: key, ContentType: mime, Body: bytes, ContentLength: bytes.byteLength })); },
    async read(key) {
      try { const r = await client.send(new GetObjectCommand({ Bucket: cfg.bucket, Key: key })); return r.Body ? await r.Body.transformToByteArray() : null; } catch (e) {
        const status = (e as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
        if (status === 404 || (e as Error).name === "NoSuchKey") return null;
        throw e;
      }
    },
  };
}

/* ---------- signed tokens for the local and memory drivers ---------- */
interface Grant { k: string; op: "put" | "get"; exp: number; max?: number; mime?: string; name?: string; inline?: boolean }
const b64 = (s: string | Buffer) => Buffer.from(s).toString("base64url");
export function signGrant(secret: Buffer, g: Grant) {
  const body = b64(JSON.stringify(g));
  return `${body}.${crypto.createHmac("sha256", secret).update(body).digest("base64url")}`;
}
export function readGrant(secret: Buffer, token: string, now: number): Grant | null {
  const [body, mac] = token.split(".");
  if (!body || !mac) return null;
  const want = crypto.createHmac("sha256", secret).update(body).digest();
  const got = Buffer.from(mac, "base64url");
  if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) return null;
  try {
    const g = JSON.parse(Buffer.from(body, "base64url").toString()) as Grant;
    return typeof g.k === "string" && g.exp > now ? g : null;
  } catch { return null; }
}

// the bytes behind the local and memory drivers
export interface Blobs {
  write(key: string, body: ReadableStream<Uint8Array>, max: number): Promise<number>; // throws TooLarge past max
  read(key: string): Promise<{ stream: ReadableStream<Uint8Array>; size: number } | null>;
  size(key: string): Promise<number | null>;
  remove(key: string): Promise<void>;
  removePrefix(prefix: string): Promise<void>;
}
export class TooLarge extends Error {}

// counts bytes as they pass and stops past the limit
function limited(body: ReadableStream<Uint8Array>, max: number, count: (n: number) => void) {
  let n = 0;
  return body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, ctl) { n += chunk.byteLength; if (n > max) throw new TooLarge("too large"); count(n); ctl.enqueue(chunk); },
  }));
}

// 1.19.1: download links are signed from the start of a 4-minute window, so every load in that window gets the same
// link and the browser shows an image it already has instead of fetching it again (an empty box each time the chat
// reloaded). Each link still works for at least the asked lifetime from now.
export const LINK_WINDOW_MS = 240e3;
export function linkWindow(now: number, lifetimeSec: number) {
  const from = Math.floor(now / LINK_WINDOW_MS) * LINK_WINDOW_MS;
  return { from, seconds: lifetimeSec + LINK_WINDOW_MS / 1000 };
}

export function memoryBlobs(): Blobs & { map: Map<string, Uint8Array> } {
  const map = new Map<string, Uint8Array>();
  return {
    map,
    async write(key, body, max) {
      const parts: Uint8Array[] = [];
      let n = 0;
      for await (const c of limited(body, max, (x) => { n = x; })) parts.push(c);
      map.set(key, Buffer.concat(parts)); return n;
    },
    async read(key) {
      const b = map.get(key);
      return b ? { stream: new Blob([new Uint8Array(b)]).stream(), size: b.byteLength } : null;
    },
    async size(key) { return map.get(key)?.byteLength ?? null; },
    async remove(key) { map.delete(key); },
    async removePrefix(prefix) { checkPrefix(prefix); for (const k of [...map.keys()]) if (k.startsWith(prefix)) map.delete(k); },
  };
}

// keys are server-made (workspace/uuid/…); resolve inside the folder and refuse anything that would leave it
export function diskBlobs(dir: string): Blobs {
  const root = path.resolve(dir);
  const at = (key: string) => {
    const p = path.resolve(root, key);
    if (!p.startsWith(root + path.sep)) throw new Error("bad storage key");
    return p;
  };
  return {
    async write(key, body, max) {
      const p = at(key);
      await fs.promises.mkdir(path.dirname(p), { recursive: true });
      const tmp = `${p}.${crypto.randomUUID()}.part`;
      let n = 0;
      try {
        await pipeline(Readable.fromWeb(limited(body, max, (x) => { n = x; }) as import("node:stream/web").ReadableStream), fs.createWriteStream(tmp));
        await fs.promises.rename(tmp, p);
      } catch (e) { await fs.promises.rm(tmp, { force: true }); throw e; }
      return n;
    },
    async read(key) {
      const p = at(key);
      const st = await fs.promises.stat(p).catch(() => null);
      if (!st) return null;
      return { stream: Readable.toWeb(fs.createReadStream(p)) as ReadableStream<Uint8Array>, size: st.size };
    },
    async size(key) { return (await fs.promises.stat(at(key)).catch(() => null))?.size ?? null; },
    async remove(key) { await fs.promises.rm(at(key), { force: true }); },
    async removePrefix(prefix) { await fs.promises.rm(at(checkPrefix(prefix).slice(0, -1)), { recursive: true, force: true }); },
  };
}

// local and memory: URLs to this server's /api/files/<token> (routes/files.ts)
export function signedStorage(driver: "local" | "memory", blobs: Blobs, secret: Buffer, now: () => number = Date.now): Storage & { blobs: Blobs; secret: Buffer } {
  return {
    driver, blobs, secret,
    async uploadUrl(key, o) {
      const t = signGrant(secret, { k: key, op: "put", exp: now() + (o.expiresSec ?? 900) * 1000, max: o.size, mime: o.mime });
      return { url: `/api/files/${t}`, method: "PUT", headers: { "content-type": o.mime } };
    },
    async downloadUrl(key, o) {
      const w = linkWindow(now(), o.expiresSec ?? 300);
      return `/api/files/${signGrant(secret, { k: key, op: "get", exp: w.from + w.seconds * 1000, name: o.fileName, mime: o.mime, inline: !!o.inline && INLINE_IMAGES.has(o.mime) })}`;
    },
    size: (key) => blobs.size(key),
    remove: (key) => blobs.remove(key),
    removePrefix: (prefix) => blobs.removePrefix(prefix),
    async put(key, bytes) { await blobs.write(key, new Blob([new Uint8Array(bytes)]).stream(), bytes.byteLength); },
    async read(key) { const f = await blobs.read(key); return f ? new Uint8Array(await new Response(f.stream).arrayBuffer()) : null; },
  };
}

export interface StorageEnv { driver: "s3" | "local"; dir: string; s3: S3Config }
export function storageFromEnv(e: StorageEnv, secret: Buffer): Storage {
  if (e.driver === "s3") return s3Storage(e.s3);
  return signedStorage("local", diskBlobs(e.dir), secret);
}

// the origins browsers load signed S3 links from (image previews, photo backgrounds, direct uploads), for the
// Content-Security-Policy; none for local storage, whose links are the app's own /api/files/…
export function storageOrigins(e: StorageEnv): string[] {
  if (e.driver !== "s3") return [];
  const ep = e.s3.publicEndpoint || e.s3.endpoint;
  try {
    if (ep) { const u = new URL(ep); return [e.s3.forcePathStyle ? u.origin : `${u.protocol}//${e.s3.bucket}.${u.host}`]; }
  } catch { return []; }
  // AWS itself: the regional address, and the global one us-east-1 buckets may also be signed for
  const hosts = [`s3.${e.s3.region}.amazonaws.com`, "s3.amazonaws.com"];
  return hosts.map((h) => e.s3.forcePathStyle ? `https://${h}` : `https://${e.s3.bucket}.${h}`);
}
