// SPDX-License-Identifier: FSL-1.1-MIT
// Realtime (SPEC §9): writes send a small event through Postgres NOTIFY (inside the writing transaction, so only
// committed changes are announced); every server LISTENs and streams events to browser tabs over Server-Sent Events at
// /api/events. Events are hints ("board X changed"), never content: the tab refetches through the normal, authorised
// routes. Each stream only passes events about boards the person can see, or addressed to them.
import crypto from "node:crypto";
import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { and, eq, gt } from "drizzle-orm";
import type { DB } from "./db/index.ts";
import type { AppEnv, C } from "./http.ts";
import { requireUser } from "./http.ts";
import { agents, attachments, boardMembers, boards, cards, checklistItems, checklists, comments, decisions, labels, lists, sessions, workspaceMembers } from "./db/schema.ts";
import { canSee } from "./access.ts";
import { membership } from "./routes/workspaces.ts";

import type { LiveEvent } from "./live.ts";
import { Wakes, WAKE_MAX, emit } from "./live.ts";
import { log, safeError } from "./observe.ts";
import { UUID_RE as UUID } from "../shared/ids.ts";
export type { LiveEvent };

// one per process: numbers what it hears and keeps the last 1000 events for reconnects (Last-Event-ID)
export class Hub {
  boot = crypto.randomBytes(4).toString("hex");
  seq = 0;
  buf: { n: number; e: LiveEvent }[] = [];
  subs = new Set<(id: string, e: LiveEvent) => void>();
  // this process's long-poll waiters (src/server/live.ts); {"wake": [...]} messages on the channel wake them
  wakes = new Wakes();
  receive = (payload: string) => {
    let e: LiveEvent & { wake?: unknown };
    try { e = JSON.parse(payload) as LiveEvent & { wake?: unknown }; } catch { return; }
    if (e && Array.isArray(e.wake)) { this.wakes.wake(...e.wake.slice(0, WAKE_MAX).filter((k): k is string => typeof k === "string")); return; }
    if (!e || typeof e.ws !== "string") return;
    const n = ++this.seq;
    this.buf.push({ n, e });
    if (this.buf.length > 1000) this.buf.shift();
    for (const f of this.subs) f(`${this.boot}-${n}`, e);
  };
  // the LISTEN connection came back: wake-ups sent while it was down were lost, so every local waiter re-reads now
  // (the 5 s re-check in the long-polls is the safety net either way)
  reconnected = () => { this.wakes.all(); };
  // events after lastId, or null when they're gone (another server, a restart, too old): the tab refetches
  after(lastId: string): { id: string; e: LiveEvent }[] | null {
    const [boot, n] = lastId.split("-");
    if (boot !== this.boot || !Number(n)) return null;
    const first = this.buf[0];
    if (first && first.n > Number(n) + 1) return null;
    return this.buf.filter((x) => x.n > Number(n)).map((x) => ({ id: `${this.boot}-${x.n}`, e: x.e }));
  }
}

/* ---------- person writes: which board did this request change? ---------- */
type Hit = { ws: string; board: string; card?: string | null };
async function boardOf(db: DB, kind: string, id: string): Promise<Hit | null> {
  const one = async <T,>(q: Promise<T[]>) => (await q)[0] ?? null;
  switch (kind) {
    case "boards": { const b = await one(db.select({ ws: boards.workspaceId, board: boards.id }).from(boards).where(eq(boards.id, id))); return b; }
    case "lists": return one(db.select({ ws: boards.workspaceId, board: lists.boardId }).from(lists).innerJoin(boards, eq(boards.id, lists.boardId)).where(eq(lists.id, id)));
    case "labels": return one(db.select({ ws: boards.workspaceId, board: labels.boardId }).from(labels).innerJoin(boards, eq(boards.id, labels.boardId)).where(eq(labels.id, id)));
    case "cards": return one(db.select({ ws: cards.workspaceId, board: cards.boardId, card: cards.id }).from(cards).where(eq(cards.id, id)));
    case "checklists": return one(db.select({ ws: cards.workspaceId, board: cards.boardId, card: cards.id }).from(checklists).innerJoin(cards, eq(cards.id, checklists.cardId)).where(eq(checklists.id, id)));
    case "checklist-items": return one(db.select({ ws: cards.workspaceId, board: cards.boardId, card: cards.id }).from(checklistItems).innerJoin(checklists, eq(checklists.id, checklistItems.checklistId)).innerJoin(cards, eq(cards.id, checklists.cardId)).where(eq(checklistItems.id, id)));
    case "comments": return one(db.select({ ws: cards.workspaceId, board: cards.boardId, card: cards.id }).from(comments).innerJoin(cards, eq(cards.id, comments.cardId)).where(eq(comments.id, id)));
    case "attachments": return one(db.select({ ws: attachments.workspaceId, board: attachments.boardId, card: attachments.cardId }).from(attachments).where(eq(attachments.id, id)));
    case "decisions": { const x = await one(db.select({ ws: decisions.workspaceId, board: decisions.boardId, card: decisions.cardId }).from(decisions).where(eq(decisions.id, id))); return x?.board ? { ws: x.ws, board: x.board, card: x.card } : null; }
  }
  return null;
}

