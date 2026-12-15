// SPDX-License-Identifier: FSL-1.1-MIT
// Board proposals for people (SPEC §11d item 30): only the agent's owner sees and answers one, in their chat with
// that agent. Create board (as proposed), Edit first (the same call with the edited fields) and Decline (an
// optional one-line reason, returned to the agent as `note`). Anyone else gets 404, admins included.
// v1.3.0: memory proposals use the same routes plus /add-memory. Those with editMemory for the scope add them
// (owners and admins; the agent's owner for board entries on boards they see); the agent's owner may always decline.
// Anyone else gets 404.
import { Hono } from "hono";
import { z } from "zod";
import { and, eq, isNull } from "drizzle-orm";
import type { AppEnv, C } from "../http.ts";
import { body, fail, limit, requireUser } from "../http.ts";
import { agents, asBoardProposal, boards, decisions, workspaceMembers, workspaces } from "../db/schema.ts";
import { REPO_FORMAT, isRepoConflict, isUuid, repoHolder, repoTakenMessage } from "./boards.ts";
import { AgentError, normRepo } from "../agents/core.ts";
import { createFromProposal, markLimit, memoryProposalRights, memoryProposalView, proposalView, settle, sweepProposals } from "../proposals.ts";
import { addFromProposal, memoryPatch } from "../memory.ts";
import { boardAccess } from "../decisions.ts";
import { can, canSee } from "../access.ts";
import { boardLimitMessage, overFreeLimit } from "../plan.ts";
import { decisionKeys, wake } from "../decisions.ts";
import { MAX_LISTS } from "../../shared/boards.ts";

const notFound = (): never => fail(404, "not_found", "That proposal isn't there.");

// the proposal, only for the person it waits on, who must still own the agent and be in the workspace
async function proposalFor(c: C, id: string) {
  const u = requireUser(c), d = c.get("deps");
  if (!isUuid(id)) return notFound();
  await sweepProposals(d, d.now(), { id });
  const [dec] = await d.db.select().from(decisions).where(and(eq(decisions.id, id), eq(decisions.kind, "board")));
  if (!dec || dec.toId !== u.id || !dec.fromId) return notFound();
  const [m] = await d.db.select({ role: workspaceMembers.role }).from(workspaceMembers).where(and(eq(workspaceMembers.workspaceId, dec.workspaceId), eq(workspaceMembers.userId, u.id)));
  const [a] = await d.db.select().from(agents).where(and(eq(agents.id, dec.fromId), eq(agents.workspaceId, dec.workspaceId), isNull(agents.removedAt)));
  if (!m || !a || a.ownerId !== u.id) return notFound();
  const [w] = await d.db.select({ name: workspaces.name }).from(workspaces).where(eq(workspaces.id, dec.workspaceId));
  return { dec, user: u, role: m.role, agent: a, workspace: w?.name ?? "this workspace" };
}
type P = Awaited<ReturnType<typeof proposalFor>>;

// the decision's kind, so one address serves board and memory proposals
async function kindOf(c: C, id: string) {
  if (!isUuid(id)) return notFound();
  const [dec] = await c.get("deps").db.select({ kind: decisions.kind }).from(decisions).where(eq(decisions.id, id));
  return dec?.kind ?? notFound();
}
// a memory proposal, for a member who may add or decline it; 404 for anyone else
async function memoryFor(c: C, id: string) {
  const u = requireUser(c), d = c.get("deps");
  if (!isUuid(id)) return notFound();
  await sweepProposals(d, d.now(), { id });
  const [dec] = await d.db.select().from(decisions).where(and(eq(decisions.id, id), eq(decisions.kind, "memory")));
  if (!dec || !dec.fromId) return notFound();
  const [m] = await d.db.select({ role: workspaceMembers.role }).from(workspaceMembers).where(and(eq(workspaceMembers.workspaceId, dec.workspaceId), eq(workspaceMembers.userId, u.id)));
  if (!m) return notFound();
  const viewer = { userId: u.id, role: m.role };
  const rights = await memoryProposalRights(d.db, dec, viewer);
  if (!rights.canAdd && !rights.canDecline) return notFound();
  return { dec, user: u, viewer, rights };
}
function memoryStillOpen(s: string) {
  if (s === "closed") fail(409, "closed", "This proposal closed: its board is gone or the agent changed hands.");
  if (s === "expired") fail(409, "expired", "No answer in 7 days, so it expired. The agent was told and can propose again.");
  if (s !== "open") fail(409, "not_open", "This proposal was already answered.");
}
function stillOpen(p: P) {
  const s = p.dec.status;
  if (s === "closed") fail(409, "closed", `You can’t create boards in ${p.workspace} any more, so ${p.agent.name} was told no.`);
  if (s === "expired") fail(409, "expired", `No answer in 7 days, so it expired. ${p.agent.name} was told and can propose again.`);
  if (s !== "open") fail(409, "not_open", "This proposal was already answered.");
}

