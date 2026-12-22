// SPDX-License-Identifier: FSL-1.1-MIT
// Undo for removing a person or an agent (SPEC §7 Undo toast, §14 "Every destructive action can be undone within 7 s").
// Deleted board labels use the same table (kind "label"); routes/boards.ts deletes and restores them.
// Access ends at once: the membership goes, agent tokens are revoked and sign-ins deleted, open questions from the agents
// are withdrawn. Agents are only marked removed_at, and a removals row keeps what undo needs for UNDO_MS. When the window
// has passed the job runner deletes the agents for good and only then sends the emails, so an undone removal emails
// nobody except the agent's owner, who is told to make a new token (tokens never come back).
// The same window covers the smaller undoable actions (SPEC §14 "Every destructive action can be undone within 7 s"):
// taking someone off a board, revoking an invite, withdrawing a decision, removing an agent's picture and deleting a
// webhook endpoint. Each route does the action and calls recordUndo; undo checks the same permission as the action.
// Nothing about them is emailed; the picture file and the webhook row go for good only when the window has passed.
import { jobEvent } from "./job-events.ts";
import { and, eq, inArray, isNotNull, isNull, lte, ne, notInArray } from "drizzle-orm";
import type { DB } from "./db/index.ts";
import type { Deps } from "./http.ts";
import { fail } from "./http.ts";
import type { RemovalData, Role } from "./db/schema.ts";
import { activityEvents, agentSessions, agentTokens, agents, boardMembers, boards, cards, checklistItems, decisions, invitations, notifications, oauthTokens, removals, sessionCards, users, webhookDeliveries, webhooks, workspaceMembers, workspaces } from "./db/schema.ts";
import { can, canSee } from "./access.ts";
import { decisionKeys, logDecision, sendWake, wakeDecision } from "./decisions.ts";
import { publish } from "./events.ts";
import { emit } from "./live.ts";
import { agentRemovedEmail, agentRestoredEmail, removedFromWorkspaceEmail } from "./email/account.ts";
import type { Email } from "./email/index.ts";
import { sendQuiet } from "./email/send.ts";
import { queueFiles, removeQueued } from "./storage-deletions.ts";

export const UNDO_MS = 10e3; // the toast offers Undo for 7 s; the server keeps a little slack for slow networks
type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
const agentsOf = (data: RemovalData): string[] => (data.kind === "member" || data.kind === "agent" ? data.agents : []);
type D = Pick<Deps, "db" | "mailer" | "env" | "now" | "hub">;
export interface Undo { id: string; until: string }

// tokens revoked, sign-ins deleted, open questions withdrawn, hidden everywhere (removed_at). v1.3.0: their card holds
// are released, their open sessions end, and their callback webhooks are turned off (undo doesn't turn them back on)
async function hideAgents(tx: Tx, workspaceId: string, ids: string[], now: Date) {
  if (!ids.length) return;
  await tx.delete(sessionCards).where(and(eq(sessionCards.workspaceId, workspaceId), inArray(sessionCards.agentId, ids)));
  await tx.update(agentSessions).set({ endedAt: now }).where(and(eq(agentSessions.workspaceId, workspaceId), inArray(agentSessions.agentId, ids), isNull(agentSessions.endedAt)));
  await tx.update(webhooks).set({ active: false, disabledAt: now, disabledReason: "The agent was removed.", updatedAt: now }).where(and(eq(webhooks.workspaceId, workspaceId), inArray(webhooks.agentId, ids), eq(webhooks.active, true)));
  await tx.update(agentTokens).set({ revokedAt: now }).where(and(eq(agentTokens.workspaceId, workspaceId), inArray(agentTokens.agentId, ids), isNull(agentTokens.revokedAt)));
  await tx.delete(oauthTokens).where(and(eq(oauthTokens.workspaceId, workspaceId), inArray(oauthTokens.agentId, ids)));
  await tx.update(decisions).set({ status: "withdrawn", updatedAt: now }).where(and(eq(decisions.workspaceId, workspaceId), eq(decisions.fromType, "agent"), inArray(decisions.fromId, ids), eq(decisions.status, "open")));
  await tx.update(agents).set({ removedAt: now, updatedAt: now }).where(and(eq(agents.workspaceId, workspaceId), inArray(agents.id, ids)));
}