// after a successful write under /api, tell the tabs; failures here never fail the request
export async function announce(c: C, next: () => Promise<void>) {
  const m = /^\/api\/([a-z-]+)\/([^/]+)(\/[^?]*)?$/.exec(c.req.path);
  const method = c.req.method;
  if (method === "GET" || method === "HEAD" || method === "OPTIONS" || !m) return next();
  const [, kind = "", id = "", rest = ""] = m;
  const db = c.get("deps").db;
  const before = UUID.test(id) && kind !== "workspaces" ? await boardOf(db, kind, id).catch((e) => { log("warn", "live event board lookup failed", { error: safeError(e) }); return null; }) : null;
  await next();
  if (c.res.status >= 400) return;
  try {
    const out: LiveEvent[] = [];
    if (kind === "workspaces" && UUID.test(id)) {
      if (rest === "/boards") out.push({ type: "boards", ws: id });
      else if (rest.startsWith("/members") || rest === "/transfer") out.push({ type: "access", ws: id });
      else if (rest.startsWith("/notifications")) { const u = c.get("user"); if (u) out.push({ type: "notify", ws: id, users: [u.id] }); }
    } else if (kind === "agents" && UUID.test(id)) {
      const [a] = await db.select({ ws: agents.workspaceId }).from(agents).where(eq(agents.id, id));
      if (a) out.push({ type: "agents", ws: a.ws, agent: id });
    } else if (before) {
      if (kind === "boards" && rest === "/star") return;
      out.push({ type: "board", ws: before.ws, board: before.board, card: before.card ?? null });
      if (kind === "boards" && (rest === "" || rest.startsWith("/members") || rest === "/restore")) out.push({ type: "access", ws: before.ws, board: before.board }, { type: "boards", ws: before.ws });
      if (kind === "cards" && method === "PATCH") {
        const after = await boardOf(db, "cards", id);
        if (after && after.board !== before.board) out.push({ type: "board", ws: after.ws, board: after.board, card: id });
      }
    }
    for (const e of out) await emit(db, e);
  } catch (e) { console.error(JSON.stringify({ level: "warn", msg: "realtime announce failed", error: safeError(e) })); }
}

/* ---------- the stream: GET /api/events?ws=<id> ---------- */
export const PING_MS = 25e3;
// how often an open stream re-checks its session: a tab that signed out (or was signed out everywhere, or whose
// session expired) stops getting hints within about a minute, on whichever server holds the stream
export const SESSION_CHECK_MS = 60e3;
export function eventRoutes(hub: Hub) {
  return new Hono<AppEnv>().get("/events", async (c) => {
    const user = requireUser(c);
    const m = await membership(c, c.req.query("ws") ?? "");
    const d = c.get("deps"), db = d.db, ws = m.workspaceId;
    const sessionId = c.get("sessionId");
    let checkedAt = d.now().getTime();
    const signedIn = async () => {
      if (!sessionId) return false;
      const [s] = await db.select({ id: sessions.id }).from(sessions).where(and(eq(sessions.id, sessionId), gt(sessions.expiresAt, d.now())));
      return !!s;
    };
    let role = m.role;
    const seen = new Map<string, boolean>();
    const sees = async (boardId: string) => {
      const hit = seen.get(boardId);
      if (hit !== undefined) return hit;
      const [b] = await db.select({ v: boards.visibility, ws: boards.workspaceId }).from(boards).where(eq(boards.id, boardId));
      const mem = b ? (await db.select({ u: boardMembers.userId }).from(boardMembers).where(eq(boardMembers.boardId, boardId))).map((r) => r.u) : [];
      const ok = !!b && b.ws === ws && canSee({ visibility: b.v, memberIds: mem }, { userId: user.id, role });
      seen.set(boardId, ok);
      return ok;
    };
    // a person removed from the workspace (or whose role changed) is re-checked on every access event
    const recheck = async () => {
      seen.clear();
      const [row] = await db.select({ role: workspaceMembers.role }).from(workspaceMembers).where(and(eq(workspaceMembers.workspaceId, ws), eq(workspaceMembers.userId, user.id)));
      if (!row) return false;
      role = row.role;
      return true;
    };
    const allowed = async (e: LiveEvent) => {
      if (e.ws !== ws) return false;
      if (e.users && !e.users.includes(user.id)) return false;
      if (e.board && !(await sees(e.board))) return false;
      return true;
    };
    c.header("x-accel-buffering", "no");
    return streamSSE(c, async (st) => {
      const queue: { id: string; e: LiveEvent }[] = [];
      let wakeUp: (() => void) | null = null, closed = false;
      const sub = (id: string, e: LiveEvent) => { if (e.ws !== ws) return; queue.push({ id, e }); wakeUp?.(); };
      hub.subs.add(sub);
      st.onAbort(() => { closed = true; hub.subs.delete(sub); wakeUp?.(); });
      const last = c.req.header("last-event-id") || c.req.query("last") || "";
      const missed = last ? hub.after(last) : [];
      if (missed === null) await st.writeSSE({ event: "reset", data: "{}", id: `${hub.boot}-${hub.seq}` });
      else queue.unshift(...missed);
      await st.writeSSE({ event: "hello", data: JSON.stringify({ ws }), ...(last ? {} : { id: `${hub.boot}-${hub.seq}` }) });
      try {
        while (!closed) {
          if (d.now().getTime() - checkedAt >= SESSION_CHECK_MS) {
            checkedAt = d.now().getTime();
            if (!(await signedIn())) { await st.writeSSE({ event: "gone", data: "{}" }); break; } // the tab closes its stream
          }
          while (queue.length && !closed) {
            const { id, e } = queue.shift()!;
            if (e.type === "access" && !(await recheck())) { await st.writeSSE({ event: "gone", data: "{}", id }); closed = true; break; }
            if (!(await allowed(e))) continue;
            const { users: _u, ...pub } = e;
            await st.writeSSE({ event: e.type, data: JSON.stringify(pub), id });
          }
          if (closed) break;
          await new Promise<void>((r) => { wakeUp = r; const t = setTimeout(r, PING_MS); t.unref?.(); });
          wakeUp = null;
          if (!queue.length && !closed) await st.write(": ping\n\n");
        }
      } finally { hub.subs.delete(sub); }
    });
  });
}
