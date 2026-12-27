// SPDX-License-Identifier: FSL-1.1-MIT
// Chat for people (SPEC §6.3a, §7.2, "Chat panel"): conversations with the agents a person can see, the messages,
// sending (with what they're viewing, # references, a board or one session as the target, files), read state, and
// the "To:" targets. Also the workspace export (owner/admin): everything they can see, as JSON.
import { Hono } from "hono";
import { z } from "zod";
import { and, desc, eq, gt, inArray, isNull, ne, sql } from "drizzle-orm";
import type { AppEnv, C } from "../http.ts";
import { audit, body, fail, limit, pictureUrl } from "../http.ts";
import type { ChatRef, Role } from "../db/schema.ts";
import { agentSessions, agents, attachments, boardMembers, boards, cards, decisions, dmMessages, dmRecipients, users, workspaceMembers, workspaces } from "../db/schema.ts";
import { agentSees, canSee, can } from "../access.ts";
import { membership } from "./workspaces.ts";
import { visibleBoards } from "./boards.ts";
import { agentsOut, listFor } from "./agents.ts";
import { sessionTitle } from "../../shared/session-title.ts";
import { attachmentOut, startUpload } from "./cards.ts";
import { boardAccess } from "../decisions.ts";
import { boardsFor } from "../agents/core.ts";
import type { Agent } from "../agents/core.ts";
import type { Resolved } from "../chat.ts";
import { agentKeys, beforeMessage, boardSessions, busyFor, isLive, isOpen, lastChatted, messageBoard, recipientCounts, resolveRef, routeChat, wakeAgent } from "../chat.ts";
import { hasHello, sessionNow } from "../sessions.ts";
import type { SessionClock, SessionStatus } from "../../shared/session-status.ts";
import { toSessionAllowed } from "../../shared/chat-route.ts";
import type { Session } from "../agents/core.ts";
import { readNotesFor, sendWake } from "../decisions.ts";
import { emit } from "../live.ts";
import { publish } from "../events.ts";
import { buildExport } from "../exports.ts";
import { proposalsForChat, sweepProposals } from "../proposals.ts";
import { chatPicked, handRows, handSession, where } from "../pickup.ts";

type Viewer = Awaited<ReturnType<typeof membership>>;
const notFound = (what = "agent"): never => fail(404, "not_found", what === "agent" ? "No such agent." : `That ${what} isn't there or you can't see it.`);
const refIn = z.object({ type: z.enum(["card", "board", "decision"]), id: z.string().uuid() });
const msgIn = z.object({
  body: z.string().max(10000), refs: z.array(refIn).max(10).default([]), context: refIn.nullable().optional(),
  boardId: z.string().uuid().nullable().optional(), sessionId: z.string().uuid().nullable().optional(), attachmentIds: z.array(z.string().uuid()).max(10).default([]),
  // 1.23.1 (SPEC §6.3a "To: all sessions on a board"): every open session of the agent on this board
  allOnBoard: z.string().uuid().nullable().optional(),
});

async function agentFor(c: C, wsId: string, agentId: string) {
  const m = await membership(c, wsId);
  if (!z.string().uuid().safeParse(agentId).success) return notFound();
  const a = (await listFor(c, m)).find((x) => x.id === agentId);
  if (!a) return notFound();
  return { m, a };
}
// the boards an agent sees (agentSees with its owner's role)
async function agentBoards(c: C, to: Agent) {
  const d = c.get("deps");
  const [o] = await d.db.select({ role: workspaceMembers.role }).from(workspaceMembers).where(and(eq(workspaceMembers.workspaceId, to.workspaceId), eq(workspaceMembers.userId, to.ownerId)));
  return new Set(o ? (await boardsFor({ d, agent: to, owner: { userId: to.ownerId, role: o.role as Role, name: "", title: null } })).map((b) => b.id) : []);
}
// boards both the person and the agent can see (what the agent may be told about): agentSees with its owner's role and
// canSee for the person. 1.24.1: one read of the boards and their members serves both sides (was two of each), and
// the owner's role is the person's own when they own the agent
async function sharedBoards(c: C, m: Viewer, a: Agent) {
  const db = c.get("deps").db;
  const role = a.ownerId === m.user.id ? m.role : (await db.select({ role: workspaceMembers.role }).from(workspaceMembers).where(and(eq(workspaceMembers.workspaceId, a.workspaceId), eq(workspaceMembers.userId, a.ownerId))))[0]?.role as Role | undefined;
  if (!role) return [];
  // the order boardsFor gives the agent
  const rows = await db.select().from(boards).where(and(eq(boards.workspaceId, a.workspaceId), isNull(boards.deletedAt), isNull(boards.archivedAt))).orderBy(sql`${boards.position} collate "C", ${boards.id}`);
  const mem = rows.length ? await db.select({ boardId: boardMembers.boardId, userId: boardMembers.userId }).from(boardMembers).where(inArray(boardMembers.boardId, rows.map((b) => b.id))) : [];
  return rows.filter((b) => {
    const acc = { visibility: b.visibility, memberIds: mem.filter((x) => x.boardId === b.id).map((x) => x.userId) };
    return agentSees(acc, { userId: a.ownerId, role }, a.boardScope, b.id) && canSee(acc, { userId: m.user.id, role: m.role });
  });
}
// a reference as the person sees it: only items on boards they can see
async function personRef(c: C, m: Viewer, r: ChatRef | null, cache: Map<string, Resolved | null>, seen: Map<string, boolean>) {
  if (!r) return null;
  const x = await resolveRef(c.get("deps").db, m.workspaceId, r, cache);
  if (!x) return { type: r.type, hidden: true };
  let ok = seen.get(x.board.id);
  if (ok === undefined) { ok = canSee(await boardAccess(c.get("deps").db, x.board), { userId: m.user.id, role: m.role }); seen.set(x.board.id, ok); }
  if (!ok) return { type: r.type, hidden: true };
  return { type: r.type, id: r.id, label: x.label, code: x.code, boardId: x.board.id, ...(x.card ? { cardRef: x.code } : {}) };
}

