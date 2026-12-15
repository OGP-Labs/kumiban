// SPDX-License-Identifier: FSL-1.1-MIT
// Image blocks in a decision's context (SPEC §5.2a, 1.3.2). An https image is fetched by the server, never by the
// person's browser (that would tell an agent-chosen host who looked, and the CSP allows no other image hosts): only a
// URL stored in that decision's blocks, from a public address (src/server/netsafe.ts), up to 5 MB, PNG, JPEG, GIF or
// WebP, re-encoded as WebP (no SVG, no metadata, nothing the browser could run). An attachment image is shown through
// the attachment store with the same checks as any card file (GET /api/attachments/:id/url).
import { and, eq, inArray, isNull } from "drizzle-orm";
import sharp from "sharp";
import type { DB } from "./db/index.ts";
import type { Deps } from "./http.ts";
import { attachments } from "./db/schema.ts";
import { checkedAddress, pinnedFetch } from "./netsafe.ts";
import { privateAddress } from "./agents/core.ts";
import { UUID_RE as UUID } from "../shared/ids.ts";

export const IMAGE_MAX_BYTES = 5 * 1024 * 1024;
export const IMAGE_MAX_PX = 1600;
const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);
const s = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

// one item of an images block: an https URL or an attachment id, plus caption and alt text
export function cleanImageItem(v: unknown): Record<string, string> | null {
  if (!v || typeof v !== "object") return null;
  const x = v as Record<string, unknown>, extra = { ...(s(x.caption, 200) ? { caption: s(x.caption, 200) } : {}), ...(s(x.alt, 200) ? { alt: s(x.alt, 200) } : {}) };
  const url = s(x.url, 2000), att = s(x.attachment, 40);
  if (att && UUID.test(att)) return { attachment: att.toLowerCase(), ...extra };
  if (/^https:\/\//i.test(url)) { try { const u = new URL(url); if (!u.username && !u.password) return { url: u.toString(), ...extra }; } catch { /* not a URL */ } }
  return null;
}

// attachment items must be an image file on this board, in this workspace, ready and not deleted; others are dropped
export async function checkImageAttachments(db: DB, ws: string, boardId: string, blocks: Record<string, unknown>[]) {
  const ids = blocks.flatMap((b) => (b.type === "images" && Array.isArray(b.items) ? (b.items as Record<string, string>[]).map((i) => i.attachment).filter((x): x is string => !!x) : []));
  if (!ids.length) return blocks;
  const ok = new Set((await db.select({ id: attachments.id, mime: attachments.mime }).from(attachments)
    .where(and(inArray(attachments.id, ids), eq(attachments.workspaceId, ws), eq(attachments.boardId, boardId), eq(attachments.status, "ready"), isNull(attachments.deletedAt))))
    .filter((a) => IMAGE_TYPES.has(a.mime)).map((a) => a.id));
  return blocks.map((b) => (b.type !== "images" ? b : { ...b, items: (b.items as Record<string, string>[]).filter((i) => !i.attachment || ok.has(i.attachment)) }));
}

// the https URL of item `item` of block `block`, if it is one
export function imageUrlOf(blocks: Record<string, unknown>[], block: number, item: number): string | null {
  const b = blocks[block];
  if (!b || b.type !== "images" || !Array.isArray(b.items)) return null;
  const u = (b.items[item] as { url?: unknown } | undefined)?.url;
  return typeof u === "string" && /^https:\/\//i.test(u) ? u : null;
}

// fetch and re-encode; null on anything off (private address, redirect, too big, not an image, unreadable)
export async function fetchImage(d: Pick<Deps, "fetchImpl" | "resolve">, url: string): Promise<Uint8Array | null> {
  try {
    const u = new URL(url);
    if (u.protocol !== "https:" || u.username || u.password) return null;
    const addr = await checkedAddress(u.hostname, privateAddress, d.resolve).catch(() => null);
    if (!addr) return null;
    const r = await (d.fetchImpl ?? pinnedFetch(addr))(u.toString(), { redirect: "manual", signal: AbortSignal.timeout(10e3), headers: { accept: "image/png,image/jpeg,image/gif,image/webp" } }).catch(() => null);
    if (!r || !r.ok) return null;
    const mime = (r.headers.get("content-type") || "").split(";")[0]!.trim().toLowerCase();
    if (!IMAGE_TYPES.has(mime) || Number(r.headers.get("content-length") || 0) > IMAGE_MAX_BYTES) return null;
    const parts: Uint8Array[] = [];
    let n = 0;
    for await (const chunk of r.body ?? []) { n += chunk.byteLength; if (n > IMAGE_MAX_BYTES) return null; parts.push(chunk); }
    const out = await sharp(Buffer.concat(parts), { limitInputPixels: 40e6, failOn: "error" }).rotate().resize(IMAGE_MAX_PX, IMAGE_MAX_PX, { fit: "inside", withoutEnlargement: true }).webp({ quality: 82 }).toBuffer();
    return new Uint8Array(out);
  } catch { return null; }
}
