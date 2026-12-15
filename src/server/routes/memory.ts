// SPDX-License-Identifier: FSL-1.1-MIT
// Shared agent memory for people (v1.3.0; SPEC §3.1 editMemory, §11e item 25): list (all, the workspace, or one
// board), add, edit, turn on/off, delete. Every route checks membership, scopes by workspace_id and, for board entries,
// canSee; writes need editMemory. One audit_log row per change (src/server/memory.ts).
import { Hono } from "hono";
import { and, desc, eq, inArray, or } from "drizzle-orm";
import type { AppEnv, C } from "../http.ts";
import { body, fail, limit } from "../http.ts";
import type { Role } from "../db/schema.ts";
import { agents, boards, decisions, memories } from "../db/schema.ts";
type Board = typeof boards.$inferSelect;
import { can } from "../access.ts";
import { membership } from "./workspaces.ts";
import { isUuid, log as boardLog, visibleBoards } from "./boards.ts";
import { names } from "../decisions.ts";
import type { Memory, MemoryAction } from "../memory.ts";
import { TYPE_LABEL, insertMemory, memoryIn, memoryOpen, memoryPatch, recordMemory, syncMemory } from "../memory.ts";
import { memoryProposalView, sweepProposals } from "../proposals.ts";

const notFound = (): never => fail(404, "not_found", "That memory entry isn't there.");
const forbid = (): never => fail(403, "forbidden", "Only the workspace owner or an admin can change agent memory here.");
type M = Awaited<ReturnType<typeof membership>>;

// the boards this person can see (archived too: their entries still exist), by id
async function seen(c: C, m: M) {
  const db = c.get("deps").db, v = { userId: m.user.id, role: m.role };
  const bs = [...(await visibleBoards(db, m.workspaceId, v)), ...(await visibleBoards(db, m.workspaceId, v, true))];
  return new Map(bs.map((b) => [b.id, b]));
}
// the scope board, if this person can see it; 404 otherwise (never reveal it exists)
const scopeBoard = (bs: Map<string, Board>, id: string | null | undefined) => (id && bs.get(id)) || notFound();

// the agents this person owns here: an entry from one of them is "their own agent's" for editMemory on board entries
async function ownAgents(c: C, m: M) {
  const rows = await c.get("deps").db.select({ id: agents.id }).from(agents).where(and(eq(agents.workspaceId, m.workspaceId), eq(agents.ownerId, m.user.id)));
  return new Set(rows.map((r) => r.id));
}
const mayEdit = (role: Role, e: Pick<Memory, "scope" | "authorType" | "authorId">, own: Set<string>) =>
  can(role, "editMemory", { memoryScope: e.scope, isOwnAgent: e.authorType === "agent" && !!e.authorId && own.has(e.authorId) });

async function entryFor(c: C, m: M, id: string) {
  if (!isUuid(id)) return notFound();
  const [e] = await c.get("deps").db.select().from(memories).where(and(eq(memories.id, id), eq(memories.workspaceId, m.workspaceId)));
  if (!e) return notFound();
  const bs = await seen(c, m);
  const board = e.scope === "board" ? scopeBoard(bs, e.boardId) : null;
  return { e, board, bs };
}