// "To:" targets: live sessions first, then one recent session per board; boards nobody works on aren't offered
async function targetsFor(c: C, a: Agent, shared: { id: string; name: string }[]) {
  const d = c.get("deps"), now = d.now();
  const rows = await d.db.select().from(agentSessions).where(and(eq(agentSessions.agentId, a.id), eq(agentSessions.workspaceId, a.workspaceId), gt(agentSessions.lastSeenAt, new Date(now.getTime() - 24 * 3600e3)))).orderBy(desc(agentSessions.lastSeenAt)).limit(50);
  const sorted = rows.sort((x, y) => Number(isLive(y, now)) - Number(isLive(x, now)) || Number(isOpen(y, now)) - Number(isOpen(x, now)) || y.lastSeenAt.getTime() - x.lastSeenAt.getTime());
  const out: { sessionId: string; boardId: string; boardName: string; repo: string | null; branch: string | null; task: string | null; parentId: string | null; live: boolean; state: "live" | "idle" | "ended"; status: SessionStatus; hint: string; checks: boolean; lastSeenAt: string; startedAt: string; label: string; clock: SessionClock }[] = [];
  for (const s of sorted) {
    const b = s.boardId ? shared.find((x) => x.id === s.boardId) : undefined;
    // 1.21.4: a session that hasn't said hello can't take a message, so it isn't offered
    if (!b || !hasHello(s)) continue;
    const live = isLive(s, now), open = isOpen(s, now);
    if (!open && out.some((o) => o.boardId === b.id)) continue;
    const x = sessionNow(s, now, a.listenEvery);
    out.push({ sessionId: s.id, boardId: b.id, boardName: b.name, repo: s.repo, branch: s.branch, task: s.task, parentId: s.parentSessionId, live, state: live ? "live" : open ? "idle" : "ended", status: x.status, hint: x.hint, checks: x.checks, clock: x.clock, lastSeenAt: s.lastSeenAt.toISOString(), startedAt: s.startedAt.toISOString(), label: [b.name, s.branch, s.task].filter(Boolean).join(" · ") });
  }
  return out;
}