const prefix = z.string().trim().toUpperCase().regex(/^[A-Z0-9]{1,5}$/, "Use 1 to 5 letters or digits.");
const createIn = z.object({
  name: z.string().trim().min(1, "Name the board.").max(60).optional(), prefix: prefix.optional(),
  lists: z.array(z.string().trim().max(40)).max(MAX_LISTS).optional(), visibility: z.enum(["workspace", "private"]).optional(),
  repo: z.string().max(300).nullable().optional(),
});

export const proposalRoutes = new Hono<AppEnv>()
  .get("/proposals/:id", async (c) => {
    if ((await kindOf(c, c.req.param("id"))) === "memory") { const p = await memoryFor(c, c.req.param("id")); return c.json({ proposal: await memoryProposalView(c.get("deps").db, p.dec, p.viewer) }); }
    const p = await proposalFor(c, c.req.param("id")); return c.json({ proposal: proposalView(p.dec) });
  })

  // Add to memory, as proposed or after Edit first (the edited fields): needs editMemory for the (new) scope
  .post("/proposals/:id/add-memory", async (c) => {
    const p = await memoryFor(c, c.req.param("id"));
    await limit(c, `memory:${p.user.id}`, 120, 3600e3);
    const v = await body(c, memoryPatch.omit({ on: true }));
    memoryStillOpen(p.dec.status);
    if (!p.rights.canAdd) fail(403, "forbidden", "An owner or admin adds this.");
    const d = c.get("deps"), dec = p.dec, o = dec.proposal && "scope" in dec.proposal ? dec.proposal : null;
    if (!o) return notFound();
    const scope = v.scope ?? o.scope, boardId = scope === "workspace" ? null : v.boardId !== undefined ? v.boardId : o.boardId;
    if (scope === "workspace" && v.boardId) return fail(400, "invalid", "A workspace entry has no board.", "boardId");
    let board: typeof boards.$inferSelect | null = null;
    if (scope === "board") {
      const [b] = boardId ? await d.db.select().from(boards).where(and(eq(boards.id, boardId), eq(boards.workspaceId, dec.workspaceId), isNull(boards.deletedAt))) : [];
      if (!b || !canSee(await boardAccess(d.db, b), p.viewer)) return fail(404, "not_found", "That board isn't there.", "boardId");
      board = b;
    }
    if (!can(p.viewer.role, "editMemory", { memoryScope: scope, isOwnAgent: p.rights.own })) fail(403, "forbidden", "An owner or admin adds this.");
    const f = { title: v.title ?? o.title, type: v.type ?? o.type, why: v.why ?? o.why, scope, boardId: board?.id ?? null };
    const edited = f.title !== o.title || f.type !== o.type || f.why !== o.why || f.scope !== o.scope || f.boardId !== o.boardId;
    const now = d.now();
    const e = await d.db.transaction((tx) => addFromProposal(tx, dec, f, board, p.user, edited, now)).catch((err: unknown) => (err instanceof AgentError && err.status === 409 ? fail(409, "not_open", "This proposal was already answered.") : Promise.reject(err)));
    wake(d, decisionKeys(dec));
    const [fresh] = await d.db.select().from(decisions).where(eq(decisions.id, dec.id));
    return c.json({ memory: { id: e.id, scope: e.scope, boardId: e.boardId, title: e.title, type: e.type, why: e.why, on: e.on }, proposal: await memoryProposalView(d.db, fresh!, p.viewer) }, 201);
  })

  // Create board, as proposed or after Edit first: the person is the creator; the Free plan limit is checked now
  .post("/proposals/:id/create", async (c) => {
    const p = await proposalFor(c, c.req.param("id"));
    await limit(c, `board:${p.user.id}`, 60, 3600e3);
    const v = await body(c, createIn);
    stillOpen(p);
    const d = c.get("deps"), dec = p.dec, o = asBoardProposal(dec.proposal) ?? { name: dec.title, prefix: "", lists: [], repo: null, reason: null };
    if (await overFreeLimit(d, dec.workspaceId)) {
      await markLimit(d.db, dec);
      return fail(409, "plan_limit", boardLimitMessage(p.workspace));
    }
    const name = v.name ?? o.name, pfx = v.prefix ?? o.prefix, ls = (v.lists ?? o.lists).map((l) => l.trim()).filter(Boolean), visibility = v.visibility ?? "workspace";
    if (!ls.length) return fail(400, "invalid", "Keep at least one list.", "lists");
    let repo = o.repo;
    if (v.repo !== undefined) {
      repo = v.repo && v.repo.trim() ? normRepo(v.repo) : null;
      if (v.repo && v.repo.trim() && !repo) return fail(400, "invalid", REPO_FORMAT, "repo");
    }
    if (repo) {
      const o2 = await repoHolder(d.db, dec.workspaceId, repo);
      if (o2) return fail(409, "repo_taken", await repoTakenMessage(d.db, dec.workspaceId, { userId: p.user.id, role: p.role }, o2, repo), "repo");
    }
    const edited = name !== o.name || pfx !== o.prefix || repo !== o.repo || visibility !== "workspace" || JSON.stringify(ls) !== JSON.stringify(o.lists);
    const now = d.now();
    const b = await d.db.transaction(async (tx) => {
      const b = await createFromProposal(tx, dec, p.user, p.agent, { name, prefix: pfx, lists: ls, visibility, repo, edited }, now);
      if (!b) fail(409, "not_open", "This proposal was already answered.");
      return b!;
    }).catch(async (err: unknown) => {
      // another board took the repository between the check and the insert: a clean 409, never a 500
      if (!repo || !isRepoConflict(err)) throw err;
      const o3 = await repoHolder(d.db, dec.workspaceId, repo);
      return fail(409, "repo_taken", o3 ? await repoTakenMessage(d.db, dec.workspaceId, { userId: p.user.id, role: p.role }, o3, repo) : `${repo} is already linked to another board.`, "repo");
    });
    wake(d, decisionKeys(dec));
    const [fresh] = await d.db.select().from(decisions).where(eq(decisions.id, dec.id));
    return c.json({ board: { id: b.id, name: b.name, prefix: b.prefix }, proposal: proposalView(fresh!) }, 201);
  })

  // Decline, with an optional one-line reason for the agent
  .post("/proposals/:id/decline", async (c) => {
    if ((await kindOf(c, c.req.param("id"))) === "memory") {
      const p = await memoryFor(c, c.req.param("id"));
      const v = await body(c, z.object({ note: z.string().max(200).optional() }));
      memoryStillOpen(p.dec.status);
      if (!p.rights.canDecline) return notFound();
      const d = c.get("deps"), now = d.now(), note = (v.note ?? "").replace(/\s+/g, " ").trim().slice(0, 200) || null;
      const ok = await d.db.transaction((tx) => settle(tx, p.dec, { status: "resolved", answer: "declined", by: p.user.id, note }, now));
      if (!ok) return fail(409, "not_open", "This proposal was already answered.");
      wake(d, decisionKeys(p.dec));
      const [fresh] = await d.db.select().from(decisions).where(eq(decisions.id, p.dec.id));
      return c.json({ proposal: await memoryProposalView(d.db, fresh!, p.viewer) });
    }
    const p = await proposalFor(c, c.req.param("id"));
    const v = await body(c, z.object({ note: z.string().max(200).optional() }));
    stillOpen(p);
    const d = c.get("deps"), now = d.now(), note = (v.note ?? "").replace(/\s+/g, " ").trim().slice(0, 200) || null;
    const ok = await d.db.transaction((tx) => settle(tx, p.dec, { status: "resolved", answer: "declined", by: p.user.id, note }, now));
    if (!ok) return fail(409, "not_open", "This proposal was already answered.");
    wake(d, decisionKeys(p.dec));
    const [fresh] = await d.db.select().from(decisions).where(eq(decisions.id, p.dec.id));
    return c.json({ proposal: proposalView(fresh!) });
  });
