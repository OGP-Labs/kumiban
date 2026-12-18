// SPDX-License-Identifier: FSL-1.1-MIT
// Board menu › Move to another workspace. Who may move a board (createBoard in both workspaces: Owner,
// Admin or Member, boards not turned off), what the dialog shows, and the move itself in one transaction:
// - moves with the board: lists, cards with checklists, links, comments and history, attachments, labels, decisions (open and
//   answered) with their threads;
// - stays: agents (taken off its cards; their open questions are withdrawn), people who aren't in the target (they lose
//   access; cards they own and open decisions waiting on them go to the mover), chats with agents, webhooks and Slack.
// Card numbers stay; the prefix stays unless the target has it already, then it takes the next free one (PAY → PAY2) and
// the old prefix is kept in board_prefix_aliases so old ids still find the cards. Undo (7 s) moves it back.
import { and, eq, inArray, isNull, notInArray, or, sql } from "drizzle-orm";
import type { DB } from "./db/index.ts";
import type { Deps } from "./http.ts";
import type { RemovalData, Role } from "./db/schema.ts";
import {
  activityEvents, agentSessions, agents, attachments, memories, sessionCards, boardMembers, boardPrefixAliases, boardMutes, boardStars, boardViews, boards, cardAgents, cardPeople, cards,
  cardLinks, checklistItems, checklists, comments, decisionMessages, decisionReads, decisionViews, decisions, dmMessages, invitations, labels, lists,
  notifications, recentItems, removals, slackChannels, users, workspaceMembers, workspaces,
} from "./db/schema.ts";
import { lockSiblings, place, siblings } from "./positions.ts";
import { updateRows } from "./db/bulk.ts";
import { queueFiles } from "./storage-deletions.ts";
import { canSee } from "./access.ts";
import { emit } from "./live.ts";
import { decisionKeys, logDecision, sendWake, unblockItems } from "./decisions.ts";
import { recordUndo } from "./removals.ts";
import type { Undo } from "./removals.ts";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
type Q = DB | Tx;
type Board = typeof boards.$inferSelect;
export type MoveData = Extract<RemovalData, { kind: "board_move" }>;

// createBoard (SPEC §3.1) in a workspace: not a Guest, and boards not turned off ("Decisions only")
export async function canCreateIn(db: Q, userId: string, workspaceId: string): Promise<boolean> {
  const [m] = await db.select({ role: workspaceMembers.role, off: workspaces.decisionsOnly }).from(workspaceMembers)
    .innerJoin(workspaces, eq(workspaces.id, workspaceMembers.workspaceId))
    .where(and(eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.userId, userId)));
  return !!m && m.role !== "guest" && !m.off;
}

// the other workspaces this person can move a board to (none unless they can create boards where it is now)
export async function moveTargets(db: Q, userId: string, fromWs: string) {
  if (!(await canCreateIn(db, userId, fromWs))) return [];
  return db.select({ id: workspaces.id, name: workspaces.name, color: workspaces.color }).from(workspaceMembers)
    .innerJoin(workspaces, eq(workspaces.id, workspaceMembers.workspaceId))
    .where(and(eq(workspaceMembers.userId, userId), sql`${workspaceMembers.role} <> 'guest'`, eq(workspaces.decisionsOnly, false), sql`${workspaces.id} <> ${fromWs}`))
    .orderBy(workspaces.name);
}

// the prefix the board gets in the target: its own, unless a board there has it (deleted ones too: their ids may still
// be linked), then the next free number (PAY → PAY2, PAY3…), kept within 5 characters
export async function freePrefix(db: Q, prefix: string, toWs: string, boardId: string): Promise<string> {
  const rows = await db.select({ p: boards.prefix }).from(boards).where(and(eq(boards.workspaceId, toWs), sql`${boards.id} <> ${boardId}`));
  const taken = new Set(rows.map((r) => r.p.toUpperCase()));
  const p = prefix.toUpperCase();
  if (!taken.has(p)) return p;
  for (let n = 2; n < 1000; n++) {
    const s = String(n), c = p.slice(0, 5 - s.length) + s;
    if (!taken.has(c)) return c;
  }
  return p;
}

async function membersOf(db: Q, ws: string) {
  return new Map((await db.select({ u: workspaceMembers.userId, role: workspaceMembers.role }).from(workspaceMembers).where(eq(workspaceMembers.workspaceId, ws))).map((r) => [r.u, r.role as Role]));
}
const firstName = (n: string) => n.trim().split(/\s+/)[0] ?? n;