async function messagesFor(c: C, m: Viewer, ms: (typeof dmMessages.$inferSelect)[]) {
  const db = c.get("deps").db, cache = new Map<string, Resolved | null>(), seen = new Map<string, boolean>();
  const files = ms.length ? await db.select().from(attachments).where(and(inArray(attachments.dmMessageId, ms.map((x) => x.id)), eq(attachments.workspaceId, m.workspaceId), isNull(attachments.deletedAt), eq(attachments.status, "ready"))) : [];
  const bs = [...new Set(ms.map((x) => x.boardId).filter((x): x is string => !!x))];
  const bnames = bs.length ? await db.select({ id: boards.id, name: boards.name }).from(boards).where(and(inArray(boards.id, bs), eq(boards.workspaceId, m.workspaceId))) : [];
  // board proposals shown as a card: only to the person they wait on
  const props = await proposalsForChat(db, m.workspaceId, m.user.id, ms.map((x) => x.decisionId).filter((x): x is string => !!x));
  // "Picked up by <agent> · <repo · branch>" from the session that took the message
  const sids = [...new Set(ms.map((x) => x.claimedSessionId).filter((x): x is string => !!x))];
  const sess = sids.length ? await db.select({ id: agentSessions.id, repo: agentSessions.repo, branch: agentSessions.branch, boardId: agentSessions.boardId, name: agents.name }).from(agentSessions).innerJoin(agents, eq(agents.id, agentSessions.agentId)).where(and(inArray(agentSessions.id, sids), eq(agentSessions.workspaceId, m.workspaceId))) : [];
  // 1.23.1: a broadcast's "Sent to N sessions" / "Picked up by n of N"; a reply to one quotes it and names its session
  const bc = await recipientCounts(db, m.workspaceId, ms);
  const qids = [...new Set(ms.filter((x) => x.sender === "agent" && x.replyToId).map((x) => x.replyToId!))];
  const quoted = qids.length ? await db.select({ id: dmMessages.id, body: dmMessages.body }).from(dmMessages).where(and(inArray(dmMessages.id, qids), eq(dmMessages.workspaceId, m.workspaceId), eq(dmMessages.userId, m.user.id), eq(dmMessages.broadcast, true))) : [];
  const fids = [...new Set(ms.filter((x) => quoted.some((q) => q.id === x.replyToId) && x.fromSessionId).map((x) => x.fromSessionId!))];
  const froms = fids.length ? await db.select({ id: agentSessions.id, task: agentSessions.task, repo: agentSessions.repo, branch: agentSessions.branch }).from(agentSessions).where(and(inArray(agentSessions.id, fids), eq(agentSessions.workspaceId, m.workspaceId))) : [];
  const out = [];
  for (const x of ms) {
    const picked = !!x.fetchedAt && !!x.claimedSessionId && x.sender === "user"; // 1.6.3: derived from the one receipt column
    const q = x.sender === "agent" ? quoted.find((y) => y.id === x.replyToId) : undefined, fs = q && x.fromSessionId ? froms.find((y) => y.id === x.fromSessionId) : undefined;
    const ps = picked ? sess.find((s) => s.id === x.claimedSessionId) : undefined;
    const b = x.boardId ? await personRef(c, m, { type: "board", id: x.boardId }, cache, seen) : null;
    // "✓ Picked up by <agent> · <board>", the session's board only when this person can see it
    const pb = ps?.boardId ? await personRef(c, m, { type: "board", id: ps.boardId }, cache, seen) : null;
    const pbName = pb && !("hidden" in pb) && "label" in pb ? pb.label : null;
    out.push({
      id: x.id, sender: x.sender, body: x.body, at: x.createdAt, fetched: !!x.fetchedAt, replyToId: x.replyToId,
      pickedUp: picked ? (ps ? chatPicked(ps.name, pbName) : "Picked up") : null, pickedWhere: ps ? where(ps) || null : null, handed: !!x.handedToId,
      board: b && !("hidden" in b) ? { id: x.boardId, name: bnames.find((n) => n.id === x.boardId)?.name ?? "" } : null,
      context: await personRef(c, m, x.context, cache, seen),
      refs: await Promise.all(x.refs.map((r) => personRef(c, m, r, cache, seen))),
      links: x.links,
      attachments: await Promise.all(files.filter((f) => f.dmMessageId === x.id).map((f) => attachmentOut(c, f))),
      ...(x.decisionId && props.has(x.decisionId) ? { proposal: props.get(x.decisionId) } : {}),
      ...(x.broadcast ? { toAll: { n: bc.get(x.id)?.n ?? 0, picked: bc.get(x.id)?.picked ?? 0 } } : {}),
      ...(q ? { quote: { all: true, text: q.body } } : {}),
      ...(fs ? { fromSession: { id: fs.id, title: sessionTitle({ task: fs.task }) ?? ([fs.repo, fs.branch].filter(Boolean).join(" · ") || null) } } : {}),
    });
  }
  return out;
}

// capped: the spending limit its owner set where it runs stopped it; messages still queue
// 1.3.3 (one status rule): "online" (green) only while a session checks its messages; connected but not checking
// is "connected" (grey, "Connected · not checking messages")
const agentState = (a: { status: string; paused: boolean; online: boolean; presence?: string; capped?: unknown }, checks: boolean) => (a.paused ? "paused" : a.status !== "connected" ? "not_connected" : a.capped ? "capped" : checks ? "online" : a.online ? "connected" : a.presence === "idle" ? "idle" : "offline");

