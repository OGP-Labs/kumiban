// SPDX-License-Identifier: FSL-1.1-MIT
// Files and links an agent sends with ask_person or send_message (SPEC §6c). Files come as base64 with
// the same limits as people's uploads (size per file, at most 10, Windows programs and scripts refused) and are stored
// like any upload. Links are kept as {title, url} and shown as links: the server never fetches them (no SSRF).
import crypto from "node:crypto";
import type { AgentLink } from "../db/schema.ts";
import { BLOCKED, extOf } from "../routes/cards.ts";
import type { Ag } from "./core.ts";
import { AgentError } from "./core.ts";

const s = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max);
export interface AgentBlob { name: string; bytes: Buffer; mime: string; key: string }

// check every file before anything is stored: one bad file refuses the call with a clear error
// mb: the workspace's per-file limit (src/server/billing.ts uploadLimitMb)
export function agentFiles(ag: Pick<Ag, "d">, v: unknown, board: { id: string; workspaceId: string }, mb: number): AgentBlob[] {
  const files = (Array.isArray(v) ? v : []) as { name?: unknown; mime?: unknown; base64?: unknown }[];
  if (files.length > 10) throw new AgentError(400, "At most 10 files per message.");
  const max = mb * 1048576;
  return files.map((f) => {
    const name = s(f.name, 255).replace(/[\u0000-\u001f/\\]/g, "_");
    if (!name || typeof f.base64 !== "string") throw new AgentError(400, "attachments need name and base64.");
    if (BLOCKED.has(extOf(name))) throw new AgentError(400, `“${name}” can't be attached: Windows programs and scripts are blocked for safety. Zip it if it really needs sharing.`);
    const b64 = f.base64.replace(/\s+/g, "");
    if (b64.length * 0.75 > max + 4) throw new AgentError(413, `“${name}” is over the ${mb} MB limit per file.`);
    if (!/^[A-Za-z0-9+/=_-]*$/.test(b64)) throw new AgentError(400, `“${name}”: base64 isn't valid base64.`);
    const bytes = Buffer.from(b64, "base64");
    if (!bytes.byteLength) throw new AgentError(400, `“${name}” is empty.`);
    if (bytes.byteLength > max) throw new AgentError(413, `“${name}” is ${Math.ceil(bytes.byteLength / 1048576)} MB, over the ${mb} MB limit per file.`);
    const m = s(f.mime, 200);
    const mime = /^[\w.+-]+\/[\w.+-]+$/.test(m) ? m.toLowerCase() : "application/octet-stream";
    return { name, bytes, mime, key: `${board.workspaceId}/${board.id}/${crypto.randomUUID()}` };
  });
}
export async function storeFiles(ag: Pick<Ag, "d">, blobs: AgentBlob[]) {
  for (const f of blobs) await ag.d.storage.put(f.key, f.bytes, f.mime);
}

// links: http(s) only, no credentials, at most 10; kept as text and never requested by the server
export function agentLinks(v: unknown): AgentLink[] {
  const ls = (Array.isArray(v) ? v : []) as { title?: unknown; url?: unknown }[];
  if (ls.length > 10) throw new AgentError(400, "At most 10 links per message.");
  return ls.map((l) => {
    const url = s(l.url, 2000);
    let u: URL;
    try { u = new URL(url); } catch { throw new AgentError(400, `links: “${url}” isn't a URL.`); }
    if ((u.protocol !== "https:" && u.protocol !== "http:") || u.username || u.password) throw new AgentError(400, `links: “${url}” must be an http(s) URL.`);
    return { title: s(l.title, 200) || u.host, url: u.toString() };
  });
}
