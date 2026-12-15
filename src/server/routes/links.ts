// SPDX-License-Identifier: FSL-1.1-MIT
// Pasted Kumiban links as chips (SPEC "Files and links": "Inside Kumiban, pasted Kumiban links become reference
// chips"). The web app sends the Kumiban links it finds in chat messages, comments and decision threads; each comes
// back with its card, decision or board only when the viewer can see it. A Kumiban link the viewer can't see (a deleted
// item, a private board, another workspace) comes back with item null and private true: the web app shows a locked
// "Private card" chip, so a chip never leaks a title. Another server's link comes back unresolved and stays a link.
import { Hono } from "hono";
import { z } from "zod";
import { and, eq, isNull } from "drizzle-orm";
import type { AppEnv } from "../http.ts";
import { body, requireUser } from "../http.ts";
import { cards, decisions, workspaceMembers, workspaces } from "../db/schema.ts";
import { slugOwner } from "../ws-slugs.ts";
import { slugify } from "../../shared/slug.ts";
import { visibleBoards } from "./boards.ts";

// 1.3.2: web addresses never carry a uuid. A Kumiban link is /w/<ws>/card/PAY-12,
// /w/<ws>/b/<PREFIX>[/<slug>][?card=PAY-12] or /w/<ws>/decisions/D-12 (also under /app/, the open workspace's)
export type LinkKind = "card" | "decision" | "board";
export interface LinkRef { ws: string | null; type: LinkKind; prefix?: string; number?: number }
const REF = /^([A-Za-z0-9]{1,5})-(\d{1,9})$/;
export function parseLink(raw: string, appUrl: string): LinkRef | null {
  let u: URL;
  try { u = new URL(raw); } catch { return null; }
  if (u.origin !== new URL(appUrl).origin) return null;
  const m = /^\/(?:app|w\/([a-z0-9-]{1,64}))\/(card|b|decisions)\/([^/]+)(?:\/[^/]*)?\/?$/i.exec(u.pathname);
  if (!m) return null;
  const ws = m[1]?.toLowerCase() ?? null, kind = m[2]!.toLowerCase(), part = decodeURIComponent(m[3]!);
  const card = (v: string | null) => { const r = v ? REF.exec(v) : null; return r ? { ws, type: "card" as const, prefix: r[1]!.toUpperCase(), number: Number(r[2]) } : null; };
  if (kind === "card") return card(part);
  if (kind === "decisions") { const d = /^D-(\d{1,9})$/i.exec(part); return d ? { ws, type: "decision", number: Number(d[1]) } : null; }
  if (!/^[A-Za-z0-9]{1,5}$/.test(part)) return null;
  return u.searchParams.get("card") ? card(u.searchParams.get("card")) : { ws, type: "board", prefix: part.toUpperCase() };
}

export const linkRoutes = new Hono<AppEnv>()
  .post("/links", async (c) => {
    const u = requireUser(c);
    const v = await body(c, z.object({ urls: z.array(z.string().max(2000)).max(30) }));
    const d = c.get("deps"), db = d.db;
    const parsed = v.urls.map((url) => ({ url, ref: parseLink(url, d.env.appUrl) }));
    if (!parsed.some((p) => p.ref)) return c.json({ links: parsed.map((p) => ({ url: p.url, item: null })) });
    // only workspaces the person belongs to, and in each only the boards they can see (open or archived)
    const mine = await db.select({ ws: workspaceMembers.workspaceId, role: workspaceMembers.role, slug: workspaces.slug }).from(workspaceMembers).innerJoin(workspaces, eq(workspaces.id, workspaceMembers.workspaceId)).where(eq(workspaceMembers.userId, u.id));
    const vis = new Map<string, { id: string; name: string; color: string; prefix: string }[]>();
    const boardsIn = async (ws: (typeof mine)[number]) => {
      let b = vis.get(ws.ws);
      if (!b) { const who = { userId: u.id, role: ws.role }; b = [...(await visibleBoards(db, ws.ws, who)), ...(await visibleBoards(db, ws.ws, who, true))]; vis.set(ws.ws, b); }
      return b;
    };
    const item = async (r: LinkRef | null) => {
      if (!r) return null;
      const w = r.ws ? mine.find((x) => x.slug === r.ws) ?? (await slugOwner(db, r.ws).then((id) => mine.find((x) => x.ws === id))) : mine.find((x) => x.ws === (c.req.query("ws") ?? ""));
      if (!w) return null;
      const bs = await boardsIn(w), base = `/w/${w.slug}`;
      if (r.type === "decision") {
        const [x] = await db.select({ id: decisions.id, title: decisions.title, boardId: decisions.boardId, status: decisions.status, number: decisions.number }).from(decisions).where(and(eq(decisions.workspaceId, w.ws), eq(decisions.kind, "card"), eq(decisions.number, r.number!)));
        return x?.boardId && bs.some((b) => b.id === x.boardId) ? { type: "decision", id: x.id, label: x.title, status: x.status, href: `${base}/decisions/D-${x.number}` } : null;
      }
      const b = bs.find((x) => x.prefix.toUpperCase() === r.prefix);
      if (!b) return null;
      if (r.type === "board") return { type: "board", id: b.id, label: b.name, color: b.color, href: `${base}/b/${encodeURIComponent(b.prefix.toUpperCase())}/${slugify(b.name)}` };
      const [k] = await db.select({ id: cards.id, number: cards.number, title: cards.title }).from(cards).where(and(eq(cards.workspaceId, w.ws), eq(cards.boardId, b.id), eq(cards.number, r.number!), isNull(cards.deletedAt)));
      const code = k ? `${b.prefix}-${k.number}` : "";
      return k ? { type: "card", id: k.id, code, label: k.title, href: `${base}/b/${encodeURIComponent(b.prefix.toUpperCase())}/${slugify(b.name)}?card=${encodeURIComponent(code)}` } : null;
    };
    const out = [];
    for (const p of parsed.slice(0, 30)) { const x = await item(p.ref); out.push({ url: p.url, item: x, ...(p.ref && !x ? { private: true } : {}) }); }
    return c.json({ links: out });
  });