export async function recordUndo(tx: DB | Tx, workspaceId: string, subjectId: string, by: { id: string; name: string }, data: RemovalData, now: Date): Promise<Undo> {
  const until = new Date(now.getTime() + UNDO_MS);
  const [r] = await tx.insert(removals).values({ workspaceId, subjectId, removedBy: by.id, byName: by.name, data, undoUntil: until, createdAt: now }).returning({ id: removals.id });
  await jobEvent(tx, "removal.scheduled", { id: r!.id, ws: workspaceId, at: until.toISOString() });
  return { id: r!.id, until: until.toISOString() };
}

export async function removeAgent(d: D, a: { id: string; workspaceId: string }, by: { id: string; name: string }): Promise<Undo> {
  const now = d.now();
  return d.db.transaction(async (tx) => {
    await hideAgents(tx, a.workspaceId, [a.id], now);
    return recordUndo(tx, a.workspaceId, a.id, by, { kind: "agent", agents: [a.id] }, now);
  });
}

// someone else removes a person: their board places, cards and open questions to them, and their agents, are kept for undo
export async function removeMember(d: D, workspaceId: string, target: { userId: string; role: Role; title: string | null; createdAt: Date }, by: { id: string; name: string }): Promise<Undo> {
  const now = d.now(), heir = by.id;
  return d.db.transaction(async (tx) => {
    const inWs = tx.select({ id: boards.id }).from(boards).where(eq(boards.workspaceId, workspaceId));
    const bm = await tx.delete(boardMembers).where(and(eq(boardMembers.userId, target.userId), inArray(boardMembers.boardId, inWs))).returning({ b: boardMembers.boardId });
    await tx.delete(workspaceMembers).where(and(eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.userId, target.userId)));
    // §3.1: the cards they own go to the person removing them; open decisions waiting on them go to the workspace owner
    const [own] = await tx.select({ u: workspaceMembers.userId }).from(workspaceMembers).where(and(eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.role, "owner")));
    const decisionHeir = own?.u ?? heir;
    const ds = await tx.update(decisions).set({ toId: decisionHeir, updatedAt: now }).where(and(eq(decisions.workspaceId, workspaceId), eq(decisions.toId, target.userId), eq(decisions.status, "open"), notInArray(decisions.kind, ["board", "memory"]))).returning({ id: decisions.id });
    const ks = await tx.update(cards).set({ ownerId: heir, updatedAt: now }).where(and(eq(cards.workspaceId, workspaceId), eq(cards.ownerId, target.userId))).returning({ id: cards.id });
    const ags = await tx.select({ id: agents.id }).from(agents).where(and(eq(agents.workspaceId, workspaceId), eq(agents.ownerId, target.userId), isNull(agents.removedAt)));
    await hideAgents(tx, workspaceId, ags.map((a) => a.id), now);
    return recordUndo(tx, workspaceId, target.userId, by, {
      kind: "member", role: target.role, title: target.title, joinedAt: target.createdAt.toISOString(), heir, decisionHeir,
      boards: bm.map((r) => r.b), cards: ks.map((r) => r.id), decisions: ds.map((r) => r.id), agents: ags.map((a) => a.id),
    }, now);
  });
}