export const memoryRoutes = new Hono<AppEnv>()
  // ?board=<id>: only that board's entries; otherwise the workspace's and those of every board the person sees
  .get("/workspaces/:id/memory", async (c) => {
    const m = await membership(c, c.req.param("id")), d = c.get("deps"), db = d.db;
    const bs = await seen(c, m), q = c.req.query("board");
    if (q) scopeBoard(bs, q);
    const ids = q ? [q] : [...bs.keys()];
    const rows = await db.select().from(memories).where(and(eq(memories.workspaceId, m.workspaceId),
      or(q ? undefined : eq(memories.scope, "workspace"), ids.length ? and(eq(memories.scope, "board"), inArray(memories.boardId, ids)) : undefined))).orderBy(desc(memories.createdAt)).limit(1000);
    const own = await ownAgents(c, m);
    const nm = await names(db, m.workspaceId, rows.flatMap((r) => [{ type: r.authorType, id: r.authorId }, { type: "user", id: r.addedById }]));
    // pending proposals this person can add or decline (the Memory tab lists them for owners and admins)
    await sweepProposals(d, d.now(), { workspaceId: m.workspaceId });
    const open = await db.select().from(decisions).where(memoryOpen(m.workspaceId)).orderBy(desc(decisions.createdAt)).limit(100);
    const pending = [];
    for (const dec of open) {
      const v = await memoryProposalView(db, dec, { userId: m.user.id, role: m.role });
      if ((v.canAdd || v.canDecline) && (!q || v.board?.id === q)) pending.push(v);
    }
    const who = (type: string, id: string | null) => (id ? nm.get(`${type}:${id}`) : undefined);
    return c.json({
      canAdd: can(m.role, "editMemory", { memoryScope: "workspace" }),
      memories: rows.map((r) => {
        const b = r.boardId ? bs.get(r.boardId) : undefined, au = who(r.authorType, r.authorId), by = who("user", r.addedById);
        return {
          id: r.id, scope: r.scope, board: b ? { id: b.id, name: b.name, prefix: b.prefix } : null, title: r.title, type: r.type, typeLabel: TYPE_LABEL[r.type], why: r.why, on: r.on,
          author: { type: r.authorType, id: r.authorId, name: au?.name ?? (r.authorType === "agent" ? "An agent" : "Someone") }, addedBy: by ? { id: r.addedById, name: by.name } : null,
          proposalId: r.proposalId, createdAt: r.createdAt.toISOString(), updatedAt: r.updatedAt.toISOString(), canEdit: mayEdit(m.role, r, own),
        };
      }),
      pending,
    });
  })

  // Add an entry (owners and admins; a person adds as themselves)
  .post("/workspaces/:id/memory", async (c) => {
    const m = await membership(c, c.req.param("id")), d = c.get("deps");
    await limit(c, `memory:${m.user.id}`, 120, 3600e3);
    const v = await body(c, memoryIn);
    if (!can(m.role, "editMemory", { memoryScope: v.scope })) forbid();
    const board = v.scope === "board" ? scopeBoard(await seen(c, m), v.boardId) : null;
    if (v.scope === "workspace" && v.boardId) return fail(400, "invalid", "A workspace entry has no board.", "boardId");
    const now = d.now();
    const e = await d.db.transaction((tx) => insertMemory(tx, m.workspaceId, { title: v.title, type: v.type, why: v.why ?? "", scope: v.scope, boardId: board?.id ?? null }, board, m.user, { type: "user", id: m.user.id }, null, now));
    return c.json({ memory: { id: e.id, scope: e.scope, boardId: e.boardId, title: e.title, type: e.type, why: e.why, on: e.on } }, 201);
  })

  // Edit, turn on or off, or move between the workspace and a board: editMemory on the entry, and on its new scope
  .patch("/workspaces/:id/memory/:mid", async (c) => {
    const m = await membership(c, c.req.param("id")), d = c.get("deps");
    await limit(c, `memory:${m.user.id}`, 120, 3600e3);
    const { e, board, bs } = await entryFor(c, m, c.req.param("mid"));
    const v = await body(c, memoryPatch);
    const own = await ownAgents(c, m);
    if (!mayEdit(m.role, e, own)) forbid();
    const scope = v.scope ?? e.scope;
    const boardId = scope === "workspace" ? null : v.boardId !== undefined ? v.boardId : e.boardId;
    if (scope === "workspace" && v.boardId) return fail(400, "invalid", "A workspace entry has no board.", "boardId");
    const nextBoard = scope === "board" ? scopeBoard(bs, boardId) : null;
    if ((scope !== e.scope || boardId !== e.boardId) && !mayEdit(m.role, { ...e, scope }, own)) forbid();
    const next = { title: v.title ?? e.title, type: v.type ?? e.type, why: v.why ?? e.why, scope, boardId: nextBoard?.id ?? null };
    const edited = next.title !== e.title || next.type !== e.type || next.why !== e.why || next.scope !== e.scope || next.boardId !== e.boardId;
    const toggled = v.on !== undefined && v.on !== e.on;
    if (!edited && !toggled) return c.json({ memory: e });
    const now = d.now();
    const out = await d.db.transaction(async (tx) => {
      const [u] = await tx.update(memories).set({ ...next, on: v.on ?? e.on, updatedById: m.user.id, updatedAt: now }).where(and(eq(memories.id, e.id), eq(memories.workspaceId, m.workspaceId))).returning();
      if (!u) return notFound();
      const acts: MemoryAction[] = [...(edited ? ["memory.edited" as const] : []), ...(toggled ? [v.on ? "memory.turned_on" as const : "memory.turned_off" as const] : [])];
      for (const act of acts) await recordMemory(tx, u, nextBoard ?? board, m.user, act, now);
      await syncMemory(tx, u, e, u, m.user, now);
      // moved off a board: that board's history says so too
      if (board && nextBoard?.id !== board.id && edited) await boardLog(tx, { board, user: m.user }, "memory_moved", { title: u.title, memoryId: u.id }, null, now);
      return u;
    });
    return c.json({ memory: out });
  })

  .delete("/workspaces/:id/memory/:mid", async (c) => {
    const m = await membership(c, c.req.param("id")), d = c.get("deps");
    await limit(c, `memory:${m.user.id}`, 120, 3600e3);
    const { e, board } = await entryFor(c, m, c.req.param("mid"));
    if (!mayEdit(m.role, e, await ownAgents(c, m))) forbid();
    const now = d.now();
    await d.db.transaction(async (tx) => {
      await tx.delete(memories).where(and(eq(memories.id, e.id), eq(memories.workspaceId, m.workspaceId)));
      await recordMemory(tx, e, board, m.user, "memory.deleted", now);
      await syncMemory(tx, e, e, null, m.user, now);
    });
    return c.json({ ok: true });
  });