// what the dialog shows: counts that move, the agents and people that stay, and the prefix per target
export async function moveSummary(db: DB, b: Board, userId: string) {
  const ws = b.workspaceId;
  const ks = await db.select({ id: cards.id, number: cards.number, ownerId: cards.ownerId }).from(cards).where(and(eq(cards.boardId, b.id), eq(cards.workspaceId, ws), isNull(cards.deletedAt)));
  const ids = ks.map((k) => k.id);
  const [[ls], [lbs], [files], [decs], ags, mem, people] = await Promise.all([
    db.select({ n: sql<number>`count(*)::int` }).from(lists).where(and(eq(lists.boardId, b.id), isNull(lists.archivedAt), isNull(lists.deletedAt))),
    db.select({ n: sql<number>`count(*)::int` }).from(labels).where(eq(labels.boardId, b.id)),
    db.select({ n: sql<number>`count(*)::int` }).from(attachments).where(and(eq(attachments.boardId, b.id), eq(attachments.workspaceId, ws), eq(attachments.status, "ready"), isNull(attachments.deletedAt), isNull(attachments.dmMessageId), sql`${attachments.purpose} <> 'chat'`)),
    db.select({ n: sql<number>`count(*)::int` }).from(decisions).where(and(eq(decisions.boardId, b.id), eq(decisions.workspaceId, ws), inArray(decisions.status, ["open", "resolved"]))),
    ids.length ? db.selectDistinct({ id: agents.id, name: agents.name }).from(cardAgents).innerJoin(agents, eq(agents.id, cardAgents.agentId)).where(and(eq(cardAgents.workspaceId, ws), inArray(cardAgents.cardId, ids), isNull(agents.removedAt))) : Promise.resolve([]),
    db.select({ u: boardMembers.userId }).from(boardMembers).where(eq(boardMembers.boardId, b.id)),
    db.select({ id: users.id, name: users.name, role: workspaceMembers.role }).from(workspaceMembers).innerJoin(users, eq(users.id, workspaceMembers.userId)).where(eq(workspaceMembers.workspaceId, ws)),
  ]);
  const acc = { visibility: b.visibility, memberIds: mem.map((r) => r.u) };
  // the people who can see it now (and anyone who owns one of its cards)
  const owners = new Set(ks.map((k) => k.ownerId).filter((x): x is string => !!x));
  const on = people.filter((p) => canSee(acc, { userId: p.id, role: p.role }) || owners.has(p.id));
  const targets = await moveTargets(db, userId, ws);
  const sample = ks.length ? Math.max(...ks.map((k) => k.number)) : 1;
  return {
    board: { id: b.id, name: b.name, prefix: b.prefix },
    counts: { lists: ls?.n ?? 0, cards: ks.length, attachments: files?.n ?? 0, labels: lbs?.n ?? 0, decisions: decs?.n ?? 0 },
    agents: ags.map((a) => a.name).sort(),
    sample,
    targets: await Promise.all(targets.map(async (t) => {
      const there = await membersOf(db, t.id);
      const prefix = await freePrefix(db, b.prefix, t.id, b.id);
      return { ...t, prefix, prefixChanged: prefix !== b.prefix.toUpperCase(), lostPeople: on.filter((p) => !there.has(p.id) && p.id !== userId).map((p) => firstName(p.name)) };
    })),
  };
}

// copy each file of the board to the target workspace's folder (storage keys start with the workspace id, and a deleted
// workspace's folder is swept), before the transaction. Returns old → new keys; the old files go once it has committed.
export async function copyFiles(d: Pick<Deps, "db" | "storage">, b: Board, toWs: string) {
  const fromWs = b.workspaceId;
  const rows = await d.db.select({ id: attachments.id, key: attachments.storageKey, preview: attachments.previewKey, mime: attachments.mime }).from(attachments)
    .where(and(eq(attachments.boardId, b.id), eq(attachments.workspaceId, fromWs), isNull(attachments.dmMessageId), sql`${attachments.purpose} <> 'chat'`));
  const moved = new Map<string, string>();
  const re = (k: string) => toWs + k.slice(fromWs.length);
  for (const r of rows) {
    for (const k of [r.key, r.preview]) {
      if (!k || !k.startsWith(`${fromWs}/`) || moved.has(k)) continue;
      const bytes = await d.storage.read(k).catch(() => null);
      if (!bytes) continue; // not uploaded (yet): its row keeps the old key
      await d.storage.put(re(k), bytes, k === r.key ? r.mime : "image/webp");
      moved.set(k, re(k));
    }
  }
  return moved;
}