// a person's message: the main chat (thread null; "To" one session with its fallback) or one session's own chat
async function sendChat(c: C, m: Viewer, a: Agent, v: Omit<z.infer<typeof msgIn>, "sessionId" | "boardId" | "allOnBoard"> & { sessionId?: string | null; boardId?: string | null; allOnBoard?: string | null }, thread: Session | null) {
  await limit(c, `chat:${m.user.id}`, 120, 60e3);
  const text = v.body.trim();
  if (!text && !v.attachmentIds.length && !v.refs.length) fail(400, "invalid", "Write a message first.", "body");
  const d = c.get("deps"), db = d.db, now = d.now();
  const cache = new Map<string, Resolved | null>(), seen = new Map<string, boolean>();
  // every reference must be something the sender can see; what they were viewing is simply dropped if not
  const refs = [] as Resolved[];
  for (const r of v.refs) {
    const p = await personRef(c, m, r, cache, seen);
    if (!p || "hidden" in p) return notFound(r.type);
    refs.push(cache.get(`${r.type}:${r.id}`)!);
  }
  const ctxP = v.context ? await personRef(c, m, v.context, cache, seen) : null;
  const context = ctxP && !("hidden" in ctxP) ? v.context! : null;
  let boardId = v.boardId ?? null, sessionId: string | null = null;
  if (boardId) { const p = await personRef(c, m, { type: "board", id: boardId }, cache, seen); if (!p || "hidden" in p) return notFound("board"); }
  let recipients: Session[] = [];
  if (v.allOnBoard && !thread) {
    // 1.23.1 (SPEC §6.3a "To: all sessions on a board"): every open session of the agent on the board being shared,
    // fixed now (one that opens later doesn't get it); offered with two or more, so fewer is refused
    if (v.sessionId) fail(400, "invalid", "Send it to all sessions or to one session, not both.", "allOnBoard");
    const p = await personRef(c, m, { type: "board", id: v.allOnBoard }, cache, seen);
    if (!p || "hidden" in p) return notFound("board");
    if (!(await agentBoards(c, a)).has(v.allOnBoard)) fail(400, "invalid", `${a.name} can't see that board.`, "allOnBoard");
    const shared = context ? cache.get(`${context.type}:${context.id}`)?.board.id ?? null : null;
    if (shared && shared !== v.allOnBoard) fail(400, "session_not_on_board", "Those sessions work on another board than the one you're sharing. Pick that board's sessions, or stop sharing.", "allOnBoard");
    recipients = await boardSessions(db, { ws: a.workspaceId, agentId: a.id, boardId: v.allOnBoard, now });
    const bname = "label" in p ? p.label : "that board";
    if (recipients.length < 2) fail(400, "too_few_sessions", `${a.name} has ${recipients.length ? "only one open session" : "no open session"} on ${bname}, so there is no “all sessions” to send to. Send it to ${recipients.length ? "that session" : "the board; the next session there gets it"}.`, "allOnBoard");
    boardId = v.allOnBoard;
  }
  if (thread) {
    sessionId = thread.id; boardId = thread.boardId;
    if (boardId) { const p = await personRef(c, m, { type: "board", id: boardId }, cache, seen); if (!p || "hidden" in p) boardId = null; }
  } else if (v.sessionId) {
    const [s] = await db.select().from(agentSessions).where(and(eq(agentSessions.id, v.sessionId), eq(agentSessions.agentId, a.id), eq(agentSessions.workspaceId, a.workspaceId)));
    if (!s) return notFound("session");
    // 1.21.11 (SPEC §6.3a): sharing a board, card or decision, "To" must be a session on that board; refused, not
    // rerouted, so the message never lands somewhere the person didn't pick. No shared context: any session, as before.
    const shared = context ? cache.get(`${context.type}:${context.id}`)?.board.id ?? null : null;
    if (!toSessionAllowed(s.boardId, shared)) fail(400, "session_not_on_board", "That session works on another board than the one you're sharing. Pick a session on that board, or stop sharing to send it elsewhere.", "sessionId");
    sessionId = isOpen(s, now) ? s.id : null; // an ended session: the message waits on its board instead (an idle one keeps it)
    boardId ??= s.boardId;
  }
  boardId = messageBoard(boardId, [context ? cache.get(`${context.type}:${context.id}`) ?? null : null, ...refs]);
  // 1.21.3 (SPEC §6.3a "Which session gets it"): not sent "To" an open session, it goes to one by the routing rule
  // (an open session on its board, that card's first; none: it waits for the next one there)
  if (!thread && !sessionId && !recipients.length) {
    const cardId = context?.type === "card" ? context.id : refs.find((r) => r.card && r.board.id === boardId)?.card?.id ?? null;
    sessionId = await routeChat(db, { ws: a.workspaceId, agentId: a.id, userId: m.user.id, boardId, cardId, now });
  }
  const files = v.attachmentIds.length ? await db.select().from(attachments).where(and(inArray(attachments.id, v.attachmentIds), eq(attachments.workspaceId, m.workspaceId), eq(attachments.purpose, "chat"), eq(attachments.uploaderType, "user"), eq(attachments.uploaderId, m.user.id), isNull(attachments.dmMessageId), eq(attachments.status, "ready"))) : [];
  if (files.length !== v.attachmentIds.length) fail(400, "invalid", "A file isn't uploaded yet. Wait for it, then send.", "attachmentIds");
  const msg = await db.transaction(async (tx) => {
    const [x] = await tx.insert(dmMessages).values({ workspaceId: m.workspaceId, agentId: a.id, userId: m.user.id, sender: "user", body: text, refs: refs.map((r) => r.ref), context, boardId, targetSessionId: sessionId, threadSessionId: thread?.id ?? null, broadcast: recipients.length > 0, createdAt: now }).returning();
    if (recipients.length) await tx.insert(dmRecipients).values(recipients.map((r) => ({ messageId: x!.id, sessionId: r.id, workspaceId: m.workspaceId })));
    if (files.length) await tx.update(attachments).set({ dmMessageId: x!.id }).where(and(inArray(attachments.id, files.map((f) => f.id)), eq(attachments.workspaceId, m.workspaceId)));
    await sendWake(tx, agentKeys(a.id));
    // the chat tabs, workspace webhooks, and the agent: a session's own chat, or "To" one session, goes to that session's
    // stream (src/server/events.ts "chat.message")
    await publish(tx, { type: "chat.message", ws: m.workspaceId, actor: { type: "user", id: m.user.id }, messageId: x!.id, now });
    return x!;
  });
  wakeAgent(d, a.id);
  const [out] = await messagesFor(c, m, [msg]);
  return c.json({ message: out }, 201);
}

// a session of this agent, in this workspace (any status), or 404. Like the Agents page (agentsOut), a session on a
// board this person can't see isn't theirs to open: its repository and task would show
async function sessionOf(c: C, m: Viewer, a: Agent, sid: string): Promise<Session> {
  if (!z.string().uuid().safeParse(sid).success) return notFound("session");
  const [s] = await c.get("deps").db.select().from(agentSessions).where(and(eq(agentSessions.id, sid), eq(agentSessions.agentId, a.id), eq(agentSessions.workspaceId, a.workspaceId)));
  if (!s) return notFound("session");
  if (s.boardId) { const p = await personRef(c, m, { type: "board", id: s.boardId }, new Map(), new Map()); if (!p || "hidden" in p) return notFound("session"); }
  return s;
}