// Undo: only the person who removed, while still in the workspace, inside the window. Agents come back paused and
// without a working token or sign-in; their owner is emailed to make a new one (unless they undid it themselves).
export async function undoRemoval(d: D, id: string, user: { id: string; name: string }, inWorkspace: (ws: string) => Promise<{ role: Role }>) {
  const now = d.now();
  const [r] = await d.db.select().from(removals).where(eq(removals.id, id));
  // a deleted label comes back through POST /labels/:id/restore, which checks the board
  if (!r || r.removedBy !== user.id || r.data.kind === "label") return fail(404, "not_found", "Nothing to undo.");
  const { role } = await inWorkspace(r.workspaceId);
  const out = await d.db.transaction(async (tx) => {
    // claim it: a second undo, or the job finishing the removal, finds nothing
    const [x] = await tx.delete(removals).where(and(eq(removals.id, id), eq(removals.removedBy, user.id))).returning();
    if (!x || x.undoUntil.getTime() <= now.getTime()) return fail(410, "gone", "It's too late to undo that.");
    await jobEvent(tx, "removal.undone", { id: x.id, ws: x.workspaceId });
    const data = x.data;
    if (data.kind === "label") return fail(404, "not_found", "Nothing to undo.");
    if (data.kind === "member") {
      const [u] = await tx.select({ deletedAt: users.deletedAt }).from(users).where(eq(users.id, x.subjectId));
      if (!u || u.deletedAt) return fail(409, "gone", "That person deleted their account, so they can't be put back.");
      // they may have been invited back meanwhile: their new place wins
      await tx.insert(workspaceMembers).values({ workspaceId: x.workspaceId, userId: x.subjectId, role: data.role, title: data.title, createdAt: new Date(data.joinedAt) }).onConflictDoNothing();
      const still = data.boards.length ? await tx.select({ id: boards.id }).from(boards).where(and(eq(boards.workspaceId, x.workspaceId), inArray(boards.id, data.boards))) : [];
      if (still.length) await tx.insert(boardMembers).values(still.map((b) => ({ boardId: b.id, userId: x.subjectId }))).onConflictDoNothing();
      // only what still sits with the person who took it over
      if (data.heir && data.cards.length) await tx.update(cards).set({ ownerId: x.subjectId, updatedAt: now }).where(and(eq(cards.workspaceId, x.workspaceId), inArray(cards.id, data.cards), eq(cards.ownerId, data.heir)));
      const dh = data.decisionHeir ?? data.heir;
      if (dh && data.decisions.length) await tx.update(decisions).set({ toId: x.subjectId, updatedAt: now }).where(and(eq(decisions.workspaceId, x.workspaceId), inArray(decisions.id, data.decisions), eq(decisions.toId, dh), eq(decisions.status, "open")));
    }
    const woke = data.kind === "member" || data.kind === "agent" ? null : await restoreOther(tx, x, data, user, role, now);
    if (woke) await sendWake(tx, decisionKeys(woke));
    const ags = agentsOf(data);
    const back = ags.length ? await tx.update(agents).set({ removedAt: null, paused: true, status: "pending", updatedAt: now })
      .where(and(eq(agents.workspaceId, x.workspaceId), inArray(agents.id, ags), isNotNull(agents.removedAt))).returning() : [];
    return { removal: x, agents: back, woke };
  });
  if (out.woke) wakeDecision(d, out.woke);
  const [w] = await d.db.select({ name: workspaces.name }).from(workspaces).where(eq(workspaces.id, out.removal.workspaceId));
  const mail: Email[] = [];
  for (const a of out.agents) {
    if (a.ownerId === user.id) continue;
    const [o] = await d.db.select({ email: users.email }).from(users).where(and(eq(users.id, a.ownerId), isNull(users.deletedAt)));
    if (o && w) mail.push(agentRestoredEmail(d.env.appUrl, o.email, { agent: a.name, workspace: w.name, by: user.name, auth: a.auth }));
  }
  await sendQuiet(d.mailer, mail);
  return { workspaceId: out.removal.workspaceId, kind: out.removal.data.kind, subjectId: out.removal.subjectId, agents: out.agents.map((a) => ({ id: a.id, name: a.name, auth: a.auth, mine: a.ownerId === user.id })) };
}

type Removal = typeof removals.$inferSelect;
type Other = Exclude<RemovalData, { kind: "member" } | { kind: "agent" }>;
const notFound = (): never => fail(404, "not_found", "Nothing to undo.");
const forbid = (): never => fail(403, "forbidden", "You don't have permission to do that.");