export interface MoveOpts { board: Board; to: string; by: { id: string; name: string }; now: Date; files: Map<string, string>; back?: MoveData }
export interface MoveResult { board: Board; undoData: MoveData; wakes: string[][] }

// the move, inside the caller's transaction (the caller has checked createBoard in both workspaces)
export async function moveBoardTx(tx: Tx, o: MoveOpts): Promise<MoveResult> {
  const b = o.board, from = b.workspaceId, to = o.to, now = o.now, back = o.back;
  const [fw] = await tx.select({ name: workspaces.name }).from(workspaces).where(eq(workspaces.id, from));
  const [tw] = await tx.select({ name: workspaces.name }).from(workspaces).where(eq(workspaces.id, to));
  if (!fw || !tw) throw new Error("workspace vanished during a board move");
  const there = await membersOf(tx, to);
  const ks = await tx.select({ id: cards.id, ownerId: cards.ownerId }).from(cards).where(and(eq(cards.boardId, b.id), eq(cards.workspaceId, from)));
  const cardIds = ks.map((k) => k.id);
  const decs = await tx.select().from(decisions).where(and(eq(decisions.boardId, b.id), eq(decisions.workspaceId, from)));
  const decIds = decs.map((x) => x.id);
  const wakes: string[][] = [];

  // agents stay: their open questions on this board are withdrawn (the usual signal: get_decision and the long-poll
  // return 'withdrawn'), and they come off its cards
  const withdrawn: string[] = [];
  const askers = [...new Set(decs.filter((x) => x.status === "open" && x.fromType === "agent" && x.fromId).map((x) => x.fromId as string))];
  // (moving back on Undo: the agents live in the target, so their reopened questions stay open)
  const stay = askers.length ? new Set((await tx.select({ id: agents.id }).from(agents).where(and(eq(agents.workspaceId, to), inArray(agents.id, askers)))).map((r) => r.id)) : new Set<string>();
  for (const dec of decs.filter((x) => x.status === "open" && x.fromType === "agent" && !stay.has(x.fromId ?? ""))) {
    await tx.update(decisions).set({ status: "withdrawn", updatedAt: now }).where(and(eq(decisions.id, dec.id), eq(decisions.workspaceId, from)));
    await logDecision(tx, dec, { type: "user", id: o.by.id }, "decision_withdrawn", { boardMoved: true }, now);
    await unblockItems(tx, dec, now);
    await sendWake(tx, decisionKeys(dec));
    wakes.push(decisionKeys(dec));
    withdrawn.push(dec.id);
  }
  const ca = cardIds.length ? await tx.delete(cardAgents).where(and(eq(cardAgents.workspaceId, from), inArray(cardAgents.cardId, cardIds))).returning({ c: cardAgents.cardId, a: cardAgents.agentId }) : [];
  // people on its cards go with it; those who aren't in the target can't see it, so they stop showing (1.2.1)
  if (cardIds.length) await tx.update(cardPeople).set({ workspaceId: to }).where(and(eq(cardPeople.workspaceId, from), inArray(cardPeople.cardId, cardIds)));
  if (cardIds.length) await tx.update(agents).set({ workingCardId: null, workingNote: null, updatedAt: now }).where(and(eq(agents.workspaceId, from), inArray(agents.workingCardId, cardIds)));
  await tx.update(agentSessions).set({ boardId: null }).where(and(eq(agentSessions.workspaceId, from), eq(agentSessions.boardId, b.id)));
  // v1.3.0: sessions stay in this workspace, so their card holds go and the board's decisions become agent-wide again
  if (cardIds.length) await tx.delete(sessionCards).where(and(eq(sessionCards.workspaceId, from), inArray(sessionCards.cardId, cardIds)));
  await tx.update(decisions).set({ ownerSessionId: null, handledBy: null }).where(and(eq(decisions.workspaceId, from), eq(decisions.boardId, b.id)));
  // chats stay: their messages stop pointing at the board
  await tx.update(dmMessages).set({ boardId: null }).where(and(eq(dmMessages.workspaceId, from), eq(dmMessages.boardId, b.id)));
  // pending guest invites to this board can't give access in another workspace
  const inv = await tx.update(invitations).set({ revokedAt: now }).where(and(eq(invitations.workspaceId, from), eq(invitations.boardId, b.id), isNull(invitations.acceptedAt), isNull(invitations.revokedAt))).returning({ id: invitations.id });

  // people who aren't in the target lose access: explicit places go, their cards and open decisions go to the mover
  const out = (u: string | null | undefined): u is string => !!u && !there.has(u);
  const mem = await tx.delete(boardMembers).where(and(eq(boardMembers.boardId, b.id), notInArray(boardMembers.userId, [...there.keys(), o.by.id]))).returning({ u: boardMembers.userId });
  const owners = ks.filter((x) => out(x.ownerId)).map((k): [string, string] => [k.id, k.ownerId as string]);
  if (owners.length) await tx.update(cards).set({ ownerId: o.by.id, updatedAt: now }).where(and(inArray(cards.id, owners.map((x) => x[0])), eq(cards.boardId, b.id)));
  const deciders = decs.filter((x) => x.status === "open" && !withdrawn.includes(x.id) && out(x.toId)).map((d): [string, string] => [d.id, d.toId as string]);
  if (deciders.length) await tx.update(decisions).set({ toId: o.by.id, updatedAt: now }).where(and(inArray(decisions.id, deciders.map((x) => x[0])), eq(decisions.boardId, b.id)));

  // undo puts back what this move took away, where nothing changed since
  if (back) {
    const here = there;
    const okMembers = back.members.filter((u) => here.has(u));
    if (okMembers.length) await tx.insert(boardMembers).values(okMembers.map((userId) => ({ boardId: b.id, userId }))).onConflictDoNothing();
    const touched = [sql`updated_at = ${now.toISOString()}::timestamptz`];
    await updateRows(tx, cards, { owner_id: "uuid" }, back.owners.filter(([, uid]) => here.has(uid)).map(([id, uid]) => ({ id, owner_id: uid })), { set: touched, where: and(eq(cards.boardId, b.id), eq(cards.ownerId, o.by.id)) });
    await updateRows(tx, decisions, { to_id: "uuid" }, back.deciders.filter(([, uid]) => here.has(uid)).map(([id, uid]) => ({ id, to_id: uid })), { set: touched, where: and(eq(decisions.boardId, b.id), eq(decisions.status, "open"), eq(decisions.toId, o.by.id)) });
    const live = back.cardAgents.length ? new Set((await tx.select({ id: agents.id }).from(agents).where(and(eq(agents.workspaceId, to), inArray(agents.id, back.cardAgents.map((x) => x[1])), isNull(agents.removedAt)))).map((r) => r.id)) : new Set<string>();
    const put = back.cardAgents.filter(([cid, aid]) => live.has(aid) && cardIds.includes(cid));
    if (put.length) await tx.insert(cardAgents).values(put.map(([cardId, agentId]) => ({ cardId, agentId, workspaceId: to, createdAt: now }))).onConflictDoNothing();
    if (back.invites.length) await tx.update(invitations).set({ revokedAt: null }).where(and(eq(invitations.workspaceId, to), inArray(invitations.id, back.invites), isNull(invitations.acceptedAt), sql`${invitations.expiresAt} > ${now}`));
  }
  // a private board always keeps a member: the mover
  if (b.visibility === "private") await tx.insert(boardMembers).values({ boardId: b.id, userId: o.by.id }).onConflictDoNothing();

  // per-person state of people who aren't in the target goes; the rest moves along
  if (cardIds.length || decIds.length) {
    const about = or(cardIds.length ? inArray(notifications.cardId, cardIds) : undefined, decIds.length ? inArray(notifications.decisionId, decIds) : undefined);
    await tx.delete(notifications).where(and(eq(notifications.workspaceId, from), about, notInArray(notifications.userId, [...there.keys()])));
    await tx.update(notifications).set({ workspaceId: to }).where(and(eq(notifications.workspaceId, from), about));
  }
  if (decIds.length) {
    await tx.delete(decisionReads).where(and(eq(decisionReads.workspaceId, from), inArray(decisionReads.decisionId, decIds), notInArray(decisionReads.userId, [...there.keys()])));
    await tx.update(decisionReads).set({ workspaceId: to }).where(and(eq(decisionReads.workspaceId, from), inArray(decisionReads.decisionId, decIds)));
    await tx.update(decisionMessages).set({ workspaceId: to }).where(and(eq(decisionMessages.workspaceId, from), inArray(decisionMessages.decisionId, decIds)));
  }
  await tx.update(decisionViews).set({ boardId: null }).where(and(eq(decisionViews.workspaceId, from), eq(decisionViews.boardId, b.id)));
  await tx.delete(boardStars).where(and(eq(boardStars.boardId, b.id), notInArray(boardStars.userId, [...there.keys()])));
  await tx.delete(boardMutes).where(and(eq(boardMutes.boardId, b.id), notInArray(boardMutes.userId, [...there.keys()])));
  await tx.delete(boardViews).where(and(eq(boardViews.boardId, b.id), notInArray(boardViews.userId, [...there.keys()])));
  // Recent is per workspace: nothing from this board stays in the old one's lists
  await tx.delete(recentItems).where(and(eq(recentItems.workspaceId, from), inArray(recentItems.itemId, [b.id, ...cardIds, ...decIds])));
  // 1.12.0: Slack stays in the old workspace: its channels for this board go (posts waiting for them too)
  await tx.delete(slackChannels).where(and(eq(slackChannels.workspaceId, from), eq(slackChannels.boardId, b.id)));

  // everything that moves takes the target's workspace id
  if (cardIds.length) {
    await tx.update(cards).set({ workspaceId: to }).where(and(eq(cards.workspaceId, from), inArray(cards.id, cardIds)));
    await tx.update(comments).set({ workspaceId: to }).where(and(eq(comments.workspaceId, from), inArray(comments.cardId, cardIds)));
    await tx.update(cardLinks).set({ workspaceId: to }).where(and(eq(cardLinks.workspaceId, from), inArray(cardLinks.cardId, cardIds))); // v1.3.0
    const cls = await tx.update(checklists).set({ workspaceId: to }).where(and(eq(checklists.workspaceId, from), inArray(checklists.cardId, cardIds))).returning({ id: checklists.id });
    if (cls.length) await tx.update(checklistItems).set({ workspaceId: to }).where(and(eq(checklistItems.workspaceId, from), inArray(checklistItems.checklistId, cls.map((x) => x.id))));
  }
  // decisions take the next numbers in the target workspace (D-12 is per workspace, 1.2.0); proposals have none
  // (the next N numbers in one statement, in the same order as before)
  const numbered = decs.filter((x) => x.number);
  let n0 = 0;
  if (numbered.length) {
    const [r] = await tx.update(workspaces).set({ decisionSeq: sql`${workspaces.decisionSeq} + ${numbered.length}` }).where(eq(workspaces.id, to)).returning({ n: workspaces.decisionSeq });
    if (!r) throw new Error("workspace not found for a decision number");
    n0 = r.n - numbered.length + 1;
  }
  const num = new Map(numbered.map((x, i) => [x.id, n0 + i]));
  await updateRows(tx, decisions, { number: "int" }, decs.map((x) => ({ id: x.id, number: num.get(x.id) ?? null })), { set: [sql`workspace_id = ${to}::uuid`], where: eq(decisions.workspaceId, from) });
  const files = await tx.select({ id: attachments.id, key: attachments.storageKey, preview: attachments.previewKey }).from(attachments)
    .where(and(eq(attachments.boardId, b.id), eq(attachments.workspaceId, from), isNull(attachments.dmMessageId), sql`${attachments.purpose} <> 'chat'`));
  await updateRows(tx, attachments, { storage_key: "text", preview_key: "text" }, files.map((f) => ({ id: f.id, storage_key: o.files.get(f.key) ?? f.key, preview_key: f.preview ? o.files.get(f.preview) ?? f.preview : null })), { set: [sql`workspace_id = ${to}::uuid`], where: eq(attachments.workspaceId, from) });
  await tx.update(activityEvents).set({ workspaceId: to }).where(and(eq(activityEvents.workspaceId, from), eq(activityEvents.boardId, b.id)));
  // v1.3.0: the board's memory entries go with it; pending proposals for it close on their next sweep
  await tx.update(memories).set({ workspaceId: to }).where(and(eq(memories.workspaceId, from), eq(memories.boardId, b.id)));

  // the board: prefix (old one kept as an alias when it changes), end of the target's board list, repository link unless
  // the target already links that repository
  const wantPrefix = back ? back.prefix : b.prefix;
  const prefix = await freePrefix(tx, wantPrefix, to, b.id);
  await tx.delete(boardPrefixAliases).where(eq(boardPrefixAliases.boardId, b.id));
  if (prefix !== b.prefix.toUpperCase()) await tx.insert(boardPrefixAliases).values({ boardId: b.id, workspaceId: to, prefix: b.prefix.toUpperCase(), createdAt: now }).onConflictDoNothing();
  // Undo puts the board back at its old place if no board took that key meanwhile; otherwise (and on a move) at the end
  const order = siblings.boards(to);
  await lockSiblings(tx, order);
  const taken = back ? (await tx.select({ id: boards.id }).from(boards).where(and(eq(boards.workspaceId, to), eq(boards.position, back.position), isNull(boards.deletedAt))).limit(1)).length > 0 : true;
  const position = back && !taken ? back.position : (await place(tx, order, b.id, {}, now)).position;
  const wantRepo = back ? back.repo : b.repo;
  const clash = wantRepo ? (await tx.select({ id: boards.id }).from(boards).where(and(eq(boards.workspaceId, to), eq(boards.repo, wantRepo), sql`${boards.id} <> ${b.id}`))).length > 0 : false;
  const [nb] = await tx.update(boards).set({ workspaceId: to, prefix, position, repo: clash ? null : wantRepo, updatedAt: now }).where(and(eq(boards.id, b.id), eq(boards.workspaceId, from))).returning();
  if (!nb) throw new Error("board vanished during a move");

  // "Moved to <workspace> by <name>" on the board's activity (it now lives in the target)
  await tx.insert(activityEvents).values({ workspaceId: to, boardId: b.id, cardId: null, actorType: "user", actorId: o.by.id, type: "board_moved_workspace", payload: { from: fw.name, to: tw.name, fromPrefix: b.prefix, prefix, ...(back ? { undo: true } : {}) }, createdAt: now });
  for (const ws of [from, to]) { await emit(tx, { type: "boards", ws }); await emit(tx, { type: "access", ws, board: b.id }); }

  const undoData: MoveData = { kind: "board_move", from, prefix: b.prefix, position: b.position, repo: b.repo, members: mem.map((r) => r.u), owners, deciders, cardAgents: ca.map((r) => [r.c, r.a]), withdrawn, invites: inv.map((r) => r.id) };
  return { board: nb, undoData, wakes };
}