export const chatRoutes = new Hono<AppEnv>()
  // the conversation list: every agent the person can see, with the last message and unread count. The preview is the
  // last real message: Kumiban's own notes ("X was told: …", "Now replying from …") are skipped. 1.22.9: the agent's row
  // is its main chat, so its preview and unread count leave out session chats, which have their own rows and counts
  // (the total adds them back once)
  .get("/workspaces/:id/chat", async (c) => {
    const m = await membership(c, c.req.param("id"));
    const db = c.get("deps").db;
    const list = await agentsOut(c, m, await listFor(c, m));
    const ids = list.map((a) => a.id);
    const [last, unread] = ids.length ? await Promise.all([
      db.selectDistinctOn([dmMessages.agentId]).from(dmMessages).where(and(eq(dmMessages.workspaceId, m.workspaceId), eq(dmMessages.userId, m.user.id), inArray(dmMessages.agentId, ids), ne(dmMessages.sender, "system"), isNull(dmMessages.threadSessionId))).orderBy(dmMessages.agentId, desc(dmMessages.createdAt), desc(dmMessages.seq)),
      db.select({ a: dmMessages.agentId, n: sql<number>`count(*)::int` }).from(dmMessages).where(and(eq(dmMessages.workspaceId, m.workspaceId), eq(dmMessages.userId, m.user.id), eq(dmMessages.sender, "agent"), isNull(dmMessages.seenAt), isNull(dmMessages.threadSessionId), inArray(dmMessages.agentId, ids))).groupBy(dmMessages.agentId),
    ]) : [[], []];
    // "typing…" in the list while an agent works on a reply to this person
    const rows = ids.length ? await db.select({ id: agents.id, replyNote: agents.replyNote, replyNoteAt: agents.replyNoteAt }).from(agents).where(and(eq(agents.workspaceId, m.workspaceId), inArray(agents.id, ids))) : [];
    const typing = new Set<string>();
    for (const r of rows) if ((await busyFor(db, m.workspaceId, r, [m.user.id], c.get("deps").now())).size) typing.add(r.id);
    // v1.3.0: session chats with this person, listed under their agent (newest first)
    const th = ids.length ? await db.select({ a: dmMessages.agentId, sid: dmMessages.threadSessionId, at: sql<string>`max(${dmMessages.createdAt})`, unread: sql<number>`(count(*) filter (where ${dmMessages.sender} = 'agent' and ${dmMessages.seenAt} is null))::int` }).from(dmMessages)
      .where(and(eq(dmMessages.workspaceId, m.workspaceId), eq(dmMessages.userId, m.user.id), inArray(dmMessages.agentId, ids), sql`${dmMessages.threadSessionId} is not null`)).groupBy(dmMessages.agentId, dmMessages.threadSessionId) : [];
    // 1.4.0: a last message with only references previews as "You shared PAY-12" (prototype chatView prevw): the first
    // reference, resolved for this person (a hidden one stays unnamed)
    const shared = new Map<string, string>();
    for (const l of last) {
      if (l.body || !l.refs.length) continue;
      const [msg] = await messagesFor(c, m, [l]);
      const r = msg?.refs[0];
      if (r && !("hidden" in r)) shared.set(l.agentId, r.type === "card" ? r.code : r.type === "decision" ? "a decision" : r.label);
    }
    const out = list.map((a) => {
      const l = last.find((x) => x.agentId === a.id);
      const threads = th.filter((t) => t.a === a.id).sort((x, y) => Date.parse(y.at) - Date.parse(x.at)).flatMap((t) => { const s = a.sessions.find((x) => x.id === t.sid); return s ? [{ sessionId: s.id, boardId: s.boardId, repo: s.repo, branch: s.branch, title: sessionTitle({ task: s.task, cards: s.working }), status: s.status, hint: s.hint, checks: s.checks, lastAt: new Date(t.at), unread: t.unread }] : []; });
      return { id: a.id, name: a.name, initials: a.initials, picture: a.picture, clientLabel: a.clientLabel, mine: a.mine, owner: a.owner?.name ?? null, state: agentState(a, a.checks), listen: a.listen, working: a.working, capped: a.capped,
        typing: typing.has(a.id), threads, last: l ? { body: l.body, sender: l.sender, at: l.createdAt, shared: shared.get(a.id) ?? null } : null, unread: unread.find((u) => u.a === a.id)?.n ?? 0 };
    }).sort((x, y) => (y.last ? new Date(y.last.at).getTime() : 0) - (x.last ? new Date(x.last.at).getTime() : 0));
    return c.json({ agents: out, unread: out.reduce((n, a) => n + a.unread + a.threads.reduce((k, t) => k + t.unread, 0), 0) });
  })

  // one conversation (newest 100, older pages with ?before=<message id>). 1.24.1: ?part=agent is the same answer without
  // the thread (no messages, no proposal sweep), for the panel's refresh when only the agent changed: its presence
  // (written once a minute), its sessions or the cards they hold
  .get("/workspaces/:id/chat/:agentId", async (c) => {
    const { m, a } = await agentFor(c, c.req.param("id"), c.req.param("agentId"));
    const db = c.get("deps").db;
    const thread = c.req.query("part") !== "agent";
    if (thread && a.ownerId === m.user.id) await sweepProposals(c.get("deps"), c.get("deps").now(), { agentId: a.id, userId: m.user.id }); // expired or closed before this read
    const before = c.req.query("before");
    let cursor: string | null = null;
    if (before && thread) {
      const [b] = z.string().uuid().safeParse(before).success ? await db.select({ id: dmMessages.id }).from(dmMessages).where(and(eq(dmMessages.workspaceId, m.workspaceId), eq(dmMessages.id, before), eq(dmMessages.agentId, a.id), eq(dmMessages.userId, m.user.id))) : [];
      cursor = b?.id ?? null;
    }
    // the main chat: session chats' messages are in their own thread (GET …/sessions/:sid). Ordered by (created_at, seq)
    // and paged by that pair (1.10.1), so a page boundary inside a same-millisecond tie loses nothing
    const rows = thread ? await db.select().from(dmMessages).where(and(eq(dmMessages.workspaceId, m.workspaceId), eq(dmMessages.agentId, a.id), eq(dmMessages.userId, m.user.id), isNull(dmMessages.threadSessionId), cursor ? beforeMessage(m.workspaceId, cursor) : undefined)).orderBy(desc(dmMessages.createdAt), desc(dmMessages.seq)).limit(100) : null;
    const [info] = await agentsOut(c, m, [a]);
    const shared = await sharedBoards(c, m, a);
    const targets = (await targetsFor(c, a, shared)).map((t) => ({ ...t, cards: info?.sessions.find((x) => x.id === t.sessionId)?.cards ?? [] }));
    const last = await lastChatted(db, m.workspaceId, a.id, m.user.id);
    return c.json({
      agent: { id: a.id, name: a.name, initials: a.initials, picture: pictureUrl(a), clientLabel: info?.clientLabel ?? a.client, owner: info?.owner?.name ?? null, ownerId: a.ownerId, lastSeenAt: a.lastSeenAt, state: agentState({ status: a.status, paused: a.paused, online: !!info?.online, presence: info?.presence, capped: info?.capped }, !!info?.checks), listen: info?.listen ?? null, mine: info?.mine ?? false, slug: info?.slug ?? null, working: info?.working ?? null, capped: info?.capped ?? null, sessions: info?.sessions ?? [] },
      ...(rows ? { messages: await messagesFor(c, m, rows.reverse()), more: rows.length === 100 } : {}),
      // the typing bubble and the slow-reply lines: server time, so the page only ticks the counter
      busy: await (async () => { const b = (await busyFor(db, m.workspaceId, a, [m.user.id], c.get("deps").now())).get(m.user.id); return b ? { since: b.since.toISOString(), note: b.note } : null; })(),
      serverNow: c.get("deps").now().toISOString(),
      boards: shared.map((b) => ({ id: b.id, name: b.name, prefix: b.prefix })),
      // 1.4.0: each target carries the cards its session holds (the To menu's second line, prototype toPop)
      targets,
      // 1.21.3: the session this person last chatted with (one of the targets), for the To picker's routing rule
      lastSessionId: targets.some((t) => t.sessionId === last) ? last : null,
    });
  })

  .post("/workspaces/:id/chat/:agentId/messages", async (c) => {
    const { m, a } = await agentFor(c, c.req.param("id"), c.req.param("agentId"));
    return sendChat(c, m, a, await body(c, msgIn), null);
  })

  /* ---------- session chats (v1.3.0, SPEC §6.3a) ---------- */
  // one session's own chat with this person: its thread, the session (status, board, repository, cards) and, once it
  // has ended, read-only (send → 409)
  .get("/workspaces/:id/chat/:agentId/sessions/:sid", async (c) => {
    const { m, a } = await agentFor(c, c.req.param("id"), c.req.param("agentId"));
    const s = await sessionOf(c, m, a, c.req.param("sid"));
    const db = c.get("deps").db;
    const rows = await db.select().from(dmMessages).where(and(eq(dmMessages.workspaceId, m.workspaceId), eq(dmMessages.agentId, a.id), eq(dmMessages.userId, m.user.id), eq(dmMessages.threadSessionId, s.id))).orderBy(desc(dmMessages.createdAt), desc(dmMessages.seq)).limit(200);
    const [info] = await agentsOut(c, m, [a]);
    const row = info?.sessions.find((x) => x.id === s.id) ?? null;
    const shared = await sharedBoards(c, m, a);
    const b = s.boardId ? shared.find((x) => x.id === s.boardId) : undefined;
    const now = c.get("deps").now(), x = sessionNow(s, now, a.listenEvery), status = x.status;
    return c.json({
      agent: { id: a.id, name: a.name, initials: a.initials, picture: pictureUrl(a), clientLabel: info?.clientLabel ?? a.client, owner: info?.owner?.name ?? null, ownerId: a.ownerId, canManage: !!info?.canManage, listen: info?.listen ?? null, mine: info?.mine ?? false, slug: info?.slug ?? null },
      session: { id: s.id, status, hint: x.hint, checks: x.checks, clock: x.clock, live: x.live, board: b ? { id: b.id, name: b.name, prefix: b.prefix } : null, repo: s.repo, branch: s.branch, task: s.task, startedAt: s.startedAt, lastSeenAt: s.lastSeenAt, endedAt: s.endedAt, closedBy: s.closedBy, cards: row?.cards ?? [] },
      readOnly: status === "ended",
      messages: await messagesFor(c, m, rows.reverse()), more: rows.length === 200, serverNow: now.toISOString(),
      // the boards this person and the agent share (what you're viewing is shared only if the agent sees it)
      boards: shared.map((x) => ({ id: x.id, name: x.name, prefix: x.prefix })),
    });
  })
  .post("/workspaces/:id/chat/:agentId/sessions/:sid/messages", async (c) => {
    const { m, a } = await agentFor(c, c.req.param("id"), c.req.param("agentId"));
    const s = await sessionOf(c, m, a, c.req.param("sid"));
    if (sessionNow(s, c.get("deps").now()).status === "ended") return fail(409, "session_ended", "This session has ended and won't read new messages here. Continue in the main chat or hand it to another session.");
    return sendChat(c, m, a, await body(c, msgIn.omit({ sessionId: true, boardId: true, allOnBoard: true })), s);
  })
  // the hand-off dialog's session rows: this agent's other open sessions (they see what it sees: a session has no
  // permissions of its own)
  .get("/workspaces/:id/chat/:agentId/sessions/:sid/hand-targets", async (c) => {
    const { m, a } = await agentFor(c, c.req.param("id"), c.req.param("agentId"));
    const s = await sessionOf(c, m, a, c.req.param("sid"));
    const [info] = await agentsOut(c, m, [a]);
    return c.json({ sessions: (info?.sessions ?? []).filter((x) => x.id !== s.id && x.status !== "ended").map((x) => ({ id: x.id, status: x.status, hint: x.hint, checks: x.checks, boardId: x.boardId, repo: x.repo, branch: x.branch, task: x.task, lastSeenAt: x.lastSeenAt, cards: x.cards })) });
  })
  // Hand to another session: the agent's owner or an admin moves one session's decisions, card holds and unread
  // session-chat messages to another open session of the same agent. Thread lines, no notifications (decided 2026-12-11).
  .post("/workspaces/:id/chat/:agentId/sessions/:sid/hand", async (c) => {
    const { m, a } = await agentFor(c, c.req.param("id"), c.req.param("agentId"));
    const from = await sessionOf(c, m, a, c.req.param("sid"));
    if (!can(m.role, "manageAgent", { isOwnAgent: a.ownerId === m.user.id })) return fail(403, "forbidden", "Only the agent's owner or an admin can hand its sessions' work over.");
    const v = await body(c, z.object({ sessionId: z.string().uuid() }));
    if (v.sessionId === from.id) return fail(400, "invalid", "Pick another session.", "sessionId");
    const to = await sessionOf(c, m, a, v.sessionId);
    const d = c.get("deps");
    if (sessionNow(to, d.now()).status === "ended") return fail(409, "session_ended", "That session has ended. Pick an open one.");
    const out = await handSession(d.db, { agent: a, from, to, by: { id: m.user.id, name: m.user.name }, now: d.now() });
    await audit(c, "agent_session_handed", { workspaceId: m.workspaceId, target: `${a.name}: ${from.id} → ${to.id}` });
    wakeAgent(d, a.id);
    return c.json({ ok: true, decisions: out.decisions.length, cards: out.cards.length, messages: out.messages, to: { sessionId: to.id } });
  })

  // the hand-off dialog's rows: agents this person sees, minus this one; an agent that can't see a
  // board the waiting messages are about comes back with canSee false (the hand route refuses it)
  .get("/workspaces/:id/chat/:agentId/hand-targets", async (c) => {
    const { m, a } = await agentFor(c, c.req.param("id"), c.req.param("agentId"));
    const d = c.get("deps"), db = d.db;
    const rows = await db.select({ boardId: dmMessages.boardId }).from(dmMessages).where(and(eq(dmMessages.workspaceId, m.workspaceId), eq(dmMessages.agentId, a.id), eq(dmMessages.userId, m.user.id), eq(dmMessages.sender, "user"), isNull(dmMessages.fetchedAt), isNull(dmMessages.handedToId)));
    const bids = [...new Set(rows.map((r) => r.boardId).filter((x): x is string => !!x))];
    const others = (await listFor(c, m)).filter((x) => x.id !== a.id);
    const ok = new Set<string>();
    for (const x of others) { const s = bids.length ? await agentBoards(c, x) : null; if (!s || bids.every((b) => s.has(b))) ok.add(x.id); }
    // the board named in "Only agents that can see <board> can take it": one the person can see
    const vis = bids.length ? new Set((await visibleBoards(db, m.workspaceId, { userId: m.user.id, role: m.role })).map((b) => b.id)) : new Set<string>();
    const bid = bids.find((b) => vis.has(b));
    const [bn] = bid ? await db.select({ name: boards.name }).from(boards).where(and(eq(boards.id, bid), eq(boards.workspaceId, m.workspaceId))) : [];
    return c.json({ agents: await handRows(db, m.workspaceId, others, (id) => ok.has(id), d.now()), board: bn ? { name: bn.name } : null });
  })
  // the person saw the agent's messages (unread counts)
  // 1.2.0 Hand to another agent: the person's messages no session picked up go to another agent the person can message
  // (listFor) and that sees their boards; both chats get "Handed to <agent> by <person>"
  .post("/workspaces/:id/chat/:agentId/hand", async (c) => {
    const { m, a } = await agentFor(c, c.req.param("id"), c.req.param("agentId"));
    const v = await body(c, z.object({ agentId: z.string().uuid() }));
    if (v.agentId === a.id) return fail(400, "invalid", "Pick another agent.", "agentId");
    const to = (await listFor(c, m)).find((x) => x.id === v.agentId);
    if (!to) return notFound();
    const d = c.get("deps"), db = d.db, now = d.now();
    const rows = await db.select().from(dmMessages).where(and(eq(dmMessages.workspaceId, m.workspaceId), eq(dmMessages.agentId, a.id), eq(dmMessages.userId, m.user.id), eq(dmMessages.sender, "user"), isNull(dmMessages.fetchedAt), isNull(dmMessages.handedToId)));
    if (!rows.length) return fail(409, "nothing_to_hand", `${a.name} has picked up your messages already.`);
    // a message about a board goes only to an agent that sees that board (agentSees, via boardsFor)
    const sees = await agentBoards(c, to);
    if (rows.some((r) => r.boardId && !sees.has(r.boardId))) return fail(403, "forbidden", `${to.name} can't see the board these messages are about.`);
    const line = `Handed to ${to.name} by ${m.user.name}`;
    await db.transaction(async (tx) => {
      await tx.update(dmMessages).set({ handedToId: to.id }).where(and(inArray(dmMessages.id, rows.map((r) => r.id)), eq(dmMessages.workspaceId, m.workspaceId)));
      await tx.insert(dmMessages).values(rows.map((r) => ({ workspaceId: m.workspaceId, agentId: to.id, userId: m.user.id, sender: "user" as const, body: r.body, refs: r.refs, context: r.context, boardId: r.boardId, createdAt: now })));
      await tx.insert(dmMessages).values([a.id, to.id].map((agentId) => ({ workspaceId: m.workspaceId, agentId, userId: m.user.id, sender: "system" as const, body: line, createdAt: now, fetchedAt: now })));
    });
    for (const id of [a.id, to.id]) await emit(db, { type: "dm", ws: m.workspaceId, agent: id, users: [m.user.id] });
    wakeAgent(d, to.id);
    return c.json({ ok: true, handed: rows.length, to: { id: to.id, name: to.name } });
  })
  .post("/workspaces/:id/chat/:agentId/read", async (c) => {
    const { m, a } = await agentFor(c, c.req.param("id"), c.req.param("agentId"));
    const db = c.get("deps").db;
    const r = await db.update(dmMessages).set({ seenAt: c.get("deps").now() }).where(and(eq(dmMessages.workspaceId, m.workspaceId), eq(dmMessages.agentId, a.id), eq(dmMessages.userId, m.user.id), eq(dmMessages.sender, "agent"), isNull(dmMessages.seenAt))).returning({ id: dmMessages.id });
    if (r.length) await emit(db, { type: "dm", ws: m.workspaceId, agent: a.id, users: [m.user.id] });
    await readNotesFor(db, { workspaceId: m.workspaceId, userId: m.user.id, agentId: a.id, now: c.get("deps").now() });
    return c.json({ ok: true });
  })

  // a file for a chat message: stored on the board the message is about (the person must see it), private to the chat
  .post("/workspaces/:id/chat/:agentId/attachments", async (c) => {
    const { m } = await agentFor(c, c.req.param("id"), c.req.param("agentId"));
    const boardId = c.req.query("board") ?? "";
    const bs = await visibleBoards(c.get("deps").db, m.workspaceId, { userId: m.user.id, role: m.role });
    const b = bs.find((x) => x.id === boardId);
    if (!b) fail(400, "invalid", "Open a board or card (or pick who gets it) to attach files here.", "board");
    return startUpload(c, { board: b!, user: m.user }, "chat", null);
  })

  // export workspace (CHANGELOG build instructions): owners and admins download everything they can see
  .get("/workspaces/:id/export", async (c) => {
    const m = await membership(c, c.req.param("id"));
    if (m.role !== "owner" && m.role !== "admin") fail(403, "forbidden", "Only the Owner or an Admin can export the workspace.");
    await limit(c, `export:${m.user.id}`, 10, 3600e3);
    const out = await buildExport(c.get("deps").db, m.workspaceId, { userId: m.user.id, name: m.user.name, role: m.role }, c.get("deps").now());
    await audit(c, "workspace_exported", { workspaceId: m.workspaceId, target: `${out.boards.length} boards` });
    c.header("content-disposition", `attachment; filename="kumiban-export-${new Date().toISOString().slice(0, 10)}.json"`);
    return c.json(out);
  });