// put back one of the smaller actions, with the same permission the action needed (the caller is still a member, with
// this role). Throwing rolls back the claim, so the removal stays for the job.
async function restoreOther(tx: Tx, x: Removal, data: Other, user: { id: string }, role: Role, now: Date) {
  const ws = x.workspaceId, sid = x.subjectId;
  const boardSeen = async (boardId: string) => {
    const [b] = await tx.select({ id: boards.id, visibility: boards.visibility }).from(boards).where(and(eq(boards.id, boardId), eq(boards.workspaceId, ws), isNull(boards.deletedAt)));
    if (!b) return null;
    const mem = (await tx.select({ u: boardMembers.userId }).from(boardMembers).where(eq(boardMembers.boardId, b.id))).map((m) => m.u);
    return canSee({ visibility: b.visibility, memberIds: mem }, { userId: user.id, role }) ? b : null;
  };
  switch (data.kind) {
    // Share board › Remove (anyone who can share and sees the board) or Leave (yourself)
    case "board_member": {
      if (sid !== user.id) {
        if (!can(role, "shareBoard")) forbid();
        if (!(await boardSeen(data.boardId))) return fail(409, "gone", "That board was deleted or you can't see it any more.");
        const [wm] = await tx.select({ u: workspaceMembers.userId }).from(workspaceMembers).where(and(eq(workspaceMembers.workspaceId, ws), eq(workspaceMembers.userId, sid)));
        if (!wm) return fail(409, "gone", "They're no longer in this workspace.");
      } else {
        const [b] = await tx.select({ id: boards.id }).from(boards).where(and(eq(boards.id, data.boardId), eq(boards.workspaceId, ws), isNull(boards.deletedAt)));
        if (!b) return fail(409, "gone", "That board was deleted.");
      }
      const put = await tx.insert(boardMembers).values({ boardId: data.boardId, userId: sid }).onConflictDoNothing().returning();
      if (put.length) await tx.insert(activityEvents).values({ workspaceId: ws, boardId: data.boardId, cardId: null, actorType: "user", actorId: user.id, type: "member_added", payload: { userId: sid, undo: true }, createdAt: now });
      return null;
    }
    // Revoke: the owner and admins for the roles they may invite, or whoever sent it; the old link works again
    case "invite": {
      const [inv] = await tx.select().from(invitations).where(and(eq(invitations.id, sid), eq(invitations.workspaceId, ws)));
      if (!inv) return notFound();
      if (!(can(role, "inviteMembers", { newRole: inv.role }) || (role !== "guest" && inv.invitedBy === user.id))) forbid();
      if (inv.acceptedAt || !inv.revokedAt) return fail(409, "gone", "That invite changed since, so it can't be put back.");
      if (inv.expiresAt <= now) return fail(409, "gone", "That invite has expired. Send a new one.");
      const [newer] = await tx.select({ id: invitations.id }).from(invitations).where(and(eq(invitations.workspaceId, ws), eq(invitations.email, inv.email), ne(invitations.id, inv.id), isNull(invitations.acceptedAt), isNull(invitations.revokedAt)));
      if (newer) return fail(409, "gone", `A newer invite to ${inv.email} was sent since.`);
      await tx.update(invitations).set({ revokedAt: null }).where(eq(invitations.id, inv.id));
      return null;
    }
    // Withdraw question: on a board you can see, the asker (or the asking agent's owner), or an owner or admin
    case "decision_withdrawn": {
      const [dec] = await tx.select().from(decisions).where(and(eq(decisions.id, sid), eq(decisions.workspaceId, ws)));
      if (!dec || !dec.boardId || !(await boardSeen(dec.boardId))) return notFound();
      if (dec.cardId) {
        const [k] = await tx.select({ deletedAt: cards.deletedAt }).from(cards).where(and(eq(cards.id, dec.cardId), eq(cards.workspaceId, ws)));
        if (!k || k.deletedAt) return notFound();
      }
      const own = dec.fromType === "agent" ? (await tx.select({ o: agents.ownerId }).from(agents).where(and(eq(agents.id, dec.fromId!), eq(agents.workspaceId, ws))))[0]?.o === user.id : dec.fromId === user.id;
      if (!own && role !== "owner" && role !== "admin") forbid();
      // the asking agent may have reopened or closed it meanwhile: then its change wins
      const [back] = await tx.update(decisions).set({ status: "open", lastActivityAt: now, updatedAt: now }).where(and(eq(decisions.id, dec.id), eq(decisions.workspaceId, ws), eq(decisions.status, "withdrawn"))).returning();
      if (!back) return fail(409, "gone", "That question changed since, so it can't be put back.");
      if (data.items.length) await tx.update(checklistItems).set({ blockedByDecisionId: dec.id, updatedAt: now }).where(and(eq(checklistItems.workspaceId, ws), inArray(checklistItems.id, data.items), isNull(checklistItems.blockedByDecisionId)));
      if (data.notifications.length) await tx.update(notifications).set({ readAt: null }).where(and(eq(notifications.workspaceId, ws), inArray(notifications.id, data.notifications)));
      await logDecision(tx, dec, { type: "user", id: user.id }, "decision_reopened", { undo: true }, now);
      return back;
    }
    // Remove picture: the agent's owner or an admin; a picture uploaded since wins
    case "agent_picture": {
      const [ag] = await tx.select().from(agents).where(and(eq(agents.id, sid), eq(agents.workspaceId, ws), isNull(agents.removedAt)));
      if (!ag) return fail(409, "gone", "That agent was removed.");
      if (!can(role, "manageAgent", { isOwnAgent: ag.ownerId === user.id })) forbid();
      if (ag.pictureKey) return fail(409, "gone", "A new picture was added since.");
      await tx.update(agents).set({ pictureKey: data.key, updatedAt: now }).where(and(eq(agents.id, ag.id), eq(agents.workspaceId, ws)));
      return null;
    }
    // a board moved to another workspace: undone through POST /boards/:id/move/undo (src/server/routes/board-move.ts)
    case "board_move": return notFound();
    // 1.23.0 (SPEC §11n item 8) Release on a card: the card's owner, or a workspace owner or admin, on a board they can
    // see. The hold comes back only while its session is still open and no other session has taken the card since.
    case "card_hold": {
      const [k] = await tx.select({ id: cards.id, boardId: cards.boardId, ownerId: cards.ownerId, deletedAt: cards.deletedAt }).from(cards).where(and(eq(cards.id, sid), eq(cards.workspaceId, ws)));
      if (!k || k.deletedAt || !(await boardSeen(k.boardId))) return notFound();
      if (role !== "owner" && role !== "admin" && k.ownerId !== user.id) forbid();
      const [s] = await tx.select({ endedAt: agentSessions.endedAt }).from(agentSessions).where(and(eq(agentSessions.id, data.sessionId), eq(agentSessions.workspaceId, ws)));
      if (!s || s.endedAt) return fail(409, "gone", "That session has ended, so the card can't go back to it.");
      const put = await tx.insert(sessionCards).values({ cardId: k.id, sessionId: data.sessionId, agentId: data.agentId, workspaceId: ws, note: data.note, since: new Date(data.since) }).onConflictDoNothing().returning();
      if (!put.length) return fail(409, "gone", "Another session took the card since.");
      await tx.insert(activityEvents).values({ workspaceId: ws, boardId: k.boardId, cardId: k.id, actorType: "user", actorId: user.id, type: "hold_restored", payload: { agentId: data.agentId, sessionId: data.sessionId, undo: true }, createdAt: now });
      await emit(tx, { type: "agents", ws, agent: data.agentId });
      await emit(tx, { type: "board", ws, board: k.boardId, card: k.id });
      return null;
    }
    // Delete endpoint: the owner and admins
    case "webhook": {
      if (role !== "owner" && role !== "admin") forbid();
      const [h] = await tx.update(webhooks).set({ active: data.active, updatedAt: now }).where(and(eq(webhooks.id, sid), eq(webhooks.workspaceId, ws))).returning({ id: webhooks.id });
      if (!h) return notFound();
      // the events held while it was deleted go out now
      await tx.update(webhookDeliveries).set({ nextAt: now }).where(and(eq(webhookDeliveries.webhookId, h.id), eq(webhookDeliveries.workspaceId, ws), eq(webhookDeliveries.status, "pending")));
      return null;
    }
  }
}