// the whole move: files copied first, then one transaction (with the undo record), then the old files are queued
export async function moveBoard(d: Pick<Deps, "db" | "storage" | "now" | "hub">, b: Board, to: string, by: { id: string; name: string }, back?: { removalId: string; data: MoveData }): Promise<{ board: Board; undo: Undo | null; wakes: string[][] }> {
  const now = d.now();
  const files = await copyFiles(d, b, to);
  const woke: string[][] = [];
  try {
    const out = await d.db.transaction(async (tx) => {
      if (back) {
        const gone = await tx.delete(removals).where(and(eq(removals.id, back.removalId), eq(removals.workspaceId, b.workspaceId))).returning({ id: removals.id });
        if (!gone.length) throw new MoveGone();
        // questions the move withdrew come back (only those still withdrawn: an agent may have acted since)
        const reopened = back.data.withdrawn.length ? await tx.update(decisions).set({ status: "open", lastActivityAt: now, updatedAt: now }).where(and(eq(decisions.workspaceId, b.workspaceId), inArray(decisions.id, back.data.withdrawn), eq(decisions.status, "withdrawn"))).returning() : [];
        for (const dec of reopened) { await sendWake(tx, decisionKeys(dec)); woke.push(decisionKeys(dec)); }
      }
      const r = await moveBoardTx(tx, { board: b, to, by, now, files, ...(back ? { back: back.data } : {}) });
      r.wakes.push(...woke);
      const undo = back ? null : await recordUndo(tx, to, b.id, by, r.undoData, now);
      return { ...r, undo };
    });
    if (files.size) await queueFiles(d.db, [...files.keys()], now);
    return { board: out.board, undo: out.undo, wakes: out.wakes };
  } catch (e) {
    // the copies aren't used: they leave storage with the next sweep
    if (files.size) await queueFiles(d.db, [...files.values()], now).catch(() => undefined);
    throw e;
  }
}
export class MoveGone extends Error {}