// the job: removals whose window has passed are finished (claimed with SKIP LOCKED, so any process may sweep)
export async function finishRemovals(d: D & Partial<Pick<Deps, "storage">>, now: Date) {
  const claimed = await d.db.transaction(async (tx) => {
    const due = await tx.select({ id: removals.id }).from(removals).where(lte(removals.undoUntil, now)).limit(50).for("update", { skipLocked: true });
    if (!due.length) return { files: [] as string[], list: [] };
    const rs = await tx.delete(removals).where(inArray(removals.id, due.map((r) => r.id))).returning();
    const ids = rs.flatMap((r) => agentsOf(r.data));
    const gone = ids.length ? await tx.delete(agents).where(and(inArray(agents.id, ids), isNotNull(agents.removedAt))).returning() : [];
    // deleted webhook endpoints go now (their deliveries with them)
    for (const r of rs) if (r.data.kind === "webhook") await tx.delete(webhooks).where(and(eq(webhooks.id, r.subjectId), eq(webhooks.workspaceId, r.workspaceId)));
    // a withdraw nobody undid: the asking agent's waits pick it up now
    // 1.10.0: and the asking agent gets decision.withdrawn (push, callback, read_messages decision_updates)
    for (const r of rs.filter((x) => x.data.kind === "decision_withdrawn")) {
      const [dec] = await tx.select({ id: decisions.id, workspaceId: decisions.workspaceId, fromType: decisions.fromType, fromId: decisions.fromId }).from(decisions).where(and(eq(decisions.id, r.subjectId), eq(decisions.workspaceId, r.workspaceId)));
      if (!dec) continue;
      await publish(tx, { type: "decision.withdrawn", ws: dec.workspaceId, actor: { type: "user", id: r.removedBy }, decisionId: dec.id, now });
      await sendWake(tx, decisionKeys(dec));
    }
    // files of deleted agents and removed pictures: queued with the rows, removed below (a picture in use again stays)
    const files = await queueFiles(tx, [...gone.map((a) => a.pictureKey), ...rs.map((r) => r.data.kind === "agent_picture" ? r.data.key : null)], now);
    return { files, list: rs.map((r) => ({ r, gone: gone.filter((a) => agentsOf(r.data).includes(a.id)) })) };
  });
  await removeQueued(d.db, d.storage, now, claimed.files);
  for (const { r, gone } of claimed.list) {
    if (r.data.kind === "label") continue; // a deleted label is already gone; nobody is emailed
    if (r.data.kind !== "member" && r.data.kind !== "agent") continue; // nothing to email
    const [w] = await d.db.select({ name: workspaces.name }).from(workspaces).where(eq(workspaces.id, r.workspaceId));
    if (!w) continue;
    const mail: Email[] = [];
    if (r.data.kind === "member") {
      const [who] = await d.db.select({ email: users.email }).from(users).where(and(eq(users.id, r.subjectId), isNull(users.deletedAt)));
      // invited back meanwhile: they are in again, so "you were removed" would be wrong
      const [back] = await d.db.select({ u: workspaceMembers.userId }).from(workspaceMembers).where(and(eq(workspaceMembers.workspaceId, r.workspaceId), eq(workspaceMembers.userId, r.subjectId)));
      if (who && !back) {
        mail.push(removedFromWorkspaceEmail(d.env.appUrl, who.email, { by: r.byName, workspace: w.name, at: r.createdAt }));
        for (const a of gone) mail.push(agentRemovedEmail(d.env.appUrl, who.email, { agent: a.name, workspace: w.name, by: r.byName, why: "removed" }));
      }
    } else {
      for (const a of gone) {
        if (a.ownerId === r.removedBy) continue; // you removed your own agent: nothing to tell you
        const [o] = await d.db.select({ email: users.email }).from(users).innerJoin(workspaceMembers, and(eq(workspaceMembers.userId, users.id), eq(workspaceMembers.workspaceId, r.workspaceId))).where(eq(users.id, a.ownerId));
        if (o) mail.push(agentRemovedEmail(d.env.appUrl, o.email, { agent: a.name, workspace: w.name, by: r.byName }));
      }
    }
    await sendQuiet(d.mailer, mail);
  }
  return { removals: claimed.list.length };
}
